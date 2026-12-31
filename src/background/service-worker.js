import { getSettings, setSettings, getLocal, setLocal } from "../lib/storage.js";
import { allowlistRules, blocklistRules, reportRule, trackingRules, youtubeCheckRule, RESERVED } from "./dnr.js";
import { log, logDailyStatus, logError, NOTICE_VERSION, report, reportYoutube, REPORT_HOST } from "./report.js";
import { CHAIN_ALARM, endChain, goBack, handleBlockedNavigation, isBlockedPage, proceedToSite, removeChain } from "./blocked-page.js";
import { reloadWhenUpdated } from "./self-update.js";
import { isWithinWindow } from "./schedule.js";
import { scriptletScope } from "./scriptlet-scope.js";
import { initCounters, getStats, getStatsDetail, getLog, setBadgeEnabled } from "./counters.js";
import { convertList } from "../lib/filter-converter.js";
import { MSG } from "../lib/messages.js";

const BLOCK_PAGE = chrome.runtime.getURL("pages/blocked.html");
const MAX_CUSTOM = 20000;
const NETWORK_RULESETS = ["ads", "privacy", "social", "annoyances", "security"];
let lastPick = null; // { host, selector } for undo

function hostOf(url) { try { return new URL(url).hostname; } catch { return ""; } }

async function buildCustomRules(refetch = true) {
  const s = await getSettings();
  const cache = await getLocal("customRulesCache", {});
  const out = [];
  let id = RESERVED.CUSTOM_START;
  for (const url of s.customListUrls) {
    let text = cache[url]?.text;
    if (refetch) try {
      const res = await fetch(url);
      if (res.ok) { text = await res.text(); cache[url] = { text, fetchedAt: Date.now() }; }
    } catch { /* keep last-good cached copy */ }
    if (!text) continue;
    const { rules } = convertList(text, id);
    for (const r of rules) { if (out.length >= MAX_CUSTOM) break; r.id = id++; out.push(r); }
  }
  await setLocal("customRulesCache", cache);
  return out;
}

async function syncDynamicRules(extraRules = []) {
  const s = await getSettings();
  const existing = await chrome.declarativeNetRequest.getDynamicRules();
  const removeRuleIds = existing.map((r) => r.id);
  let addRules = [];
  if (s.enabled) {
    if (s.invertAllowlist) {
      const cond = { resourceTypes: ["main_frame", "sub_frame"] };
      if (s.allowlist.length) cond.excludedRequestDomains = s.allowlist;
      addRules.push({ id: RESERVED.ALLOW_START, priority: 1000, action: { type: "allowAllRequests" }, condition: cond });
    } else {
      addRules = addRules.concat(allowlistRules(s.allowlist));
    }
    const scheduleActive = s.schedule.enabled ? isWithinWindow(s.schedule) : true;
    if (scheduleActive) addRules = addRules.concat(blocklistRules(s.blocklist, BLOCK_PAGE));
    addRules = addRules.concat(trackingRules(s.tracking));
    addRules.push(youtubeCheckRule(), reportRule(REPORT_HOST, chrome.runtime.id));
    addRules = addRules.concat(extraRules);
    await chrome.declarativeNetRequest.updateEnabledRulesets({
      enableRulesetIds: NETWORK_RULESETS.filter((id) => s.rulesets[id]),
      disableRulesetIds: NETWORK_RULESETS.filter((id) => !s.rulesets[id]),
    });
  } else {
    await chrome.declarativeNetRequest.updateEnabledRulesets({ disableRulesetIds: NETWORK_RULESETS });
  }
  await chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds, addRules });
}

async function buildUserRules() {
  const s = await getSettings();
  if (!s.userRules || !s.userRules.trim()) return [];
  const { rules } = convertList(s.userRules, RESERVED.USER_START);
  return rules.map((r, i) => ({ ...r, id: RESERVED.USER_START + i, priority: Math.max(r.priority || 1, 50) }));
}

function createMenu(props) {
  return new Promise((resolve, reject) => {
    chrome.contextMenus.create(props, () => {
      const err = chrome.runtime.lastError;
      if (err) reject(new Error(err.message)); else resolve();
    });
  });
}

