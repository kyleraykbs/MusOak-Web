// Playlist imports the server is running for this page.
//
// An import is the server's job: it reads a platform's playlist and looks each
// song up, which for a long list is minutes. The page only watches. That watch
// used to live inside the dialog that started it, so the dialog was the only
// place the count could be seen and closing it left nothing but a toast at the
// end. Here the watch belongs to the page: a job is followed whether or not any
// dialog is open, a job somebody has put in the background is what the little
// card above the queue button shows, and the dialog is one of several things
// that can be looking.

/** How often a running job is asked how far it has got. */
export const IMPORT_POLL_MS = 900;

/** How many polls in a row may fail before the watch gives the job up: a
 *  server restarting or a phone changing networks is a few seconds, and an
 *  import that is still running there should not be reported as failed here. */
const POLL_FAILURES = 8;

const jobs = new Map();
const listeners = new Set();
let serial = 0;

function publish(job) {
  for (const handler of [...listeners]) {
    try {
      handler(job, importJobs());
    } catch (error) {
      console.error("import listener failed", error);
    }
  }
}

/** Every job this page knows about, oldest first. */
export function importJobs() {
  return [...jobs.values()].sort((a, b) => a.order - b.order);
}

export function importJob(id) {
  return jobs.get(String(id || "")) || null;
}

/** Hear about every change to a job: `handler(job, allJobs)`. Returns the
 *  function that stops it. */
export function subscribeImports(handler) {
  listeners.add(handler);
  return () => listeners.delete(handler);
}

/** Put a job behind the page (the card shows it) or bring it back in front
 *  (a dialog is showing it). */
export function setImportBackground(id, background) {
  const job = importJob(id);
  if (!job || job.background === Boolean(background)) return;
  job.background = Boolean(background);
  publish(job);
}

/**
 * The songs a job still wants somebody to look at: the ones nothing was found
 * for, and the ones found only loosely, minus those already settled here.
 */
export function importReviewLeft(job) {
  if (!job) return [];
  return (job.review || []).filter((entry) => !job.reviewed.has(String(entry.trackId || "")));
}

/** One of a job's songs has been settled - a source picked, a match confirmed. */
export function markReviewed(id, trackId) {
  const job = importJob(id);
  const key = String(trackId || "");
  if (!job || !key || job.reviewed.has(key)) return;
  job.reviewed.add(key);
  publish(job);
}

/** Forget a job that has finished; a running one is the server's and stays. */
export function dismissImport(id) {
  const job = importJob(id);
  if (!job || job.state === "running") return;
  jobs.delete(job.id);
  publish(job);
}

/** Resolves with the job once it is no longer running. */
export function importSettled(id) {
  const job = importJob(id);
  if (!job) return Promise.resolve(null);
  if (job.state !== "running") return Promise.resolve(job);
  return new Promise((resolve) => {
    const stop = subscribeImports((changed) => {
      if (changed.id !== job.id || changed.state === "running") return;
      stop();
      resolve(changed);
    });
  });
}

/**
 * Follow an import the server has started.
 *
 * `title` is what to call it while its own name is not known yet (a pasted
 * link has none until the server has read it). The job is returned at once and
 * updated in place; `subscribeImports` hears each change.
 */
export function watchImport(client, jobId, { title = "", background = false, pollMs = IMPORT_POLL_MS, wait = sleep } = {}) {
  const id = String(jobId || "");
  if (!id) throw new Error("the import did not start");
  const known = jobs.get(id);
  if (known) return known;
  serial += 1;
  const job = {
    id,
    order: serial,
    title: String(title || ""),
    state: "running",
    done: 0,
    total: 0,
    playable: 0,
    playlistId: "",
    error: "",
    background: Boolean(background),
    // The songs the server could not settle, as it finds them, and which of
    // them have been settled here since.
    review: [],
    reviewed: new Set(),
  };
  jobs.set(id, job);
  publish(job);
  void follow(client, job, pollMs, wait);
  return job;
}

async function follow(client, job, pollMs, wait) {
  let failures = 0;
  while (jobs.get(job.id) === job && job.state === "running") {
    await wait(pollMs);
    let answer;
    try {
      answer = await client.importStatus(job.id);
      failures = 0;
    } catch (error) {
      failures += 1;
      // The server saying it has no such job is an answer; anything else is a
      // bad moment, and gets a few more asks.
      const gone = Number(error?.status) === 404;
      if (!gone && failures < POLL_FAILURES) continue;
      job.state = "failed";
      job.error = String(error?.message || error || "the import could not be followed");
      publish(job);
      return;
    }
    job.done = Number(answer.done) || 0;
    job.total = Number(answer.total) || 0;
    job.playable = Number(answer.playable) || 0;
    if (Array.isArray(answer.review)) job.review = answer.review;
    const playlist = answer.playlist || {};
    if (playlist.name && !job.title) job.title = String(playlist.name);
    if (answer.state === "running") {
      publish(job);
      continue;
    }
    if (answer.state === "done") {
      job.state = "done";
      job.playlistId = String(playlist.id || "");
      if (playlist.name) job.title = String(playlist.name);
    } else {
      job.state = "failed";
      job.error = String(answer.error || "the import failed");
    }
    publish(job);
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** What one job is doing, in the words the dialog and the card both use. */
export function importProgressText(job) {
  if (!job) return "";
  if (job.state === "failed") return job.error || "the import failed";
  if (job.state === "done") {
    const left = importReviewLeft(job).length;
    const base = `Imported ${job.done} track(s), ${job.playable} ready to play`;
    return left ? `${base}. ${left} ${left === 1 ? "song needs" : "songs need"} you.` : base;
  }
  return job.total ? `Finding each song: ${job.done} of ${job.total}…` : "Reading the playlist…";
}

/**
 * What the background card says: the imports running behind the page, and how
 * far through their songs they are together.
 *
 * Null when there is nothing in the background to show.
 */
export function importSummary(all = importJobs()) {
  const running = all.filter((job) => job.state === "running" && job.background);
  // Songs piled up for somebody to look at, from imports that have finished
  // (or are still going behind the page).
  const waiting = all.filter((job) => job.state !== "failed" && importReviewLeft(job).length);
  const needs = waiting.reduce((sum, job) => sum + importReviewLeft(job).length, 0);
  if (!running.length) {
    if (!needs) return null;
    const one = waiting.length === 1 ? waiting[0] : null;
    return {
      count: 0,
      done: 0,
      total: 0,
      needs,
      title: one && one.title ? `\u201c${one.title}\u201d` : "Imported playlists",
      progress: `${needs} ${needs === 1 ? "song needs" : "songs need"} you`,
      fraction: 1,
    };
  }
  const done = running.reduce((sum, job) => sum + job.done, 0);
  const total = running.reduce((sum, job) => sum + job.total, 0);
  const one = running.length === 1 ? running[0] : null;
  return {
    count: running.length,
    done,
    total,
    title: one ? `Importing ${one.title ? `“${one.title}”` : "a playlist"}` : `Importing ${running.length} playlists`,
    // Before the server has read the list there is no total, and "0 / 0" says
    // less than saying so.
    progress: total ? `${done} / ${total}` : "reading…",
    fraction: total ? Math.min(1, done / total) : 0,
    needs,
  };
}

/** For tests: forget everything. */
export function resetImports() {
  jobs.clear();
  listeners.clear();
  serial = 0;
}
