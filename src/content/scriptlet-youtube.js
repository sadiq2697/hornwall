// MAIN-world scriptlet for YouTube. Video ads come from the same servers as the
// videos, so network rules can miss them. The light level only looks for ads. When one
// shows, the strong level removes the ad entries from the player data before the player
// reads it. When YouTube refuses a video at the strong level, the script turns itself off.
(() => {
  const STRONG_KEY = "player-strong";
  const OFF_KEY = "player-off-until";
  const OFF_MS = 7 * 24 * 60 * 60 * 1000;
  const REFUSAL = /support\.google\.com\/youtube\/answer\/3037019|enforcement/i;
  const NOT_AVAILABLE = /content isn['’]t available[.,]?\s*try again later/i;

  const isObject = (v) => v !== null && typeof v === "object";
  const currentVideo = () => new URLSearchParams(location.search).get("v");

  function readLevel() {
    try {
      if (Number(localStorage.getItem(OFF_KEY)) > Date.now()) return "off";
      return localStorage.getItem(STRONG_KEY) === "1" ? "strong" : "light";
    } catch (e) {
      console.warn("Could not read the video ad level", e);
      return "off";
    }
  }

  // youtube-report.js reads this code and removes it.
  function leaveReport(code) {
    try {
      localStorage.setItem("player-report", code);
    } catch (e) {
      console.warn("Could not save the report code", e);
    }
  }

  const errorMessage = (player) => player.querySelector(".ytp-error")?.textContent ?? "";

  const AD_CHECK_MS = 2000;

  // Only reads the page. The strong level starts when the network rules let a video ad through.
  function watchForAds() {
    let playedVideo = null;
    let waitingVideo = null;
    let checking = false;
    let done = false;
    let reportedVideo = null;

    function goStrong(videoId, atOnce, reason) {
      try {
        localStorage.setItem(STRONG_KEY, "1");
      } catch (e) {
        console.warn("Could not save the video ad level", e);
        done = true;
        return;
      }
      leaveReport(`light:${reason}`);
      if (atOnce) {
        done = true;
        location.reload();
      } else waitingVideo = videoId;
    }

    function refusalOf(player) {
      const status = typeof player.getPlayerResponse === "function" ? player.getPlayerResponse()?.playabilityStatus : null;
      const refused = isObject(status) && (status.status === "ERROR" || status.status === "UNPLAYABLE");
      const reason = (refused ? JSON.stringify(status) : "") + errorMessage(player);
      if (NOT_AVAILABLE.test(reason)) return "not-available";
      return REFUSAL.test(reason) ? "ad-warning" : null;
    }

    function look() {
      const videoId = currentVideo();
      if (done || checking || videoId === null) return;
      if (waitingVideo !== null) {
        if (videoId === waitingVideo) return;
        done = true;
        location.reload();
        return;
      }
      const player = document.querySelector("#movie_player");
      if (!player) return;
      const refusal = refusalOf(player);
      if (refusal === "ad-warning") {
        goStrong(videoId, true, refusal);
        return;
      }
      // The strong level sends more requests, so it cannot help here.
      if (refusal === "not-available") {
        if (reportedVideo !== videoId) leaveReport("light:not-available");
        reportedVideo = videoId;
        return;
      }
      if (!player.classList.contains("ad-showing")) {
        if ((player.querySelector("video")?.currentTime ?? 0) > 1) playedVideo = videoId;
        return;
      }
      checking = true;
      setTimeout(() => {
        checking = false;
        // A reload in the middle of a video loses the place, so it waits for the next video.
        if (currentVideo() === videoId && player.classList.contains("ad-showing")) goStrong(videoId, playedVideo !== videoId, "ad-shown");
      }, AD_CHECK_MS);
    }

    new MutationObserver(look).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ["class"] });
  }

  // Must run before any change to the page, because YouTube can detect the changes.
  const level = readLevel();
  if (level === "light" && window.top === window) watchForAds();
  if (level !== "strong") return;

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

  // Some accounts load videos through a new pipeline that the video servers refuse without ads.
  const NEW_PIPELINE = ["all_web_enable_network_machine", "all_web_network_machine_raw_request"];

  function useOldPipeline() {
    if (document.readyState === "complete") return;
    const config = window.ytcfg?.data_;
    if (!isObject(config)) return;
    const flags = config.EXPERIMENT_FLAGS;
    if (isObject(flags)) for (const k of NEW_PIPELINE) if (flags[k] === true) flags[k] = false;
    if (!isObject(config.WEB_PLAYER_CONTEXT_CONFIGS)) return;
    for (const player of Object.values(config.WEB_PLAYER_CONTEXT_CONFIGS)) {
      if (typeof player?.serializedExperimentFlags !== "string") continue;
      for (const k of NEW_PIPELINE) player.serializedExperimentFlags = player.serializedExperimentFlags.replace(`${k}=true`, `${k}=false`);
    }
  }

  // When YouTube refuses a video, each entry asks for it again in a form that carries no ads.
  const RETRY_FORMS = [
    (body) => ({ ...body, context: { ...body.context, client: { ...body.context.client, clientScreen: "CHANNEL" } } }),
    (body) => ({ ...body, params: "oAEBogYBLg" }),
    (body) => ({ ...body, params: "eAFgAQ" }),
  ];
  const RETRY_WAIT_MS = 4000;
  const FORM_KEY = "player-form";

  function readSavedForm() {
    try {
      const saved = Number.parseInt(localStorage.getItem(FORM_KEY) ?? "", 10);
      return Number.isInteger(saved) && saved >= 0 && saved < RETRY_FORMS.length ? saved : -1;
    } catch (e) {
      console.warn("Could not read the saved video form", e);
      return -1;
    }
  }

  let savedForm = readSavedForm();

  function saveForm(value) {
    savedForm = value;
    try {
      if (value < 0) localStorage.removeItem(FORM_KEY);
      else localStorage.setItem(FORM_KEY, String(value));
    } catch (e) {
      console.warn("Could not save the video form", e);
    }
  }

  // The form that worked last time is sent from the start.
  let form = savedForm;
  let retries = 0;
  let retriedVideo = null;
  let waiting = false;
  let sawPlayer = false;

  function ask(player, videoId, response, params) {
    const fromLink = Number.parseInt(params.get("t") ?? "", 10);
    const start = response.playerConfig?.playbackStartConfig?.startSeconds ?? (Number.isFinite(fromLink) ? fromLink : 0);
    waiting = true;
    setTimeout(() => {
      waiting = false;
      retryRefusedVideo();
    }, RETRY_WAIT_MS);
    player.loadVideoById(videoId, start);
  }

  const isVideoRequest = (v) => isObject(v) && isObject(v.playbackContext?.contentPlaybackContext) && isObject(v.context?.client);

  patch(JSON, "stringify", (target, self, args) => {
    const [value, ...rest] = args;
    if (form < 0 || !isVideoRequest(value)) return Reflect.apply(target, self, args);
    return Reflect.apply(target, self, [RETRY_FORMS[form](value), ...rest]);
  });

  // A style rule hides the error screen with no delay. A change to the element comes too late to stop a flash.
  const cover = new CSSStyleSheet();
  cover.replaceSync("yt-playability-error-supported-renderers#error-screen, ytd-enforcement-message-view-model { display: none !important; }");
  cover.disabled = true;

  function hideErrorScreen(hidden) {
    if (!document.adoptedStyleSheets.includes(cover)) document.adoptedStyleSheets = [...document.adoptedStyleSheets, cover];
    if (cover.disabled === hidden) cover.disabled = !hidden;
  }

  // YouTube can put its refusal in the page source, so the screen is hidden before the page is drawn.
  hideErrorScreen(savedForm >= 0);

  let checkedSource = null;
  let sourceRefused = false;

  function sourceIsRefused() {
    if (checkedSource !== initial) {
      checkedSource = initial;
      const status = isObject(initial) ? initial.playabilityStatus : null;
      sourceRefused = isObject(status) && status.status !== "OK" && REFUSAL.test(JSON.stringify(status));
    }
    return sourceRefused;
  }

  const PLAYER_GRACE_MS = 5000;
  let loadedAt = null;

  // Before the player exists, no retry is possible. Another error, such as a private video, shows soon after the page has loaded.
  function hideBeforePlayer() {
    if (savedForm < 0) return false;
    if (document.readyState !== "complete") return true;
    loadedAt ??= Date.now();
    return sourceIsRefused() || Date.now() - loadedAt < PLAYER_GRACE_MS;
  }

  // After a retry works, the page still hides the player.
  function showPlayer() {
    const page = document.querySelector("ytd-watch-flexy[player-unavailable]");
    if (page) page.removeAttribute("player-unavailable");
  }

  let turnedOff = false;

  // The real video matters more than ad removal. Without a saved value, the page would reload again and again.
  function turnOff(reason) {
    if (turnedOff) return;
    turnedOff = true;
    try {
      localStorage.setItem(OFF_KEY, String(Date.now() + OFF_MS));
      localStorage.removeItem(STRONG_KEY);
      localStorage.removeItem(FORM_KEY);
    } catch (e) {
      console.warn("Could not turn the video script off", e);
      return;
    }
    leaveReport(`strong:${reason}`);
    location.reload();
  }

  function retryRefusedVideo() {
    const player = document.querySelector("#movie_player");
    const response = typeof player?.getPlayerResponse === "function" && typeof player.loadVideoById === "function"
      ? player.getPlayerResponse() : null;
    if (!isObject(response)) {
      if (!waiting) hideErrorScreen(hideBeforePlayer());
      return;
    }
    const status = response.playabilityStatus?.status ?? null;
    const refused = status === "ERROR" || status === "UNPLAYABLE";
    const params = new URLSearchParams(location.search);
    const videoId = currentVideo();
    const reason = refused ? JSON.stringify(response.playabilityStatus) : "";
    if (videoId !== null && NOT_AVAILABLE.test(reason + errorMessage(player))) {
      hideErrorScreen(false);
      turnOff("not-available");
      return;
    }
    const firstLook = !sawPlayer;
    sawPlayer = true;
    // The video in the page source was not asked for with the saved form, so it is asked for again at once.
    if (firstLook && form >= 0 && isObject(initial) && videoId !== null) {
      retriedVideo = videoId;
      retries = 1;
      hideErrorScreen(true);
      ask(player, videoId, response, params);
      return;
    }
    if (refused && videoId !== null && videoId !== retriedVideo) {
      retriedVideo = videoId;
      retries = 0;
    }
    const canRetry = refused && videoId !== null && retries < RETRY_FORMS.length;
    if (form >= 0 || canRetry) {
      // The error screen shows only for an error of another type, or when every form failed.
      // During a new request the player has no status, and the screen must stay hidden.
      const otherError = status !== null && status !== "OK" && !refused;
      hideErrorScreen(waiting || !(otherError || (refused && !canRetry)));
      if (status === "OK") showPlayer();
    }
    if (status === "OK" && form >= 0 && savedForm !== form) saveForm(form);
    if (refused && !waiting && retries === RETRY_FORMS.length) {
      if (savedForm >= 0) saveForm(-1);
      if (videoId !== null && REFUSAL.test(reason)) turnOff("refused");
    }
    if (waiting || !canRetry) return;
    form = (form + 1) % RETRY_FORMS.length;
    retries += 1;
    ask(player, videoId, response, params);
  }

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
    useOldPipeline();
    skipAd();
    closeWarning();
    retryRefusedVideo();
  }).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ["class", "player-unavailable"] });
})();
