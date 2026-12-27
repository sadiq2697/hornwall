// MAIN-world scriptlet for YouTube. Video ads come from the same servers as the
// videos, so network rules cannot block them. This removes the ad entries from the
// player data before the player reads it.
(() => {
  const AD_KEYS = ["adPlacements", "adSlots", "playerAds"];

  const isObject = (v) => v !== null && typeof v === "object";

  function pruneOne(obj) {
    if (!isObject(obj)) return;
    for (const target of [obj, obj.playerResponse]) {
      if (!isObject(target)) continue;
      for (const k of AD_KEYS) if (k in target) delete target[k];
    }
  }

  function prune(data) {
    if (Array.isArray(data)) data.forEach(pruneOne);
    else pruneOne(data);
    return data;
  }

  let initial = prune(window.ytInitialPlayerResponse);
  Object.defineProperty(window, "ytInitialPlayerResponse", {
    configurable: true,
    enumerable: true,
    get: () => initial,
    set: (v) => { initial = prune(v); },
  });

  // Proxies keep the native name, length and source text.
  JSON.parse = new Proxy(JSON.parse, {
    apply: (target, self, args) => prune(Reflect.apply(target, self, args)),
  });
  Response.prototype.json = new Proxy(Response.prototype.json, {
    apply: (target, self, args) => Reflect.apply(target, self, args).then(prune),
  });

  // Only clicks YouTube's own button. Seeking an ad to its end is easy to detect.
  function skipAd() {
    if (!document.querySelector(".html5-video-player.ad-showing")) return;
    for (const btn of document.querySelectorAll(".ytp-skip-ad-button, .ytp-ad-skip-button, .ytp-ad-skip-button-modern")) btn.click();
  }

  function closeWarning() {
    // A warning outside a dialog replaces the video. Removing it leaves a black player.
    const dialog = document.querySelector("ytd-enforcement-message-view-model")?.closest("tp-yt-paper-dialog") ?? null;
    if (!dialog) return;
    dialog.remove();
    for (const backdrop of document.querySelectorAll("tp-yt-iron-overlay-backdrop")) backdrop.remove();
    const video = document.querySelector(".html5-video-player video");
    if (video && video.paused) video.play().catch((e) => console.warn("Could not resume the video", e));
  }

  new MutationObserver(() => {
    skipAd();
    closeWarning();
  }).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ["class"] });
})();
