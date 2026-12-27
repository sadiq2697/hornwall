import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const SOURCE = readFileSync(new URL("../src/content/scriptlet-youtube.js", import.meta.url), "utf8");

function loadPage(elements = {}) {
  let onMutation = null;
  class FakeResponse {
    constructor(text) { this.text = text; }
    async json() { return vm.runInContext("JSON", context).parse(this.text); }
  }
  const document = {
    querySelector: (selector) => elements[selector]?.[0] ?? null,
    querySelectorAll: (selector) => elements[selector] ?? [],
  };
  const context = vm.createContext({
    document, console, Response: FakeResponse,
    MutationObserver: class { constructor(cb) { onMutation = cb; } observe() {} },
  });
  vm.runInContext("globalThis.window = globalThis;", context);
  vm.runInContext(SOURCE, context);
  return { run: (code) => vm.runInContext(code, context), mutate: () => onMutation() };
}

const ADS = '"adPlacements":[1],"adSlots":[1],"playerAds":[1]';

test("removes ads from an object, a nested playerResponse and a list", () => {
  const { run } = loadPage();
  const parse = (json) => run(`JSON.stringify(JSON.parse(${JSON.stringify(json)}))`);
  assert.equal(parse(`{${ADS},"a":1}`), '{"a":1}');
  assert.equal(parse(`{"playerResponse":{${ADS},"a":1}}`), '{"playerResponse":{"a":1}}');
  assert.equal(parse(`[null,3,{"playerResponse":{${ADS},"a":1}}]`), '[null,3,{"playerResponse":{"a":1}}]');
});

test("removes ads from fetch responses and the initial player data", async () => {
  const { run } = loadPage();
  assert.equal(await run(`new Response('[{"playerResponse":{${ADS}}}]').json().then(JSON.stringify)`), '[{"playerResponse":{}}]');
  assert.equal(run(`window.ytInitialPlayerResponse = {${ADS},"a":1}; JSON.stringify(window.ytInitialPlayerResponse)`), '{"a":1}');
});

test("keeps adBreakHeartbeatParams, which YouTube also sends without ads", () => {
  const { run } = loadPage();
  assert.equal(run(`JSON.parse('{"adBreakHeartbeatParams":"x"}').adBreakHeartbeatParams`), "x");
});

test("patched functions look native and leave no marker on the page", () => {
  const { run } = loadPage();
  assert.match(run("Function.prototype.toString.call(JSON.parse)"), /\[native code\]/);
  assert.equal(run("JSON.parse.name + JSON.parse.length"), "parse2");
  assert.equal(run("Object.getOwnPropertyNames(window).some((k) => /hornwall/i.test(k))"), false);
});

test("clicks skip on a leaked ad but never seeks", () => {
  const video = { duration: 30, currentTime: 2 };
  let clicks = 0;
  const player = { classList: { contains: () => true }, querySelector: () => video };
  const { mutate } = loadPage({
    ".html5-video-player.ad-showing": [player],
    ".html5-video-player": [player],
    ".ytp-skip-ad-button, .ytp-ad-skip-button, .ytp-ad-skip-button-modern": [{ click: () => { clicks++; } }],
  });
  mutate();
  assert.equal(video.currentTime, 2);
  assert.equal(clicks, 1);
});

test("closes the ad blocker warning and resumes the video", () => {
  const removed = [];
  let played = 0;
  const dialog = { remove: () => removed.push("dialog") };
  const { mutate } = loadPage({
    "ytd-enforcement-message-view-model": [{ closest: () => dialog }],
    "tp-yt-iron-overlay-backdrop": [{ remove: () => removed.push("backdrop") }],
    ".html5-video-player video": [{ paused: true, play: async () => { played++; } }],
  });
  mutate();
  assert.deepEqual(removed, ["dialog", "backdrop"]);
  assert.equal(played, 1);
});

test("keeps a warning that replaces the video, so the player is not left black", () => {
  let removed = 0;
  const { mutate } = loadPage({
    "ytd-enforcement-message-view-model": [{ closest: () => null, remove: () => { removed++; } }],
    "tp-yt-iron-overlay-backdrop": [{ remove: () => { removed++; } }],
  });
  mutate();
  assert.equal(removed, 0);
});
