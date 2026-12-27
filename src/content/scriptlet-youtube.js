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

  // The player reports missing ads through this callback.
  Promise.prototype.then = new Proxy(Promise.prototype.then, {
    apply: (target, self, args) => {
      const [callback, ...rest] = args;
      const reports = typeof callback === "function"
        && Function.prototype.toString.call(callback).includes("onAbnormalityDetected");
      return Reflect.apply(target, self, reports ? [() => {}, ...rest] : args);
    },
  });

  // YouTube may refuse a video when it finds an ad blocker. Each entry asks for it in another form.
  const RETRY_FORMS = [
    (body) => ({ ...body, context: { ...body.context, client: { ...body.context.client, clientScreen: "CHANNEL" } } }),
    (body) => ({ ...body, params: "oAEBogYBLg" }),
    (body) => ({ ...body, params: "eAFgAQ" }),
  ];
  const RETRY_WAIT_MS = 3000;
  const HELP_PAGE = "support.google.com/youtube/answer/3037019";
  let form = -1;
  let retries = 0;
  let retriedVideo = null;
  let waiting = false;

  const isVideoRequest = (v) => isObject(v) && isObject(v.playbackContext?.contentPlaybackContext) && isObject(v.context?.client);

  JSON.stringify = new Proxy(JSON.stringify, {
    apply: (target, self, args) => {
      const [value, ...rest] = args;
      if (form < 0 || !isVideoRequest(value)) return Reflect.apply(target, self, args);
      return Reflect.apply(target, self, [RETRY_FORMS[form](value), ...rest]);
    },
  });

  function isRefused(response) {
    const warning = document.querySelector("ytd-enforcement-message-view-model");
    if (warning && warning.offsetParent !== null) return true;
    const status = response.playabilityStatus;
    if (!isObject(status) || status.status === "OK") return false;
    return JSON.stringify([status, response.auxiliaryUi ?? null]).includes(HELP_PAGE);
  }

  function retryRefusedVideo() {
    if (waiting) return;
    const player = document.querySelector("#movie_player");
    if (typeof player?.getPlayerResponse !== "function" || typeof player.loadVideoById !== "function") return;
    const response = player.getPlayerResponse();
    const videoId = response?.videoDetails?.videoId ?? null;
    if (videoId === null || !isRefused(response)) return;
    if (videoId !== retriedVideo) {
      retriedVideo = videoId;
      retries = 0;
    }
    if (retries === RETRY_FORMS.length) return;
    retries += 1;
    form = (form + 1) % RETRY_FORMS.length;
    waiting = true;
    setTimeout(() => {
      waiting = false;
      retryRefusedVideo();
    }, RETRY_WAIT_MS);
    player.loadVideoById(videoId, response.playerConfig?.playbackStartConfig?.startSeconds ?? 0);
  }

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
    retryRefusedVideo();
  }).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ["class"] });
})();
