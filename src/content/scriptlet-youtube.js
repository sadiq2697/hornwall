// MAIN-world scriptlet for YouTube. Video ads come from the same servers as the
// videos, so network rules cannot block them. This removes the ad entries from the
// player data before the player reads it, and skips any ad that still starts.
(() => {
  if (window.__hornwallYouTube) return;
  window.__hornwallYouTube = true;

  const AD_KEYS = ["adPlacements", "adSlots", "playerAds", "adBreakHeartbeatParams"];

  function prune(obj) {
    if (!obj || typeof obj !== "object") return obj;
    for (const target of [obj, obj.playerResponse]) {
      if (!target || typeof target !== "object") continue;
      for (const k of AD_KEYS) if (k in target) delete target[k];
    }
    return obj;
  }

  let initial = prune(window.ytInitialPlayerResponse);
  Object.defineProperty(window, "ytInitialPlayerResponse", {
    configurable: true,
    get: () => initial,
    set: (v) => { initial = prune(v); },
  });

  const nativeParse = JSON.parse;
  JSON.parse = function (...args) {
    return prune(nativeParse.apply(this, args));
  };

  const nativeJson = Response.prototype.json;
  Response.prototype.json = function (...args) {
    return nativeJson.apply(this, args).then(prune);
  };

  function skipAd() {
    const player = document.querySelector(".html5-video-player");
    if (!player || !player.classList.contains("ad-showing")) return;
    const video = player.querySelector("video");
    if (video && Number.isFinite(video.duration)) video.currentTime = video.duration;
    for (const btn of document.querySelectorAll(".ytp-skip-ad-button, .ytp-ad-skip-button, .ytp-ad-skip-button-modern")) btn.click();
  }

  new MutationObserver(skipAd).observe(document, { subtree: true, attributes: true, attributeFilter: ["class"] });
})();
