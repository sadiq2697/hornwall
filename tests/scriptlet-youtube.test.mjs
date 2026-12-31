import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const SOURCE = readFileSync(new URL("../src/content/scriptlet-youtube.js", import.meta.url), "utf8");

function loadPage(elements = {}, search = "?v=abc", stored = {}, defaults = { "player-strong": "1" }) {
  let onMutation = null;
  let reloads = 0;
  const timers = [];
  const localStorage = {
    getItem: (key) => stored[key] ?? defaults[key] ?? null,
    setItem: (key, value) => { stored[key] = value; },
    removeItem: (key) => { delete stored[key]; },
  };
  class FakeResponse {
    constructor(text) { this.text = text; }
    async json() { return vm.runInContext("JSON", context).parse(this.text); }
  }
  const document = {
    querySelector: (selector) => elements[selector]?.[0] ?? null,
    querySelectorAll: (selector) => elements[selector] ?? [],
    adoptedStyleSheets: [],
  };
  const errorScreen = { get hidden() { return document.adoptedStyleSheets.some((sheet) => /#error-screen/.test(sheet.text) && !sheet.disabled); } };
  const context = vm.createContext({
    document, console, CSSStyleSheet: class { constructor() { this.disabled = false; } replaceSync(text) { this.text = text; } }, Response: FakeResponse, URLSearchParams, location: { search, reload: () => { reloads++; } }, localStorage,
    setTimeout: (cb) => { timers.push(cb); },
    MutationObserver: class { constructor(cb) { onMutation = cb; } observe() {} },
  });
  vm.runInContext(`globalThis.window = globalThis;
    globalThis.top = globalThis;
    globalThis.Node = class Node {
      constructor() { this.children = []; }
      appendChild(node) { this.children.push(node); return node; }
      insertBefore(node) { this.children.unshift(node); return node; }
    };`, context);
  vm.runInContext(SOURCE, context);
  return { reloads: () => reloads, errorScreen, run: (code) => vm.runInContext(code, context), mutate: (records = []) => onMutation?.(records), tick: () => timers.shift()() };
}

const REQUEST = '{context:{client:{clientName:"WEB"}},videoId:"abc",playbackContext:{contentPlaybackContext:{}}}';

function fakePlayer(status) {
  const loads = [];
  return { loads, status, message: null, querySelector() { return this.message === null ? null : { textContent: this.message }; }, getPlayerResponse() { return { playabilityStatus: { status: this.status } }; }, loadVideoById: (...args) => loads.push(args) };
}

test("switches the player back to the old way to load videos", () => {
  const { run, mutate } = loadPage();
  run(`window.ytcfg = { data_: {
    EXPERIMENT_FLAGS: { all_web_enable_network_machine: true, all_web_network_machine_raw_request: true, other: true },
    WEB_PLAYER_CONTEXT_CONFIGS: { watch: { serializedExperimentFlags: "a=1&all_web_enable_network_machine=true&all_web_network_machine_raw_request=true&b=true" } },
  } };`);
  mutate();
  assert.equal(run("JSON.stringify(ytcfg.data_.EXPERIMENT_FLAGS)"), '{"all_web_enable_network_machine":false,"all_web_network_machine_raw_request":false,"other":true}');
  assert.equal(run("ytcfg.data_.WEB_PLAYER_CONTEXT_CONFIGS.watch.serializedExperimentFlags"),
    "a=1&all_web_enable_network_machine=false&all_web_network_machine_raw_request=false&b=true");
});

test("does not change video requests while YouTube plays the video", () => {
  const player = fakePlayer("OK");
  const { run, mutate } = loadPage({ "#movie_player": [player] });
  mutate();
  assert.equal(player.loads.length, 0);
  assert.equal(run(`JSON.stringify(${REQUEST})`).includes("CHANNEL"), false);
});

test("asks again in another form when YouTube refuses the video, then stops", () => {
  const player = fakePlayer("ERROR");
  const { errorScreen, run, mutate, tick } = loadPage({ "#movie_player": [player] });
  mutate();
  mutate();
  assert.deepEqual(player.loads, [["abc", 0]]);
  assert.equal(errorScreen.hidden, true);
  assert.equal(run(`JSON.parse(JSON.stringify(${REQUEST})).context.client.clientScreen`), "CHANNEL");
  assert.equal(run(`{ const r = ${REQUEST}; JSON.stringify(r); r.context.client.clientScreen === undefined }`), true);
  assert.equal(run('JSON.stringify({ a: 1 })'), '{"a":1}');
  tick();
  assert.equal(run(`JSON.parse(JSON.stringify(${REQUEST})).params`), "oAEBogYBLg");
  tick();
  assert.equal(errorScreen.hidden, true);
  tick();
  mutate();
  assert.equal(player.loads.length, 3);
  assert.equal(errorScreen.hidden, false);
});

test("keeps the form that worked and does not retry a sign-in request", () => {
  const player = fakePlayer("UNPLAYABLE");
  const { run, mutate, tick } = loadPage({ "#movie_player": [player] });
  mutate();
  player.status = "OK";
  tick();
  player.status = "LOGIN_REQUIRED";
  mutate();
  assert.equal(player.loads.length, 1);
  assert.equal(run(`JSON.parse(JSON.stringify(${REQUEST})).context.client.clientScreen`), "CHANNEL");
});

test("shows the player again after a retry works, and the error screen if it fails later", () => {
  const player = fakePlayer("ERROR");
  const page = { attributes: ["player-unavailable"], removeAttribute(name) { this.attributes = this.attributes.filter((a) => a !== name); } };
  const { errorScreen, mutate, tick } = loadPage({
    "#movie_player": [player],
    "ytd-watch-flexy[player-unavailable]": [page],
  });
  mutate();
  assert.equal(errorScreen.hidden, true);
  assert.deepEqual(page.attributes, ["player-unavailable"]);
  player.status = "OK";
  mutate();
  assert.equal(errorScreen.hidden, true);
  assert.deepEqual(page.attributes, []);
  tick();
  player.status = "LOGIN_REQUIRED";
  mutate();
  assert.equal(errorScreen.hidden, false);
});

test("saves the form that worked and removes it when every form fails", () => {
  const stored = {};
  const player = fakePlayer("ERROR");
  const { mutate, tick } = loadPage({ "#movie_player": [player] }, "?v=abc", stored);
  mutate();
  tick();
  player.status = "OK";
  mutate();
  assert.deepEqual(stored, { "player-form": "1" });
  player.status = "ERROR";
  tick();
  assert.deepEqual(stored, { "player-form": "1" });
  tick();
  assert.deepEqual(stored, {});
  assert.equal(player.loads.length, 3);
});

test("sends the saved form from the start for a video selected on YouTube", () => {
  const player = fakePlayer("OK");
  const { run, mutate } = loadPage({ "#movie_player": [player] }, "?v=abc", { "player-form": "2" });
  assert.equal(run(`JSON.parse(JSON.stringify(${REQUEST})).params`), "eAFgAQ");
  mutate();
  assert.equal(player.loads.length, 0);
  player.status = "ERROR";
  mutate();
  assert.equal(player.loads.length, 1);
  assert.equal(run(`JSON.parse(JSON.stringify(${REQUEST})).context.client.clientScreen`), "CHANNEL");
});

test("asks again at once for the video in the page source, with the saved form", () => {
  const player = fakePlayer("OK");
  const { run, mutate, tick } = loadPage({ "#movie_player": [player] }, "?v=abc&t=90", { "player-form": "2" });
  run("window.ytInitialPlayerResponse = { videoDetails: {} };");
  mutate();
  mutate();
  assert.deepEqual(player.loads, [["abc", 90]]);
  assert.equal(run(`JSON.parse(JSON.stringify(${REQUEST})).params`), "eAFgAQ");
  tick();
  assert.equal(player.loads.length, 1);
  player.status = "ERROR";
  mutate();
  assert.equal(player.loads.length, 2);
  assert.equal(run(`JSON.parse(JSON.stringify(${REQUEST})).context.client.clientScreen`), "CHANNEL");
});

test("hides the error screen from the start of the page when a saved form exists", () => {
  const player = fakePlayer("OK");
  const elements = {};
  const { errorScreen, run, mutate } = loadPage(elements, "?v=abc", { "player-form": "1" });
  assert.equal(errorScreen.hidden, true);
  run(`window.ytInitialPlayerResponse = { playabilityStatus: { status: "ERROR", errorScreen: { enforcementMessageViewModel: {} } } };`);
  mutate();
  assert.equal(errorScreen.hidden, true);
  run('document.readyState = "complete";');
  mutate();
  assert.equal(errorScreen.hidden, true);
  elements["#movie_player"] = [player];
  mutate();
  assert.equal(errorScreen.hidden, true);
  assert.equal(player.loads.length, 1);
});

test("shows an error in the page source that is not about ad blockers, when the page has loaded", () => {
  const { errorScreen, run, mutate } = loadPage({}, "?v=abc", { "player-form": "1" });
  run(`Date.now = () => 1000; window.ytInitialPlayerResponse = { playabilityStatus: { status: "ERROR", reason: "Video unavailable" } };`);
  mutate();
  assert.equal(errorScreen.hidden, true);
  run('document.readyState = "complete";');
  mutate();
  assert.equal(errorScreen.hidden, true);
  run("Date.now = () => 7000;");
  mutate();
  assert.equal(errorScreen.hidden, false);
});

test("keeps the error screen hidden while the player has no status during a new request", () => {
  const player = fakePlayer("ERROR");
  const { errorScreen, run, mutate, tick } = loadPage({ "#movie_player": [player] }, "?v=abc", { "player-form": "1" });
  run("window.ytInitialPlayerResponse = { playabilityStatus: { status: 'ERROR' } };");
  mutate();
  assert.equal(player.loads.length, 1);
  player.status = null;
  mutate();
  assert.equal(errorScreen.hidden, true);
  tick();
  mutate();
  assert.equal(errorScreen.hidden, true);
  player.status = "OK";
  mutate();
  assert.equal(errorScreen.hidden, true);
  player.status = "LOGIN_REQUIRED";
  mutate();
  assert.equal(errorScreen.hidden, false);
});

test("does not hide the error screen at the start without a saved form", () => {
  const { errorScreen, mutate } = loadPage();
  assert.equal(errorScreen.hidden, false);
  mutate();
  assert.equal(errorScreen.hidden, false);
});

test("does not ask twice for the video in the page source without a saved form", () => {
  const player = fakePlayer("OK");
  const { run, mutate } = loadPage({ "#movie_player": [player] });
  run("window.ytInitialPlayerResponse = { videoDetails: {} };");
  mutate();
  assert.equal(player.loads.length, 0);
});

const LIMIT_REASONS = ["This content isn't available, try again later.", "This content isn’t available. Try again later."];

function limitedPlayer(reason) {
  const player = fakePlayer("ERROR");
  player.getPlayerResponse = () => ({ playabilityStatus: { status: player.status, reason: player.status === "ERROR" ? reason : null } });
  return player;
}

test("turns itself off and reloads once when YouTube says the content is not available", () => {
  for (const reason of LIMIT_REASONS) {
    const stored = { "player-form": "1" };
    const player = limitedPlayer(reason);
    const { reloads, errorScreen, mutate } = loadPage({ "#movie_player": [player] }, "?v=abc", stored);
    mutate();
    mutate();
    assert.equal(player.loads.length, 0);
    assert.equal(reloads(), 1);
    assert.equal(errorScreen.hidden, false);
    assert.ok(Number(stored["player-off-until"]) > Date.now());
    assert.deepEqual(Object.keys(stored).sort(), ["player-off-until", "player-report"]);
    assert.equal(stored["player-report"], "strong:not-available");
  }
});

function lightPage(search = "?v=abc", stored = {}) {
  const video = { currentTime: 0 };
  const player = fakePlayer("OK");
  player.ad = false;
  player.classList = { contains: (name) => name === "ad-showing" && player.ad };
  player.querySelector = (selector) => (selector === "video" ? video : null);
  return { video, player, stored, ...loadPage({ "#movie_player": [player] }, search, stored, {}) };
}

test("starts at the light level, which changes nothing on the page", () => {
  const { run, mutate, player, stored, reloads } = lightPage();
  mutate();
  assert.equal(run('JSON.stringify(JSON.parse(\'{"adSlots":[1]}\'))'), '{"adSlots":[1]}');
  assert.equal(run("Object.getOwnPropertyDescriptor(window, 'ytInitialPlayerResponse') === undefined"), true);
  assert.equal(run("document.adoptedStyleSheets.length"), 0);
  assert.equal(player.loads.length, 0);
  assert.equal(reloads(), 0);
  assert.deepEqual(stored, {});
});

test("goes to the strong level when a video ad stays on the screen", () => {
  const { player, stored, mutate, tick, reloads } = lightPage();
  player.ad = true;
  mutate();
  mutate();
  assert.equal(reloads(), 0);
  tick();
  mutate();
  assert.equal(reloads(), 1);
  assert.deepEqual(stored, { "player-strong": "1", "player-report": "light:ad-shown" });
});

test("stays light when the ad state is brief, or when the video changed", () => {
  const brief = lightPage();
  brief.player.ad = true;
  brief.mutate();
  brief.player.ad = false;
  brief.tick();
  assert.deepEqual(brief.stored, {});
  const changed = lightPage();
  changed.player.ad = true;
  changed.mutate();
  changed.run('location.search = "?v=next";');
  changed.tick();
  assert.deepEqual(changed.stored, {});
  assert.equal(changed.reloads(), 0);
});

test("waits for the next video when the ad comes in the middle of a video", () => {
  const { video, player, stored, run, mutate, tick, reloads } = lightPage();
  video.currentTime = 40;
  mutate();
  player.ad = true;
  mutate();
  tick();
  mutate();
  assert.deepEqual(stored, { "player-strong": "1", "player-report": "light:ad-shown" });
  assert.equal(reloads(), 0);
  run('location.search = "?v=next";');
  mutate();
  mutate();
  assert.equal(reloads(), 1);
});

test("goes to the strong level for the ad blocker warning, but not for the not available message", () => {
  const link = "https://support.google.com/youtube/answer/3037019";
  const warned = lightPage();
  warned.player.getPlayerResponse = () => ({ playabilityStatus: { status: "UNPLAYABLE", link } });
  warned.mutate();
  assert.equal(warned.reloads(), 1);
  assert.equal(warned.stored["player-report"], "light:ad-warning");
  for (const reason of LIMIT_REASONS) {
    const limited = lightPage();
    limited.player.getPlayerResponse = () => ({ playabilityStatus: { status: "ERROR", reason, link } });
    limited.mutate();
    assert.equal(limited.reloads(), 0);
    assert.deepEqual(limited.stored, { "player-report": "light:not-available" });
  }
});

test("does not go to the strong level again for a week after it failed", () => {
  const { player, stored, mutate, reloads } = lightPage("?v=abc", { "player-strong": "1", "player-off-until": String(Date.now() + 60000) });
  player.ad = true;
  mutate();
  assert.equal(reloads(), 0);
  assert.equal(stored["player-strong"], "1");
});

test("does not reload for an ad on a page without a video id, or when it cannot save the level", () => {
  const home = lightPage("");
  home.player.ad = true;
  home.mutate();
  assert.equal(home.reloads(), 0);
  const full = lightPage("?v=abc", new Proxy({}, { set: () => { throw new Error("Storage is full"); } }));
  full.player.ad = true;
  full.mutate();
  full.tick();
  full.mutate();
  assert.equal(full.reloads(), 0);
});

test("turns itself off when the message shows inside a player that reports no error", () => {
  const player = fakePlayer("OK");
  const { reloads, mutate } = loadPage({ "#movie_player": [player] });
  mutate();
  assert.equal(reloads(), 0);
  player.message = LIMIT_REASONS[1];
  mutate();
  assert.equal(reloads(), 1);
});

test("changes nothing on the page while it is off, and starts again later", () => {
  const player = limitedPlayer(LIMIT_REASONS[0]);
  const off = loadPage({ "#movie_player": [player] }, "?v=abc", { "player-form": "1", "player-off-until": String(Date.now() + 60000) });
  off.mutate();
  assert.equal(off.reloads(), 0);
  assert.equal(off.run('JSON.stringify(JSON.parse(\'{"adSlots":[1]}\'))'), '{"adSlots":[1]}');
  assert.equal(off.run(`JSON.stringify(${REQUEST})`).includes("params"), false);
  const later = loadPage({}, "?v=abc", { "player-off-until": String(Date.now() - 1) });
  assert.equal(later.run('JSON.stringify(JSON.parse(\'{"adSlots":[1]}\'))'), "{}");
});

test("turns itself off when every form is refused because of the ad blocker", () => {
  const player = fakePlayer("UNPLAYABLE");
  player.getPlayerResponse = () => ({ playabilityStatus: { status: "UNPLAYABLE", link: "https://support.google.com/youtube/answer/3037019" } });
  const { reloads, mutate, tick } = loadPage({ "#movie_player": [player] });
  mutate();
  tick();
  tick();
  assert.equal(reloads(), 0);
  tick();
  assert.equal(player.loads.length, 3);
  assert.equal(reloads(), 1);
});

test("does not reload for a video that is unavailable for another reason", () => {
  const player = limitedPlayer("Video unavailable. This video is private.");
  const { reloads, mutate, tick } = loadPage({ "#movie_player": [player] });
  mutate();
  tick();
  tick();
  tick();
  assert.equal(reloads(), 0);
});

test("does not reload when the browser cannot save that the script is off", () => {
  const stored = new Proxy({}, { set: () => { throw new Error("Storage is full"); } });
  const player = limitedPlayer(LIMIT_REASONS[0]);
  const { reloads, mutate } = loadPage({ "#movie_player": [player] }, "?v=abc", stored);
  mutate();
  assert.equal(reloads(), 0);
});

test("ignores a saved form that is not valid", () => {
  for (const value of ["7", "-1", "abc", ""]) {
    const { run } = loadPage({}, "?v=abc", { "player-form": value });
    assert.equal(run(`JSON.stringify(${REQUEST})`).includes("params"), false);
  }
});

test("does not retry on a page without a video id", () => {
  const player = fakePlayer("ERROR");
  const { mutate } = loadPage({ "#movie_player": [player] }, "");
  mutate();
  assert.equal(player.loads.length, 0);
});

const ADS = '"adPlacements":[1],"adSlots":[1],"playerAds":[1]';
const LIFT = `(function(){var f=document.createElement("iframe");Object.defineProperty(window,"fetch",{value:f.contentWindow.fetch})})()`;

function fakeScript(text) {
  const script = { nodeName: "SCRIPT", textContent: text, removed: 0, remove: () => { script.removed++; } };
  return script;
}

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

test("patched functions print as native and leave no marker on the page", () => {
  const { run } = loadPage();
  assert.equal(run("Function.prototype.toString.call(JSON.parse)"), "function parse() { [native code] }");
  assert.equal(run("JSON.parse.toString()"), "function parse() { [native code] }");
  assert.equal(run("Function.prototype.toString.toString()"), "function toString() { [native code] }");
  assert.equal(run("Promise.prototype.then.toString()"), "function then() { [native code] }");
  assert.equal(run("(function demo() { return 1; }).toString()"), "function demo() { return 1; }");
  assert.equal(run("JSON.parse.name + JSON.parse.length"), "parse2");
  assert.equal(run("Object.getOwnPropertyNames(window).some((k) => /hornwall/i.test(k))"), false);
  assert.equal(run('JSON.stringify({ a: 1 })'), '{"a":1}');
});

test("removes a script in the page source that takes unpatched functions", () => {
  const { mutate } = loadPage();
  const whole = fakeScript(LIFT);
  const filledLater = fakeScript(LIFT);
  const harmless = fakeScript('window.ytcfg = { "fetch": 1 };');
  mutate([
    { target: { nodeName: "HEAD" }, addedNodes: [whole, harmless] },
    { target: filledLater, addedNodes: [{ nodeName: "#text" }] },
  ]);
  assert.equal(whole.removed, 1);
  assert.equal(filledLater.removed, 1);
  assert.equal(harmless.removed, 0);
});

test("does not add such a script when the page inserts it, and still adds other nodes", () => {
  const { run } = loadPage();
  assert.equal(run(`{
    const parent = new Node();
    const bad = { nodeName: "SCRIPT", textContent: ${JSON.stringify(LIFT)} };
    const good = { nodeName: "SCRIPT", textContent: "var a = 1;" };
    const sameNode = parent.appendChild(bad) === bad && parent.insertBefore(bad, null) === bad;
    parent.appendChild(good);
    parent.insertBefore({ nodeName: "DIV" }, null);
    sameNode && parent.children.length === 2 && parent.children[1] === good;
  }`), true);
});

test("gives new frames the patched functions, again after each load", () => {
  const { run } = loadPage();
  assert.equal(run(`{
    const freshWindow = () => ({ JSON: { parse: 1 }, Response: { prototype: { json: 1 } }, Function: { prototype: { toString: 1 } } });
    const frame = { nodeName: "IFRAME", contentWindow: freshWindow(), listeners: [], addEventListener(type, cb) { this.listeners.push(cb); } };
    new Node().appendChild(frame);
    const first = frame.contentWindow.JSON.parse === JSON.parse
      && frame.contentWindow.Response.prototype.json === Response.prototype.json
      && frame.contentWindow.Function.prototype.toString === Function.prototype.toString;
    frame.contentWindow = freshWindow();
    new Node().appendChild(frame);
    frame.listeners[0]();
    first && frame.listeners.length === 1 && frame.contentWindow.JSON.parse === JSON.parse;
  }`), true);
});

test("leaves frames of other sites alone", () => {
  const { run, mutate } = loadPage();
  const blocked = { get JSON() { throw Object.assign(new Error("Blocked a frame"), { name: "SecurityError" }); } };
  const frame = { nodeName: "IFRAME", contentWindow: blocked, addEventListener: () => {} };
  mutate([{ target: { nodeName: "BODY" }, addedNodes: [frame, { nodeName: "IFRAME", contentWindow: null, addEventListener: () => {} }] }]);
  assert.equal(run('JSON.parse("1")'), 1);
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

test("drops only the callback that reports missing ads", async () => {
  const { run } = loadPage();
  assert.equal(await run(`Promise.resolve(2).then((v) => v * 2)`), 4);
  assert.equal(await run(`globalThis.hit = 0; Promise.resolve().then(() => { hit = 1; "onAbnormalityDetected"; }).then(() => hit)`), 0);
});
