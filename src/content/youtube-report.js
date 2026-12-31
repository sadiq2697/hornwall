// The YouTube script runs in the page and cannot send messages, so it leaves a short code here.
(() => {
  function sendCode() {
    try {
      const code = localStorage.getItem("player-report");
      if (code === null) return;
      localStorage.removeItem("player-report");
      chrome.runtime.sendMessage({ type: "YOUTUBE_REPORT", code }).catch((e) => console.warn("Hornwall: could not pass on the YouTube report", e));
    } catch (e) {
      console.warn("Hornwall: could not read the YouTube report", e);
    }
  }

  sendCode();
  document.addEventListener("yt-navigate-finish", sendCode);
})();
