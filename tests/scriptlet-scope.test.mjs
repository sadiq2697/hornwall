import { test } from "node:test";
import assert from "node:assert/strict";
import { scriptletScope } from "../src/background/scriptlet-scope.js";

const YT = ["youtube.com", "youtube-nocookie.com"];

test("runs on its own domains when nothing is allowlisted", () => {
  assert.deepEqual(scriptletScope(YT, [], false), {
    matches: ["*://*.youtube.com/*", "*://*.youtube-nocookie.com/*"], excludeMatches: [],
  });
  assert.deepEqual(scriptletScope(null, [], false), { matches: ["<all_urls>"], excludeMatches: [] });
});

test("skips allowlisted sites", () => {
  assert.deepEqual(scriptletScope(YT, ["www.youtube.com", "10.0.0.1", ""], false).excludeMatches,
    ["*://*.www.youtube.com/*", "*://10.0.0.1/*"]);
});

test("inverted allowlist runs only on listed sites", () => {
  assert.deepEqual(scriptletScope(YT, ["www.youtube.com", "example.com"], true).matches, ["*://*.www.youtube.com/*"]);
  assert.deepEqual(scriptletScope(null, ["example.com"], true).matches, ["*://*.example.com/*"]);
  assert.equal(scriptletScope(YT, ["example.com"], true), null);
});
