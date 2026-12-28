// Block page (extension page, classic script).
function blockedUrl() {
  const m = location.hash.match(/#url=(.*)$/);
  if (!m) return "";
  try { return decodeURIComponent(m[1]); } catch { return ""; }
}
function hostOf(url) { try { return new URL(url).hostname; } catch { return ""; } }

const url = blockedUrl();
const host = hostOf(url);
if (host) document.getElementById("host").textContent = host;

document.getElementById("back").addEventListener("click", () => {
  if (history.length > 1) history.back();
  else chrome.tabs && chrome.tabs.getCurrent((t) => t && chrome.tabs.remove(t.id));
});

const proceed = document.getElementById("proceed");
const errorEl = document.getElementById("error");

function showError(text) {
  errorEl.textContent = text;
  errorEl.hidden = false;
}

proceed.addEventListener("click", async () => {
  if (!host || !url) { showError("Hornwall could not read the blocked address."); return; }
  proceed.disabled = true;
  errorEl.hidden = true;
  try {
    const res = await chrome.runtime.sendMessage({ type: "BYPASS_SITE", host });
    if (!res || !res.ok) throw new Error((res && res.error) || "No response from Hornwall.");
  } catch (e) {
    proceed.disabled = false;
    showError(`Could not allow this site: ${e instanceof Error ? e.message : String(e)}`);
    return;
  }
  location.href = url;
});
