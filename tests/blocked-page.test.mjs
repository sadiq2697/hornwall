import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { CHAIN_ALARM, chainRule, endChain, goBack, handleBlockedNavigation, isBlockedPage, proceedToSite } from "../src/background/blocked-page.js";
import { blocklistRules, youtubeCheckRule } from "../src/background/dnr.js";

const AD = "https://www.googleadservices.com/pagead/aclk?a=1&b=2";

const settings = (blocklist = [], security = false) => ({ blocklist, rulesets: { security } });

function browser({ history = true, openerTabId = null } = {}) {
  const rules = new Map();
  const calls = [];
  const alarms = [];
  const state = { history };
  globalThis.chrome = {
    runtime: { getURL: (path) => `chrome-extension://id/${path}` },
    alarms: { create: async (name, info) => { alarms.push([name, info]); }, clear: async (name) => alarms.some(([n]) => n === name) },
    declarativeNetRequest: {
      getSessionRules: async () => [...rules.values()],
      updateSessionRules: async ({ removeRuleIds = [], addRules = [] }) => {
        for (const id of removeRuleIds) rules.delete(id);
        for (const rule of addRules) rules.set(rule.id, rule);
      },
    },
    tabs: {
      get: async (id) => (openerTabId === null ? { id } : { id, openerTabId }),
      goBack: async (id) => { if (!state.history) throw new Error("Cannot find a next page in history."); calls.push(["back", id]); },
      remove: async (id) => { calls.push(["remove", id]); },
      update: async (id, { url }) => { calls.push(["open", id, url]); },
    },
  };
  return { rules, calls, alarms, state };
}

test("proceed allows the site, and every page in the same tab for a short time", async () => {
  const { rules, alarms } = browser();
  await proceedToSite("www.googleadservices.com", settings(), 7);
  const [site, chain] = [...rules.values()];
  assert.deepEqual(site.condition.requestDomains, ["www.googleadservices.com"]);
  assert.deepEqual(chain.condition, { tabIds: [7], resourceTypes: ["main_frame"] });
  assert.deepEqual(alarms, [[`${CHAIN_ALARM}7`, { delayInMinutes: 0.5 }]]);
  await endChain(8);
  assert.equal(rules.size, 2);
  await endChain(7);
  assert.deepEqual([...rules.values()], [site]);
});

test("proceed allows the blocklist entry that matched the host", async () => {
  const { rules } = browser();
  await proceedToSite("www.example.com", settings(["example.com"]), 7);
  assert.deepEqual([...rules.values()][0].condition.requestDomains, ["example.com"]);
});

test("proceed without a host fails and adds no rule", async () => {
  const { rules, alarms } = browser();
  await assert.rejects(proceedToSite("", settings(), 7), /No site to allow/);
  assert.equal(rules.size + alarms.length, 0);
});

test("proceed allows only the one site when the security list is on", async () => {
  const { rules, alarms } = browser();
  await proceedToSite("www.googleadservices.com", settings([], true), 7);
  assert.equal(rules.size, 1);
  assert.equal(alarms.length, 0);
});

test("only the blocked page in a full tab may act, not a frame or another page", () => {
  browser();
  const page = "chrome-extension://id/pages/blocked.html#url=x";
  assert.equal(isBlockedPage({ frameId: 0, tab: { id: 1 }, url: page }), true);
  assert.equal(isBlockedPage({ frameId: 3, tab: { id: 1 }, url: page }), false);
  assert.equal(isBlockedPage({ frameId: 0, tab: { id: 1 }, url: "https://example.com/pages/blocked.html" }), false);
  assert.equal(isBlockedPage({ frameId: 0, url: page }), false);
});

test("does not blame another extension for a site that Hornwall did not allow yet", async () => {
  const { calls } = browser();
  await proceedToSite("www.googleadservices.com", settings(), 13);
  await handleBlockedNavigation(13, "https://ad.doubleclick.net/x");
  assert.equal(calls.pop()[2].includes("still"), false);
});

