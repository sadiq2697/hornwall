import { test } from "node:test";
import assert from "node:assert/strict";
import { installChromeMock } from "./helpers/chrome-mock.mjs";
import { reloadWhenUpdated } from "../src/background/self-update.js";

function setup(disk, manifest = { version: "1.0.0" }) {
  installChromeMock();
  const state = { disk, reloads: 0, reads: 0 };
  chrome.runtime = { getManifest: () => manifest, getURL: (path) => path, reload: () => { state.reloads++; } };
  globalThis.fetch = async () => { state.reads++; return { ok: true, json: async () => ({ version: state.disk }) }; };
  return state;
}

test("reloads once, at the second check that finds the same new version", async () => {
  const state = setup("1.0.1");
  assert.equal(await reloadWhenUpdated(), false);
  assert.equal(await reloadWhenUpdated(), true);
  assert.equal(await reloadWhenUpdated(), false);
  assert.equal(state.reloads, 1);
});

test("waits again when the version changes between checks", async () => {
  const state = setup("1.0.1");
  await reloadWhenUpdated();
  state.disk = "1.0.2";
  assert.equal(await reloadWhenUpdated(), false);
  assert.equal(await reloadWhenUpdated(), true);
});

test("does nothing for the same version, or for a copy from the store", async () => {
  const same = setup("1.0.0");
  await reloadWhenUpdated();
  await reloadWhenUpdated();
  assert.equal(same.reloads, 0);
  const store = setup("1.0.1", { version: "1.0.0", update_url: "https://clients2.google.com/service/update2/crx" });
  await reloadWhenUpdated();
  assert.equal(store.reads, 0);
});
