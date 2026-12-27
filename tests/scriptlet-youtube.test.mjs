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
  vm.runInContext(`globalThis.window = globalThis;
    globalThis.Node = class Node {
      constructor() { this.children = []; }
      appendChild(node) { this.children.push(node); return node; }
      insertBefore(node) { this.children.unshift(node); return node; }
    };`, context);
  vm.runInContext(SOURCE, context);
  return { run: (code) => vm.runInContext(code, context), mutate: (records = []) => onMutation(records) };
}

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
