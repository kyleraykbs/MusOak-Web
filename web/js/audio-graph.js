// The page's Web Audio graph: each song's element through its own gain, all of
// them through one limiter, out to the speakers.
//
// It exists for two things an element's own volume cannot do. A quiet song can
// only be turned *up* past an element's volume of 1 by a gain node, so levelling
// every song to one loudness needs one. And two songs crossfading are two gains
// moving against each other on the audio clock, which stays smooth when the
// page is hidden and its timers are throttled to once a second.
//
// Routing an element is a one-way door - a MediaElementSource cannot be undone,
// and from then on the element is heard only through the graph - so an element
// is routed only when that cannot go wrong:
//
//   * its source is this page's own: a blob copy or a same-origin URL. A
//     cross-origin file without CORS headers (musoakd sends none) plays as
//     silence through a graph.
//   * the context is running. A context can only be started by a tap or a
//     click; an element routed into one that is suspended is a song that plays
//     and is not heard. Without one, the element plays as it always did.
//
// Anything that is not routed keeps the element's own volume, which is how the
// page played before this module: levelled down only, faded by stepping the
// volume.

/** The loudest a quiet song is lifted, as a gain: twelve decibels. Past that it
 *  is a file measured wrong, or a song meant to be quiet. */
export const MAX_LIFT = 4;

let context = null;
let limiter = null;
let unavailable = false;
const gains = new WeakMap();

function contextClass() {
  if (typeof globalThis === "undefined") return null;
  return globalThis.AudioContext || globalThis.webkitAudioContext || null;
}

/** The page's context, made on first use; null where there is no Web Audio. */
export function audioContext() {
  if (context || unavailable) return context;
  const Context = contextClass();
  if (!Context) {
    unavailable = true;
    return null;
  }
  try {
    context = new Context({ latencyHint: "playback" });
    // A limiter, not a compressor: it only touches what would clip, which is
    // what a lifted song's peaks are. A fast attack catches the transient; the
    // threshold sits just under full scale so ordinary material passes through.
    limiter = context.createDynamicsCompressor();
    limiter.threshold.value = -1;
    limiter.knee.value = 0;
    limiter.ratio.value = 20;
    limiter.attack.value = 0.003;
    limiter.release.value = 0.25;
    limiter.connect(context.destination);
    // A phone call or another app can suspend the context under a song that is
    // still playing; it is asked to run again as soon as that happens.
    context.addEventListener?.("statechange", () => {
      if (context.state === "suspended" || context.state === "interrupted") {
        context.resume?.().catch?.(() => {});
      }
    });
  } catch {
    context = null;
    limiter = null;
    unavailable = true;
  }
  return context;
}

/** Start the context from a tap or a click: the only moment a browser lets it.
 *  Safe to call on every press. */
export function unlockAudio() {
  const ctx = audioContext();
  if (!ctx || ctx.state === "running") return;
  try {
    ctx.resume?.()?.catch?.(() => {});
  } catch {
    /* not a gesture the browser counts: the next one tries again */
  }
}

/** Whether a source is this page's own, and so safe to put through the graph. */
export function ownSource(source) {
  const url = String(source || "");
  if (!url) return false;
  if (url.startsWith("blob:") || url.startsWith("data:")) return true;
  try {
    const origin = typeof location !== "undefined" ? location.origin : "";
    return Boolean(origin) && new URL(url, location.href).origin === origin;
  } catch {
    return false;
  }
}

/** The gain an element is heard through, or null when it is not routed. */
export function gainOf(element) {
  return (element && gains.get(element)) || null;
}

/** Put an element through the graph, if that is safe now (see the top of this
 *  file). Answers its gain node, or null when it was left alone. */
export function route(element, source) {
  if (!element) return null;
  const known = gains.get(element);
  if (known) return known;
  if (!ownSource(source)) return null;
  const ctx = audioContext();
  if (!ctx || ctx.state !== "running") return null;
  try {
    const input = ctx.createMediaElementSource(element);
    const gain = ctx.createGain();
    input.connect(gain);
    gain.connect(limiter);
    gains.set(element, gain);
    return gain;
  } catch {
    return null;
  }
}

/** Set a gain now, smoothly: a step in a gain is a click. */
export function setGain(gain, value) {
  if (!gain || !context) return;
  const now = context.currentTime;
  try {
    gain.gain.cancelScheduledValues(now);
    gain.gain.setTargetAtTime(Math.max(0, value), now, 0.015);
  } catch {
    gain.gain.value = Math.max(0, value);
  }
}

/** Move a gain from `from` to `to` over `ms`, starting `delayMs` from now, on
 *  the audio clock; until then it holds `from`. An equal-power curve, so two
 *  songs crossing keep the room at one loudness rather than dipping in the
 *  middle. */
export function rampGain(gain, from, to, ms, delayMs = 0) {
  if (!gain || !context) return;
  const now = context.currentTime;
  const start = now + Math.max(0, Number(delayMs) || 0) / 1000;
  const seconds = Math.max(0.01, Number(ms) / 1000 || 0.01);
  const steps = 32;
  const curve = new Float32Array(steps + 1);
  for (let i = 0; i <= steps; i += 1) curve[i] = Math.max(0, fadeCurve(from, to, i / steps));
  try {
    gain.gain.cancelScheduledValues(now);
    gain.gain.setValueAtTime(Math.max(0, from), now);
    gain.gain.setValueCurveAtTime(curve, start, seconds);
  } catch {
    gain.gain.value = Math.max(0, to);
  }
}

/** Where an equal-power fade from `from` to `to` is at `t` (0-1). */
export function fadeCurve(from, to, t) {
  const x = Math.min(1, Math.max(0, Number(t) || 0));
  if (to >= from) return from + (to - from) * Math.sin((x * Math.PI) / 2);
  return to + (from - to) * Math.cos((x * Math.PI) / 2);
}

/** Forget the page's context: for tests. */
export function resetAudioGraph() {
  context = null;
  limiter = null;
  unavailable = false;
}