test("the chain is stronger than the filter lists and weaker than the user's blocklist", () => {
  const { priority } = chainRule(7);
  assert.ok(priority > youtubeCheckRule().priority);
  assert.ok(priority < blocklistRules(["example.com"], "chrome-extension://id/pages/blocked.html")[0].priority);
});

test("shows the blocked page, and says when something else blocks the site after proceed", async () => {
  const { calls } = browser();
  await handleBlockedNavigation(11, AD);
  assert.deepEqual(calls.pop(), ["open", 11, `chrome-extension://id/pages/blocked.html#url=${encodeURIComponent(AD)}`]);
  await proceedToSite("www.googleadservices.com", settings(), 11);
  await handleBlockedNavigation(11, AD);
  assert.deepEqual(calls.pop(), ["open", 11, `chrome-extension://id/pages/blocked.html#still&url=${encodeURIComponent(AD)}`]);
});

test("go back passes the blocked address in the history, once", async () => {
  const { calls } = browser();
  await goBack(21);
  await handleBlockedNavigation(21, AD);
  assert.deepEqual(calls, [["back", 21], ["back", 21]]);
  await handleBlockedNavigation(21, AD);
  assert.equal(calls.pop()[0], "open");
});

test("go back without an earlier page closes a tab that a link opened, or opens a new tab page", async () => {
  const linked = browser({ history: false, openerTabId: 1 });
  await goBack(31);
  assert.deepEqual(linked.calls, [["remove", 31]]);
  const typed = browser({ history: false });
  await goBack(32);
  assert.deepEqual(typed.calls, [["open", 32, "chrome://newtab/"]]);
});

test("go back closes the tab when the blocked address was its first page", async () => {
  const { calls, state } = browser({ openerTabId: 1 });
  await goBack(41);
  state.history = false;
  await handleBlockedNavigation(41, AD);
  assert.deepEqual(calls, [["back", 41], ["remove", 41]]);
});

const PAGE = readFileSync(new URL("../pages/blocked.js", import.meta.url), "utf8");

function openPage(hash, response = { ok: true }) {
  const elements = {};
  const sent = [];
  for (const id of ["host", "back", "proceed", "error", "reason"]) {
    elements[id] = { textContent: "", hidden: id === "error", disabled: false, addEventListener(type, cb) { this.click = cb; } };
  }
  const location = { hash, href: "" };
  vm.runInContext(PAGE, vm.createContext({
    location, URL, document: { getElementById: (id) => elements[id] },
    chrome: { runtime: { sendMessage: async (message) => { sent.push({ ...message }); return response; } } },
  }));
  return { elements, sent, location };
}

test("the page keeps the whole link and opens it after proceed", async () => {
  for (const hash of [`#url=${encodeURIComponent(AD)}`, `#url=${AD}`]) {
    const { elements, sent, location } = openPage(hash);
    assert.equal(elements.host.textContent, "www.googleadservices.com");
    assert.equal(elements.error.hidden, true);
    await elements.proceed.click();
    assert.deepEqual(sent, [{ type: "BYPASS_SITE", host: "www.googleadservices.com" }]);
    assert.equal(location.href, AD);
  }
});

test("the page names another extension when the site is still blocked", () => {
  const { elements } = openPage(`#still&url=${encodeURIComponent(AD)}`);
  assert.equal(elements.error.hidden, false);
  assert.match(elements.error.textContent, /Another extension or a browser setting blocks www\.googleadservices\.com/);
});

test("the page shows an error and stays when Hornwall does not answer", async () => {
  const { elements, location } = openPage(`#url=${encodeURIComponent(AD)}`, null);
  await elements.proceed.click();
  assert.equal(location.href, "");
  assert.equal(elements.proceed.disabled, false);
  assert.match(elements.error.textContent, /No response from Hornwall/);
  await elements.back.click();
  assert.match(elements.error.textContent, /Could not go back/);
});
