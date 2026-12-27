import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const SOURCE = readFileSync(new URL("../src/content/scriptlet-youtube.js", import.meta.url), "utf8");

function loadPage(elements = {}) {
  let onMutation = null;
  const timers = [];
  class FakeResponse {
    constructor(text) { this.text = text; }
    async json() { return vm.runInContext("JSON", context).parse(this.text); }
  }
  const document = {
    querySelector: (selector) => elements[selector]?.[0] ?? null,
    querySelectorAll: (selector) => elements[selector] ?? [],
  };
  const context = vm.createContext({
    document, console, Response: FakeResponse, setTimeout: (cb) => { timers.push(cb); },
    MutationObserver: class { constructor(cb) { onMutation = cb; } observe() {} },
  });
  vm.runInContext("globalThis.window = globalThis;", context);
  vm.runInContext(SOURCE, context);
  return { run: (code) => vm.runInContext(code, context), mutate: () => onMutation(), tick: () => timers.shift()() };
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

const REQUEST = '{context:{client:{clientName:"WEB"}},videoId:"abc",playbackContext:{contentPlaybackContext:{}}}';
const REFUSED = {
  videoDetails: { videoId: "abc" },
  playabilityStatus: { status: "UNPLAYABLE", errorScreen: { url: "https://support.google.com/youtube/answer/3037019" } },
};

function fakePlayer(response) {
  const loads = [];
  return { loads, response, getPlayerResponse() { return this.response; }, loadVideoById: (...args) => loads.push(args) };
}

test("does not change video requests while YouTube plays the video", () => {
  const player = fakePlayer({ videoDetails: { videoId: "abc" }, playabilityStatus: { status: "OK" } });
  const { run, mutate } = loadPage({ "#movie_player": [player] });
  mutate();
  assert.equal(player.loads.length, 0);
  assert.equal(run(`JSON.stringify(${REQUEST})`).includes("CHANNEL"), false);
});

test("asks again in another form when YouTube refuses the video, then stops", () => {
  const player = fakePlayer(REFUSED);
  const { run, mutate, tick } = loadPage({ "#movie_player": [player] });
  mutate();
  mutate();
  assert.deepEqual(player.loads, [["abc", 0]]);
  assert.equal(run(`JSON.parse(JSON.stringify(${REQUEST})).context.client.clientScreen`), "CHANNEL");
  assert.equal(run(`{ const r = ${REQUEST}; JSON.stringify(r); r.context.client.clientScreen === undefined }`), true);
  assert.equal(run('JSON.stringify({ a: 1 })'), '{"a":1}');
  tick();
  assert.equal(run(`JSON.parse(JSON.stringify(${REQUEST})).params`), "oAEBogYBLg");
  tick();
  tick();
  mutate();
  assert.equal(player.loads.length, 3);
});

test("keeps the form that worked and does not retry other errors", () => {
  const player = fakePlayer(REFUSED);
  const { run, mutate, tick } = loadPage({ "#movie_player": [player] });
  mutate();
  player.response = { videoDetails: { videoId: "abc" }, playabilityStatus: { status: "OK" } };
  tick();
  player.response = { videoDetails: { videoId: "private" }, playabilityStatus: { status: "LOGIN_REQUIRED" } };
  mutate();
  assert.equal(player.loads.length, 1);
  assert.equal(run(`JSON.parse(JSON.stringify(${REQUEST})).context.client.clientScreen`), "CHANNEL");
});

test("retries when the warning is visible in the player", () => {
  const player = fakePlayer({ videoDetails: { videoId: "abc" }, playabilityStatus: { status: "OK" } });
  const { mutate } = loadPage({
    "#movie_player": [player],
    "ytd-enforcement-message-view-model": [{ closest: () => null, offsetParent: {} }],
  });
  mutate();
  assert.equal(player.loads.length, 1);
});

test("drops only the callback that reports missing ads", async () => {
  const { run } = loadPage();
  assert.equal(await run(`Promise.resolve(2).then((v) => v * 2)`), 4);
  assert.equal(await run(`globalThis.hit = 0; Promise.resolve().then(() => { hit = 1; "onAbnormalityDetected"; }).then(() => hit)`), 0);
});
