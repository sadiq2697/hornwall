import { getLocal, getSettings, setLocal } from "../lib/storage.js";
import { dayKey } from "../lib/stats.js";

// A Sentry DSN is public: it can only send reports, not read them.
export const REPORT_HOST = "o4510571638161408.ingest.us.sentry.io";
const PROJECT = "4512694352281600";
const KEY = "c54148a51a49342403711ee90d9131bc";
const MAX_PER_DAY = 10;
const MAX_LOGS_PER_DAY = 50;
// Raise this when Hornwall starts to send something new, so every user sees the notice again.
export const NOTICE_VERSION = 2;

const YOUTUBE_REPORTS = new Set(["light:ad-shown", "light:ad-warning", "light:not-available", "strong:not-available", "strong:refused"]);

// Reports must not show which sites a person visits.
export function cleanText(text) {
  return text
    .replace(/chrome-extension:\/\/[a-p]{32}\//g, "app:///")
    .replace(/\b(?:https?|wss?|ftp|file|blob|data):\S+/gi, "[link]")
    .replace(/\S+@\S+/g, "[email]")
    .replace(/(?<![\w/.-])(?:[a-z0-9-]+\.)+[a-z][a-z0-9-]+(?![\w-])/gi, (name) => (/^chrome\.|\.(?:js|json|html)$/i.test(name) ? name : "[site]"))
    .slice(0, 300);
}

export function framesOf(stack) {
  const frames = [];
  for (const line of stack.split("\n")) {
    const m = line.match(/^\s*at (?:async )?(?:(.+?) \()?chrome-extension:\/\/[a-p]{32}\/([\w./-]+):(\d+):(\d+)\)?$/);
    if (m) frames.unshift({ function: m[1] ?? "?", filename: `app:///${m[2]}`, lineno: Number(m[3]), colno: Number(m[4]), in_app: true });
  }
  return frames;
}

export function buildEvent({ place, error, tags }) {
  const manifest = chrome.runtime.getManifest();
  const isError = error instanceof Error;
  const frames = framesOf(isError ? error.stack ?? "" : "");
  const value = { type: isError ? error.name : "Error", value: cleanText(isError ? error.message : String(error)) };
  return {
    event_id: crypto.randomUUID().replaceAll("-", ""),
    timestamp: Date.now() / 1000,
    platform: "javascript",
    level: "error",
    release: `hornwall@${manifest.version}`,
    environment: "update_url" in manifest ? "store" : "unpacked",
    sdk: { name: "hornwall.report", version: manifest.version, settings: { infer_ip: "never" } },
    tags: { place, ...tags },
    exception: { values: [frames.length ? { ...value, stacktrace: { frames } } : value] },
  };
}

async function send(header, itemHeader, item) {
  const body = [{ ...header, sent_at: new Date().toISOString() }, itemHeader, item].map((part) => JSON.stringify(part)).join("\n");
  const res = await fetch(`https://${REPORT_HOST}/api/${PROJECT}/envelope/?sentry_version=7&sentry_key=${KEY}`, { method: "POST", body, credentials: "omit" });
  if (!res.ok) throw new Error(`The report server answered ${res.status}.`);
}

// Nothing is sent before the user has seen the notice.
async function maySend() {
  const [settings, notice] = await Promise.all([getSettings(), getLocal("noticeVersion", 0)]);
  return settings.ui.errorReports && notice >= NOTICE_VERSION;
}

// Sends each problem once a day at most.
async function reportOnce(details) {
  if (!await maySend()) return false;
  const event = buildEvent(details);
  const [{ type, value }] = event.exception.values;
  const problem = `${details.place}|${type}|${value}`;
  const day = dayKey(new Date());
  const saved = await getLocal("reportLog", { day, problems: [] });
  const problems = saved.day === day ? saved.problems : [];
  if (problems.includes(problem) || problems.length >= MAX_PER_DAY) return false;
  await setLocal("reportLog", { day, problems: [...problems, problem] });
  await send({ event_id: event.event_id }, { type: "event" }, event);
  return true;
}

const typeOf = (value) => (typeof value === "string" ? "string" : typeof value === "boolean" ? "boolean" : "integer");

export function buildLog(message, details) {
  const manifest = chrome.runtime.getManifest();
  const attributes = {
    ...details,
    "sentry.release": `hornwall@${manifest.version}`,
    "sentry.environment": "update_url" in manifest ? "store" : "unpacked",
  };
  return {
    timestamp: Date.now() / 1000,
    // Sentry needs this value. A new one for each log means that logs cannot be joined to follow a person.
    trace_id: crypto.randomUUID().replaceAll("-", ""),
    level: "info",
    severity_number: 9,
    body: message,
    attributes: Object.fromEntries(Object.entries(attributes).map(([key, value]) => [key, { value, type: typeOf(value) }])),
  };
}

async function logNow(message, details) {
  if (!await maySend()) return false;
  const day = dayKey(new Date());
  const saved = await getLocal("logCount", { day, count: 0 });
  const count = saved.day === day ? saved.count : 0;
  if (count >= MAX_LOGS_PER_DAY) return false;
  await setLocal("logCount", { day, count: count + 1 });
  const sdk = { name: "hornwall.report", version: chrome.runtime.getManifest().version, settings: { infer_ip: "never" } };
  await send({ sdk }, { type: "log", item_count: 1, content_type: "application/vnd.sentry.items.log+json" }, { items: [buildLog(message, details)] });
  return true;
}

// One at a time, so two events at once cannot pass the daily limits.
let queue = Promise.resolve(false);

function enqueue(task) {
  queue = queue.then(task).catch((e) => {
    console.warn("Hornwall: could not send the report", e);
    return false;
  });
  return queue;
}

export function report(place, error, tags = {}) {
  return enqueue(() => reportOnce({ place, error, tags }));
}

// Messages and details are fixed words, numbers, and on or off values. Never pass a site, a link, or a list address.
export function log(message, details = {}) {
  return enqueue(() => logNow(message, details));
}

// How Hornwall is set up, without the content of any list.
export async function logDailyStatus() {
  const day = dayKey(new Date());
  if (!await maySend() || await getLocal("statusDay", null) === day) return false;
  await setLocal("statusDay", day);
  const s = await getSettings();
  return log("Daily status", {
    blocking_on: s.enabled,
    youtube_on: s.scriptlets.youtube,
    lists_on: Object.keys(s.rulesets).filter((id) => s.rulesets[id]).sort().join(","),
    custom_lists: s.customListUrls.length,
    allowed_sites: s.allowlist.length,
  });
}

export function logError(place, error) {
  console.error(`Hornwall: ${place}`, error);
  report(place, error);
}

export function reportYoutube(code) {
  if (!YOUTUBE_REPORTS.has(code)) return Promise.resolve(false);
  const [level, reason] = code.split(":");
  const details = { youtube_level: level, youtube_reason: reason };
  if (reason === "ad-shown") return log("YouTube showed an ad", details);
  return report("YouTube", `YouTube at the ${level} level: ${reason}`, details);
}
