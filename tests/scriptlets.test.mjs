import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

function loadPage(script) {
  const listeners = new Map();
  const calls = [];
  let now = 10_000;
  const opened = {};
  const location = {
    href: "https://shop.example.com/cart",
    hostname: "shop.example.com",
    assign(url) { calls.push(["assign", url]); },
    replace(url) { calls.push(["replace", url]); },
  };
  const context = vm.createContext({
    Date: { now: () => now },
    URL,
    location,
    open(...args) { calls.push(["open", ...args]); return opened; },
    addEventListener(event, listener) { listeners.set(event, listener); },
  });
  vm.runInContext("globalThis.window = globalThis;", context);
  const source = readFileSync(new URL(`../src/content/${script}`, import.meta.url), "utf8");
  vm.runInContext(source, context);
  return {
    calls, opened,
    run: (code) => vm.runInContext(code, context),
    click: () => listeners.get("click")(),
    advance: (ms) => { now += ms; },
  };
}

test("blocks popups without a click and allows them for less than one second afterward", () => {
  const { calls, opened, run, click, advance } = loadPage("scriptlets.js");
  const open = () => run('window.open("https://other.example.net/", "_blank")');
  assert.equal(open(), null);
  assert.deepEqual(calls, []);
  click();
  advance(999);
  assert.equal(open(), opened);
  assert.deepEqual(calls, [["open", "https://other.example.net/", "_blank"]]);
  advance(1);
  assert.equal(open(), null);
  assert.equal(calls.length, 1);
});

test("blocks cross-site redirects and popups without a recent click", () => {
  const { calls, opened, run, click, advance } = loadPage("scriptlet-redirect.js");
  const url = "https://other.example.net/";
  const redirect = (method) => run(`location.${method}("${url}")`);
  const open = () => run(`window.open("${url}", "_blank")`);
  assert.equal(redirect("assign"), null);
  assert.equal(redirect("replace"), null);
  assert.equal(open(), null);
  assert.deepEqual(calls, []);
  click();
  advance(1499);
  redirect("assign");
  redirect("replace");
  assert.equal(open(), opened);
  assert.deepEqual(calls, [["assign", url], ["replace", url], ["open", url, "_blank"]]);
  advance(1);
  assert.equal(redirect("assign"), null);
  assert.equal(redirect("replace"), null);
  assert.equal(open(), null);
  assert.equal(calls.length, 3);
});

test("allows same-site redirects with no click", () => {
  const { calls, opened, run } = loadPage("scriptlet-redirect.js");
  run('location.assign("/checkout")');
  run('location.replace("https://account.example.com/")');
  assert.equal(run('window.open("/help", "_blank")'), opened);
  assert.deepEqual(calls, [
    ["assign", "/checkout"],
    ["replace", "https://account.example.com/"],
    ["open", "/help", "_blank"],
  ]);
});
