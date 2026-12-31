export const CHAIN_ALARM = "hornwall-chain-";
const CHAIN_MINUTES = 0.5;
const GO_BACK_MS = 2000;
const goingBack = new Map(); // tab id -> time limit

function hashCode(s) {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return h;
}

export function siteRule(host) {
  return {
    id: 900000 + (Math.abs(hashCode(host)) % 90000),
    priority: 5000,
    action: { type: "allowAllRequests" },
    condition: { requestDomains: [host], resourceTypes: ["main_frame", "sub_frame"] },
  };
}

// An ad link can pass through several blocked sites. The user's own blocklist has a higher priority and still applies.
export function chainRule(tabId) {
  return {
    id: 800000 + (tabId % 90000),
    priority: 1500,
    action: { type: "allow" },
    condition: { tabIds: [tabId], resourceTypes: ["main_frame"] },
  };
}

// Any website can put the blocked page in a frame and trick the user into a click, so only a full tab may act.
export function isBlockedPage(sender) {
  return sender.frameId === 0 && Boolean(sender.tab) && String(sender.url).startsWith(chrome.runtime.getURL("pages/blocked.html"));
}

// Allows the site until the browser restarts, and the pages it redirects to in this tab for a short time.
// With the security list on, each site in the chain needs its own approval.
export async function proceedToSite(blockedHost, { blocklist, rulesets }, tabId) {
  if (!blockedHost) throw new Error("No site to allow.");
  // Allow the blocklist entry that matched, so redirects to its other subdomains stay allowed.
  const host = blocklist.find((d) => blockedHost === d || blockedHost.endsWith(`.${d}`)) ?? blockedHost;
  const rules = [siteRule(host)];
  if (!rulesets.security) {
    rules.push(chainRule(tabId));
    await chrome.alarms.create(CHAIN_ALARM + tabId, { delayInMinutes: CHAIN_MINUTES });
  }
  await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: rules.map((r) => r.id), addRules: rules });
}

export async function endChain(tabId) {
  // Chrome tells if the alarm existed, so a normal page load changes no rules.
  if (await chrome.alarms.clear(CHAIN_ALARM + tabId)) await removeChain(tabId);
}

export async function removeChain(tabId) {
  await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: [chainRule(tabId).id] });
}

async function leaveTab(tabId) {
  const tab = await chrome.tabs.get(tabId);
  if (Number.isInteger(tab.openerTabId)) await chrome.tabs.remove(tabId);
  else await chrome.tabs.update(tabId, { url: "chrome://newtab/" });
}

async function stepBack(tabId) {
  try {
    await chrome.tabs.goBack(tabId);
  } catch {
    // Chrome rejects this call when the tab has no earlier page.
    goingBack.delete(tabId);
    await leaveTab(tabId);
  }
}

export async function goBack(tabId) {
  goingBack.set(tabId, Date.now() + GO_BACK_MS);
  await stepBack(tabId);
}

// Replaces Chrome's bare error page after a blocked navigation. Returns true when the user had already allowed the site.
export async function handleBlockedNavigation(tabId, url) {
  const limit = goingBack.get(tabId) ?? 0;
  goingBack.delete(tabId);
  if (limit > Date.now()) {
    // The earlier page in the history was the blocked address itself.
    await stepBack(tabId);
    return false;
  }
  const session = await chrome.declarativeNetRequest.getSessionRules();
  const { hostname } = new URL(url);
  // Hornwall already allows this site, so something else blocked it.
  const allowed = session.some((r) => (r.condition.requestDomains ?? []).some((d) => hostname === d || hostname.endsWith(`.${d}`)));
  const still = allowed ? "still&" : "";
  await chrome.tabs.update(tabId, { url: `${chrome.runtime.getURL("pages/blocked.html")}#${still}url=${encodeURIComponent(url)}` });
  return allowed;
}
