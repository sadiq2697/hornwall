// MAIN-world scriptlet for YouTube. Video ads come from the same servers as the
// videos, so network rules cannot block them. This removes the ad entries from the
// player data before the player reads it.
(() => {
  const AD_KEYS = ["adPlacements", "adSlots", "playerAds"];
  const natives = new WeakMap();

  function patch(owner, name, apply) {
    const native = owner[name];
    const patched = new Proxy(native, { apply });
    natives.set(patched, native);
    owner[name] = patched;
  }

  // A proxy prints without its name, so patched functions report their native text.
  patch(Function.prototype, "toString", (target, self, args) => Reflect.apply(target, natives.get(self) ?? self, args));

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

  patch(JSON, "parse", (target, self, args) => prune(Reflect.apply(target, self, args)));
  patch(Response.prototype, "json", (target, self, args) => Reflect.apply(target, self, args).then(prune));

  // The player reports missing ads through this callback.
  patch(Promise.prototype, "then", (target, self, args) => {
    const [callback, ...rest] = args;
    const reports = typeof callback === "function"
      && Function.prototype.toString.call(callback).includes("onAbnormalityDetected");
    return Reflect.apply(target, self, reports ? [() => {}, ...rest] : args);
  });

  // YouTube can add a script that takes unpatched functions from a new frame.
  const LIFTS_NATIVES = /(?:window|self|globalThis)\s*,\s*["']fetch["']/;
  const liftsNatives = (node) => node?.nodeName === "SCRIPT" && LIFTS_NATIVES.test(node.textContent);

  function shareWithFrame(frame) {
    const win = frame.contentWindow;
    if (!win) return;
    try {
      win.JSON.parse = JSON.parse;
      win.Response.prototype.json = Response.prototype.json;
      win.Function.prototype.toString = Function.prototype.toString;
    } catch (e) {
      // Frames of other sites refuse access, and the page cannot use them either.
      if (e.name !== "SecurityError") console.warn("Could not prepare a frame", e);
    }
  }

  const watched = new WeakSet();

  function watchFrame(node) {
    if (node?.nodeName !== "IFRAME" || watched.has(node)) return;
    watched.add(node);
    node.addEventListener("load", () => shareWithFrame(node));
    shareWithFrame(node);
  }

  // A script added this way runs at once, so it must be stopped before it is added.
  for (const name of ["appendChild", "insertBefore"]) {
    patch(Node.prototype, name, (target, self, args) => {
      const [node] = args;
      if (liftsNatives(node)) return node;
      const result = Reflect.apply(target, self, args);
      watchFrame(node);
      return result;
    });
  }

  // A script in the page source runs after this callback, so removing it here stops it.
  function checkAdded(records) {
    for (const record of records) {
      if (liftsNatives(record.target)) record.target.remove();
      for (const node of record.addedNodes) {
        if (liftsNatives(node)) node.remove();
        else watchFrame(node);
      }
    }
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

  new MutationObserver((records) => {
    checkAdded(records);
    skipAd();
    closeWarning();
  }).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ["class"] });
})();
