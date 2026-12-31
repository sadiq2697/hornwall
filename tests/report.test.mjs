import { test } from "node:test";
import assert from "node:assert/strict";
import { installChromeMock } from "./helpers/chrome-mock.mjs";
import { buildEvent, cleanText, framesOf, report, reportYoutube, REPORT_HOST } from "../src/background/report.js";
import { reportRule } from "../src/background/dnr.js";

const ID = "abcdefghijklmnopabcdefghijklmnop";

function setup({ sync = {}, local = { reportNoticeShown: true }, status = 200 } = {}) {
  const stores = installChromeMock();
  Object.assign(stores.sync, sync);
  Object.assign(stores.local, local);
  chrome.runtime = { getManifest: () => ({ version: "9.9.9" }) };
  const sent = [];
  globalThis.fetch = async (url, options) => { sent.push({ url, ...options }); return { ok: status === 200, status }; };
  return { ...stores, sent };
}

test("removes links, site names and email addresses from a message", () => {
  const text = cleanText(`Failed https://private.example.com/a?b=1 for shop.example.my and me@mail.com in chrome-extension://${ID}/src/a.js`);
  assert.equal(text, "Failed [link] for [site] and [email] in app:///src/a.js");
  assert.equal(cleanText("chrome.tabs.update failed in blocked-page.js"), "chrome.tabs.update failed in blocked-page.js");
  assert.equal(cleanText("x".repeat(900)).length, 300);
});

test("keeps only Hornwall's own code in the stack", () => {
  const frames = framesOf(`Error: x\n    at go (chrome-extension://${ID}/src/a.js:10:5)\n    at async chrome-extension://${ID}/src/b.js:2:1\n    at https://private.example.com/x.js:1:1`);
  assert.deepEqual(frames.map((f) => [f.function, f.filename, f.lineno]), [["?", "app:///src/b.js", 2], ["go", "app:///src/a.js", 10]]);
});

test("a report has no user, address or page details", () => {
  setup();
  const event = buildEvent({ place: "test", error: new TypeError("no https://private.example.com"), tags: {} });
  assert.deepEqual(Object.keys(event).sort(), ["environment", "event_id", "exception", "level", "platform", "release", "sdk", "tags", "timestamp"]);
  assert.equal(JSON.stringify(event).includes("private"), false);
  assert.equal(event.release, "hornwall@9.9.9");
  assert.equal(event.sdk.settings.infer_ip, "never");
});

test("sends a problem once a day, and at most 10 problems", async () => {
  const { sent, local } = setup();
  assert.equal(await report("test", new Error("one")), true);
  assert.equal(await report("test", new Error("one")), false);
  await Promise.all(Array.from({ length: 20 }, (_, i) => report("test", new Error(`many ${i}`))));
  assert.equal(sent.length, 10);
  assert.ok(sent[0].url.startsWith(`https://${REPORT_HOST}/api/`));
  assert.equal(sent[0].body.split("\n").length, 3);
  local.reportLog.day = "2000-01-01";
  assert.equal(await report("test", new Error("one")), true);
});

test("sends nothing when reports are off, or before the notice", async () => {
  const off = setup({ sync: { ui: { errorReports: false } } });
  assert.equal(await report("test", new Error("a")), false);
  const early = setup({ local: {} });
  assert.equal(await report("test", new Error("a")), false);
  assert.equal(off.sent.length + early.sent.length, 0);
});

test("a server that fails does not break Hornwall", async () => {
  setup({ status: 500 });
  assert.equal(await report("test", new Error("a")), false);
  setup();
  assert.equal(await report("test", new Error("b")), true);
});

test("accepts only known YouTube codes", async () => {
  const { sent } = setup();
  assert.equal(await reportYoutube("strong:https://private.example.com"), false);
  assert.equal(await reportYoutube(null), false);
  assert.equal(await reportYoutube("strong:not-available"), true);
  assert.deepEqual(JSON.parse(sent[0].body.split("\n")[2]).tags, { place: "YouTube", youtube_level: "strong", youtube_reason: "not-available" });
});

test("only Hornwall itself may reach the report server", () => {
  const rule = reportRule(REPORT_HOST, ID);
  assert.deepEqual(rule.condition, { requestDomains: [REPORT_HOST], initiatorDomains: [ID], resourceTypes: ["xmlhttprequest"] });
  assert.ok(rule.priority > 1);
});
