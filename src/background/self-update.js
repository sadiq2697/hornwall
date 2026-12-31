import { getLocal, setLocal } from "../lib/storage.js";

// Chrome updates store copies by itself. A copy loaded from a folder must reload to use new files.
export async function reloadWhenUpdated() {
  const current = chrome.runtime.getManifest();
  if ("update_url" in current) return false;
  const res = await fetch(chrome.runtime.getURL("manifest.json"), { cache: "no-store" });
  if (!res.ok) throw new Error(`Could not read the manifest on the disk: ${res.status}`);
  const { version } = await res.json();
  if (typeof version !== "string" || version === current.version) return false;
  const seen = await getLocal("versionOnDisk", { version: null, reloaded: false });
  if (seen.version !== version) {
    // The files can still be changing, so the reload waits for the next check.
    await setLocal("versionOnDisk", { version, reloaded: false });
    return false;
  }
  // If Chrome keeps the old version after a reload, another reload cannot help.
  if (seen.reloaded) return false;
  await setLocal("versionOnDisk", { version, reloaded: true });
  chrome.runtime.reload();
  return true;
}
