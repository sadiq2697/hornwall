// Block page (extension page, classic script).
const parts = location.hash.match(/^#(still&)?url=(.*)$/);

function blockedUrl() {
  if (!parts) return "";
  try { return decodeURIComponent(parts[2]); } catch { return ""; }
}
function hostOf(url) { try { return new URL(url).hostname; } catch { return ""; } }

const url = blockedUrl();
const host = hostOf(url);
if (host) document.getElementById("host").textContent = host;

const back = document.getElementById("back");
const proceed = document.getElementById("proceed");
const errorEl = document.getElementById("error");

function showError(text) {
  errorEl.textContent = text;
  errorEl.hidden = false;
}

if (parts && parts[1]) {
  document.getElementById("reason").textContent = "Hornwall allowed this page, but it is still blocked.";
  showError(`Another extension or a browser setting blocks ${host || "this site"}. Check your other ad blockers.`);
}

async function send(message) {
  const res = await chrome.runtime.sendMessage(message);
  if (!res || !res.ok) throw new Error((res && res.error) || "No response from Hornwall.");
}

back.addEventListener("click", async () => {
  back.disabled = true;
  try {
    await send({ type: "GO_BACK" });
  } catch (e) {
    showError(`Could not go back: ${e instanceof Error ? e.message : String(e)}`);
  }
  back.disabled = false;
});

proceed.addEventListener("click", async () => {
  if (!host || !url) { showError("Hornwall could not read the blocked address."); return; }
  proceed.disabled = true;
  errorEl.hidden = true;
  try {
    await send({ type: "BYPASS_SITE", host });
  } catch (e) {
    proceed.disabled = false;
    showError(`Could not allow this site: ${e instanceof Error ? e.message : String(e)}`);
    return;
  }
  location.href = url;
});