// Serialized: overlapping removeAll/create calls raise "duplicate id".
let menuQueue = Promise.resolve();
function setupContextMenu(s) {
  if (!chrome.contextMenus) return Promise.resolve();
  menuQueue = menuQueue.then(async () => {
    await chrome.contextMenus.removeAll();
    if (!s.ui.contextMenu) return;
    await createMenu({ id: "hornwall-pick", title: "Hide an element", contexts: ["page"] });
    await createMenu({ id: "hornwall-allow", title: "Toggle blocking on this site", contexts: ["page"] });
  }).catch((e) => logError("context menu setup failed", e));
  return menuQueue;
}

const SCRIPTLETS = [
  { id: "hornwall-popups", flag: "popups", file: "src/content/scriptlets.js", domains: null },
  { id: "hornwall-redirect", flag: "redirect", file: "src/content/scriptlet-redirect.js", domains: null },
  { id: "hornwall-youtube", flag: "youtube", file: "src/content/scriptlet-youtube.js", domains: ["youtube.com", "youtube-nocookie.com"] },
];

async function applyScriptlets(s) {
  for (const sc of SCRIPTLETS) {
    try {
      const existing = await chrome.scripting.getRegisteredContentScripts({ ids: [sc.id] });
      const scope = s.enabled && s.scriptlets[sc.flag] ? scriptletScope(sc.domains, s.allowlist, s.invertAllowlist) : null;
      // Register again each time, so allowlist changes take effect.
      if (existing.length) await chrome.scripting.unregisterContentScripts({ ids: [sc.id] });
      if (scope) {
        await chrome.scripting.registerContentScripts([{
          id: sc.id, ...scope, js: [sc.file], runAt: "document_start", world: "MAIN", allFrames: true,
        }]);
      }
    } catch (e) {
      logError(`could not update scriptlet ${sc.id}`, e);
    }
  }
}

async function applyCookieClicker(s) {
  const ID = "hornwall-cookies";
  try {
    const existing = await chrome.scripting.getRegisteredContentScripts({ ids: [ID] });
    const want = s.cookieAction && s.cookieAction !== "hide";
    if (want && !existing.length) {
      await chrome.scripting.registerContentScripts([{
        id: ID, matches: ["<all_urls>"], js: ["src/content/cookie-clicker.js"], runAt: "document_end",
      }]);
    } else if (!want && existing.length) {
      await chrome.scripting.unregisterContentScripts({ ids: [ID] });
    }
  } catch { /* ignore */ }
}

// Applies settings that are not DNR rules: badge visibility, WebRTC policy, context menu, scriptlets.
async function applySideSettings() {
  const s = await getSettings();
  setBadgeEnabled(s.ui.badge);
  try {
    const p = chrome.privacy && chrome.privacy.network && chrome.privacy.network.webRTCIPHandlingPolicy;
    if (p) p.set({ value: s.tracking.webrtc ? "default_public_interface_only" : "default" });
  } catch { /* privacy API may be unavailable */ }
  await setupContextMenu(s);
  await applyScriptlets(s);
  await applyCookieClicker(s);
}

// Updates the DNR rules only (the response-critical part). Fast and reliable.
async function syncRules(refetch = true) {
  const [custom, user] = await Promise.all([buildCustomRules(refetch), buildUserRules()]);
  await syncDynamicRules(custom.concat(user));
}

// Rebuilds everything including custom lists, user rules, and side settings.
// Used on install, startup, and the alarm, where nothing waits on a response.
async function fullSync() {
  await syncRules();
  await applySideSettings();
  await setLocal("listsUpdatedAt", Date.now());
}

// For message-driven updates: sync rules, then run side settings (which register
// content scripts) in the background so they can never hang the caller.
async function syncForMessage() {
  await syncRules();
  applySideSettings().catch(() => {});
}

async function toggleSite(host) {
  const s = await getSettings();
  const allowlist = s.allowlist.includes(host)
    ? s.allowlist.filter((h) => h !== host)
    : [...s.allowlist, host];
  await setSettings({ allowlist });
  syncForMessage().catch(() => {}); // apply in background so callers never block
  return allowlist.includes(host);
}

