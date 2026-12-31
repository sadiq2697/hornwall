import { getLocal, getSettings, setLocal } from "../lib/storage.js";
import { dayKey } from "../lib/stats.js";

// A Sentry DSN is public: it can only send reports, not read them.
export const REPORT_HOST = "o4510571638161408.ingest.us.sentry.io";
const PROJECT = "4512694352281600";
const KEY = "c54148a51a49342403711ee90d9131bc";
const MAX_PER_DAY = 10;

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

async function send(event) {
  const body = [{ event_id: event.event_id, sent_at: new Date().toISOString() }, { type: "event" }, event].map((part) => JSON.stringify(part)).join("\n");
  const res = await fetch(`https://${REPORT_HOST}/api/${PROJECT}/envelope/?sentry_version=7&sentry_key=${KEY}`, { method: "POST", body, credentials: "omit" });
  if (!res.ok) throw new Error(`The report server answered ${res.status}.`);
}

// Sends each problem once a day at most, and only after the user has seen the notice about reports.
async function reportOnce(details) {
  const [settings, noticeShown] = await Promise.all([getSettings(), getLocal("reportNoticeShown", false)]);
  if (!settings.ui.errorReports || !noticeShown) return false;
  const event = buildEvent(details);
  const [{ type, value }] = event.exception.values;
  const problem = `${details.place}|${type}|${value}`;
  const day = dayKey(new Date());
  const saved = await getLocal("reportLog", { day, problems: [] });
  const problems = saved.day === day ? saved.problems : [];
  if (problems.includes(problem) || problems.length >= MAX_PER_DAY) return false;
  await setLocal("reportLog", { day, problems: [...problems, problem] });
  await send(event);
  return true;
}

// One at a time, so two errors at once cannot pass the daily limit.
let queue = Promise.resolve(false);

export function report(place, error, tags = {}) {
  queue = queue.then(() => reportOnce({ place, error, tags })).catch((e) => {
    console.warn("Hornwall: could not send the error report", e);
    return false;
  });
  return queue;
}

export function logError(place, error) {
  console.error(`Hornwall: ${place}`, error);
  report(place, error);
}

export function reportYoutube(code) {
  if (!YOUTUBE_REPORTS.has(code)) return Promise.resolve(false);
  const [level, reason] = code.split(":");
  return report("YouTube", `YouTube at the ${level} level: ${reason}`, { youtube_level: level, youtube_reason: reason });
}
