import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const SCRIPTLETS = readFileSync(new URL("../src/content/scriptlets.js", import.meta.url), "utf8");
const REDIRECT = readFileSync(new URL("../src/content/scriptlet-redirect.js", import.meta.url), "utf8");

function load(source) {
  let now = 2000;
  const listeners = new Map();
  const openCalls = [];
  const redirects = [];
  const location = {
    href: "https://site.test/page",
    hostname: "site.test",
    assign: (url) => redirects.push(["assign", url]),
    replace: (url) => redirects.push(["replace", url]),
  };
  const window = {
    location,
    addEventListener: (type, callback) => {
      const callbacks = listeners.get(type) ?? [];
      callbacks.push(callback);
      listeners.set(type, callbacks);
    },
    open: (...args) => {
      openCalls.push(args);
      return "opened";
    },
  };
  class FakeDate extends Date {
    static now() {
      return now;
    }
  }
  const context = vm.createContext({ window, location, URL, Date: FakeDate });
  vm.runInContext(source, context);

  return {
    location,
    openCalls,
    redirects,
    dispatch: (type) => listeners.get(type)?.forEach((callback) => callback()),
    setNow: (value) => { now = value; },
    window,
  };
}

test("allows a popup within one second of a click and blocks it without a click", () => {
  const clicked = load(SCRIPTLETS);
  clicked.dispatch("click");
  clicked.setNow(2999);
  assert.equal(clicked.window.open("https://example.test"), "opened");
  assert.deepEqual(clicked.openCalls, [["https://example.test"]]);

  const automatic = load(SCRIPTLETS);
  assert.equal(automatic.window.open("https://example.test"), null);
  assert.deepEqual(automatic.openCalls, []);
});

test("blocks automatic cross-site redirects but allows same-site and gestured navigation", () => {
  const page = load(REDIRECT);

  assert.equal(page.location.assign("https://other.test/"), null);
  assert.equal(page.location.replace("https://other.test/"), null);
  assert.equal(page.window.open("https://other.test/"), null);
  assert.deepEqual(page.redirects, []);
  assert.deepEqual(page.openCalls, []);

  page.location.assign("/next");
  page.dispatch("click");
  page.setNow(3000);
  page.location.replace("https://other.test/after-click");
  assert.equal(page.window.open("https://other.test/new-tab"), "opened");
  assert.deepEqual(page.redirects, [
    ["assign", "/next"],
    ["replace", "https://other.test/after-click"],
  ]);
  assert.deepEqual(page.openCalls, [["https://other.test/new-tab"]]);
});