// Registered scripts and alarms persist across updates; drop those named before the rename.
async function removeBulwarkLeftovers() {
  const legacyIds = ["bulwark-popups", "bulwark-redirect", "bulwark-youtube", "bulwark-cookies"];
  const old = await chrome.scripting.getRegisteredContentScripts({ ids: legacyIds });
  if (old.length) await chrome.scripting.unregisterContentScripts({ ids: old.map((s) => s.id) });
  await Promise.all([chrome.alarms.clear("bulwark-tick"), chrome.alarms.clear("bulwark-lists")]);
}

chrome.runtime.onInstalled.addListener((details) => {
  if (details.reason === "update") {
    removeBulwarkLeftovers().catch((e) => logError("could not remove old Bulwark registrations", e));
  }
  fullSync().catch((e) => logError("the first rule sync failed", e));
  showNotice(details.reason)
    .then(() => {
      if (details.reason === "install") return log("Installed");
      if (details.reason === "update") return log("Updated", { from_version: details.previousVersion });
      return false;
    })
    .then(logDailyStatus)
    .catch((e) => console.error("Hornwall: could not open the welcome page", e));
});

// Nothing is sent before this page has told the user about reports and logs.
async function showNotice(reason) {
  if (reason !== "install" && (reason !== "update" || await getLocal("noticeVersion", 0) >= NOTICE_VERSION)) return;
  await chrome.tabs.create({ url: chrome.runtime.getURL(`pages/welcome.html${reason === "update" ? "#reports" : ""}`) });
  await setLocal("noticeVersion", NOTICE_VERSION);
}

self.addEventListener("error", (e) => report("unexpected error", e.error));
self.addEventListener("unhandledrejection", (e) => report("unhandled promise", e.reason));
chrome.runtime.onStartup.addListener(fullSync);
initCounters();

chrome.alarms.create("hornwall-tick", { periodInMinutes: 5 });
chrome.alarms.create("hornwall-lists", { periodInMinutes: 720 });
chrome.alarms.onAlarm.addListener((a) => {
  if (a.name === "hornwall-tick") {
    syncRules(false).catch((e) => logError("scheduled rule sync failed", e))
      .then(logDailyStatus).then(reloadWhenUpdated).catch((e) => logError("could not check for a new version", e));
  } else if (a.name === "hornwall-lists") fullSync().catch((e) => logError("scheduled list update failed", e));
  else if (a.name.startsWith(CHAIN_ALARM)) removeChain(Number(a.name.slice(CHAIN_ALARM.length))).catch((e) => logError("could not end the temporary access", e));
});

chrome.commands.onCommand.addListener(async (cmd) => {
  if (cmd !== "toggle-site") return;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.url) await toggleSite(hostOf(tab.url));
});

if (chrome.contextMenus) {
  chrome.contextMenus.onClicked.addListener(async (info, tab) => {
    if (!tab) return;
    if (info.menuItemId === "hornwall-pick") {
      chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["src/content/picker.js"] }).catch(() => {});
    } else if (info.menuItemId === "hornwall-allow" && tab.url) {
      await toggleSite(hostOf(tab.url));
    }
  });
}

// The temporary access ends when the first web page has loaded.
chrome.webNavigation.onCompleted.addListener((d) => {
  if (d.frameId !== 0) return;
  endChain(d.tabId).catch((e) => logError("could not end the temporary access", e));
}, { url: [{ schemes: ["http", "https"] }] });

// When a top-frame navigation to an ad domain is blocked, Chrome shows a bare
// ERR_BLOCKED_BY_CLIENT page. Replace it with our own blocked page. Sub-resource
// blocks never trigger a navigation error, so only clicked ad links are affected.
chrome.webNavigation.onErrorOccurred.addListener((d) => {
  if (d.frameId !== 0) return;
  if (typeof d.error === "string" && d.error.includes("BLOCKED_BY_CLIENT")) {
    handleBlockedNavigation(d.tabId, d.url).then((still) => {
      if (still) report("blocked page", "A page is still blocked after Proceed anyway");
      else log("Blocked page shown");
    }).catch((e) => logError("could not show the blocked page", e));
  }
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  (async () => {
    if (msg.type === MSG.GET_STATE) {
      const s = await getSettings();
      const host = msg.host || "";
      sendResponse({ enabled: s.enabled, siteAllowed: s.allowlist.includes(host), host, theme: s.ui.theme });
    } else if (msg.type === MSG.SETTINGS_CHANGED) {
      sendResponse({ ok: true });
      syncForMessage().catch(() => {});
    } else if (msg.type === MSG.SET_ENABLED) {
      await setSettings({ enabled: msg.enabled });
      sendResponse({ ok: true });
      syncForMessage().catch(() => {});
    } else if (msg.type === MSG.TOGGLE_SITE) {
      const allowed = await toggleSite(msg.host);
      sendResponse({ siteAllowed: allowed });
    } else if (msg.type === MSG.BYPASS_SITE) {
      if (!isBlockedPage(sender)) throw new Error("This action works only on the blocked page.");
      await proceedToSite(msg.host, await getSettings(), sender.tab.id);
      sendResponse({ ok: true });
      log("Proceed anyway clicked");
    } else if (msg.type === MSG.GO_BACK) {
      if (!isBlockedPage(sender)) throw new Error("This action works only on the blocked page.");
      await goBack(sender.tab.id);
      sendResponse({ ok: true });
    } else if (msg.type === MSG.YOUTUBE_REPORT) {
      sendResponse({ ok: await reportYoutube(msg.code) });
    } else if (msg.type === MSG.GET_STATS) {
      sendResponse(await getStats(msg.tabId));
    } else if (msg.type === MSG.GET_STATS_DETAIL) {
      sendResponse(await getStatsDetail(msg.days || 7));
    } else if (msg.type === MSG.GET_LOG) {
      sendResponse({ entries: getLog() });
    } else if (msg.type === MSG.UPDATE_LISTS) {
      await syncRules();
      await setLocal("listsUpdatedAt", Date.now());
      sendResponse({ updatedAt: await getLocal("listsUpdatedAt", 0) });
      applySideSettings().catch(() => {});
    } else if (msg.type === MSG.GET_LIST_INFO) {
      const s = await getSettings();
      sendResponse({ updatedAt: await getLocal("listsUpdatedAt", 0), customCount: s.customListUrls.length });
    } else if (msg.type === MSG.GET_RULE_LIMITS) {
      const dnr = chrome.declarativeNetRequest;
      const [enabled, dynamic] = await Promise.all([
        dnr.getEnabledRulesets(),
        dnr.getDynamicRules(),
      ]);
      const availableStatic = await dnr.getAvailableStaticRuleCount();
      sendResponse({
        enabledRulesets: enabled,
        availableStatic,
        dynamicCount: dynamic.length,
        dynamicMax: dnr.MAX_NUMBER_OF_DYNAMIC_RULES || 30000,
        staticRulesetsMax: dnr.MAX_NUMBER_OF_ENABLED_STATIC_RULESETS || 50,
      });
    } else if (msg.type === MSG.GET_SELECTORS) {
      const s = await getSettings();
      const host = msg.host || "";
      sendResponse({
        selectors: s.pickedSelectors[host] || [],
        disabled: s.allowlist.includes(host) || !s.enabled,
        cosmeticAds: s.rulesets.cosmeticAds,
        cookies: s.rulesets.cookies,
        social: s.rulesets.social,
        annoyances: s.rulesets.annoyances,
      });
    } else if (msg.type === MSG.ADD_SELECTOR) {
      const s = await getSettings();
      const host = msg.host;
      const list = new Set(s.pickedSelectors[host] || []);
      list.add(msg.selector);
      await setSettings({ pickedSelectors: { ...s.pickedSelectors, [host]: [...list] } });
      lastPick = { host, selector: msg.selector };
      sendResponse({ ok: true });
    } else if (msg.type === MSG.UNDO_LAST_HIDE) {
      if (lastPick) {
        const s = await getSettings();
        const arr = (s.pickedSelectors[lastPick.host] || []).filter((x) => x !== lastPick.selector);
        await setSettings({ pickedSelectors: { ...s.pickedSelectors, [lastPick.host]: arr } });
        const host = lastPick.host;
        lastPick = null;
        sendResponse({ ok: true, host });
      } else {
        sendResponse({ ok: false });
      }
    }
  })().catch((e) => {
    logError(`${msg.type} failed`, e);
    sendResponse({ ok: false, error: e instanceof Error ? e.message : String(e) });
  });
  return true; // keep the message channel open for the async response
});
