// A playlist import is the server's job and the page's watch. These are about
// the watch: that it belongs to the page rather than to the dialog that began
// it, and what the card for an import behind the page has to say.
import test from "node:test";
import assert from "node:assert/strict";

import {
  watchImport, importJobs, importJob, subscribeImports, setImportBackground, dismissImport,
  importSettled, importSummary, importProgressText, resetImports, importReviewLeft, markReviewed,
} from "../imports.js";

/** A server whose job answers the next of `answers` each time it is asked. */
function fakeClient(answers) {
  const asked = [];
  return {
    asked,
    importStatus(jobId) {
      asked.push(jobId);
      const next = answers.length > 1 ? answers.shift() : answers[0];
      return next instanceof Error ? Promise.reject(next) : Promise.resolve(next);
    },
  };
}

const noWait = () => Promise.resolve();

test("an import is followed to its end whether or not anything is watching", async () => {
  resetImports();
  const client = fakeClient([
    { state: "running", done: 0, total: 0 },
    { state: "running", done: 3, total: 40 },
    { state: "running", done: 21, total: 40 },
    { state: "done", done: 40, total: 40, playable: 37, playlist: { id: "p1", name: "Road trip" } },
  ]);
  const seen = [];
  subscribeImports((job) => seen.push(`${job.state}:${job.done}/${job.total}`));
  const job = watchImport(client, "job-1", { title: "", wait: noWait });
  assert.equal(importProgressText(job), "Reading the playlist…");
  const settled = await importSettled("job-1");
  assert.equal(settled.state, "done");
  assert.equal(settled.playlistId, "p1");
  assert.equal(settled.title, "Road trip", "the name the server found is the job's name");
  assert.equal(importProgressText(settled), "Imported 40 track(s), 37 ready to play");
  assert.ok(seen.includes("running:21/40"), `the count is published as it moves: ${seen.join(" ")}`);
  // The same job asked for twice is one watch, not two.
  assert.equal(watchImport(client, "job-1"), job);
  dismissImport("job-1");
  assert.equal(importJob("job-1"), null);
});

test("the card speaks for the imports put behind the page, and only those", async () => {
  resetImports();
  const never = () => new Promise(() => {});
  const client = fakeClient([{ state: "running", done: 0, total: 0 }]);
  const first = watchImport(client, "a", { title: "Mix", wait: never });
  assert.equal(importSummary(), null, "an import a dialog is showing has no card");

  first.done = 12;
  first.total = 80;
  setImportBackground("a", true);
  let summary = importSummary();
  assert.equal(summary.title, "Importing “Mix”");
  assert.equal(summary.progress, "12 / 80");
  assert.equal(summary.fraction, 0.15);

  // A second one behind the page: the card counts both.
  const second = watchImport(client, "b", { title: "", background: true, wait: never });
  summary = importSummary();
  assert.equal(summary.title, "Importing 2 playlists");
  assert.equal(summary.progress, "12 / 80", "a list not read yet adds nothing to the count");
  second.done = 8;
  second.total = 20;
  assert.equal(importSummary().progress, "20 / 100");

  // Brought back in front, it is the dialog's again.
  setImportBackground("a", false);
  assert.equal(importSummary().title, "Importing a playlist");
  // A running job is the server's: it cannot be dismissed out from under it.
  dismissImport("b");
  assert.ok(importJob("b"), "a running import is not forgotten");
  assert.equal(importJobs().length, 2);
});

test("a server having a bad moment is asked again; one that has no such job is believed", async () => {
  resetImports();
  const blip = Object.assign(new Error("bad gateway"), { status: 502 });
  const patient = fakeClient([blip, blip, { state: "done", done: 2, total: 2, playable: 2, playlist: { id: "p" } }]);
  watchImport(patient, "blip", { wait: noWait });
  assert.equal((await importSettled("blip")).state, "done", "two failed asks do not fail the import");

  const gone = fakeClient([Object.assign(new Error("no such job"), { status: 404 })]);
  watchImport(gone, "gone", { wait: noWait });
  const failed = await importSettled("gone");
  assert.equal(failed.state, "failed");
  assert.equal(importProgressText(failed), "no such job");

  const refused = fakeClient([{ state: "failed", error: "that playlist is private" }]);
  watchImport(refused, "private", { wait: noWait });
  assert.equal((await importSettled("private")).error, "that playlist is private");
});

test("songs an import could not settle stay on the card until somebody goes through them", async (t) => {
  resetImports();
  t.after(resetImports);
  let answer = { state: "running", done: 3, total: 10, review: [{ trackId: "a", title: "A", problem: "missing" }] };
  const client = { importStatus: () => Promise.resolve(answer) };
  const ticks = [];
  const wait = () => new Promise((resolve) => ticks.push(resolve));
  const job = watchImport(client, "job-r", { title: "Christmas", background: true, wait });
  const step = async () => {
    while (!ticks.length) await new Promise((resolve) => setTimeout(resolve, 1));
    ticks.shift()();
    await new Promise((resolve) => setTimeout(resolve, 5));
  };
  await step();
  assert.equal(importSummary().needs, 1, "a song that needs somebody is counted while it runs");
  answer = { state: "done", done: 10, total: 10, playable: 8,
    review: [{ trackId: "a", title: "A", problem: "missing" }, { trackId: "b", title: "B", problem: "unsure" }] };
  await step();
  assert.equal(job.state, "done");
  const summary = importSummary();
  assert.ok(summary, "the card stays for the songs that need somebody");
  assert.equal(summary.count, 0);
  assert.equal(summary.needs, 2);
  assert.match(summary.progress, /2 songs need you/);
  assert.match(importProgressText(job), /2 songs need you/);
  markReviewed(job.id, "a");
  assert.deepEqual(importReviewLeft(job).map((entry) => entry.trackId), ["b"]);
  markReviewed(job.id, "b");
  assert.equal(importSummary(), null, "with every song settled the card has nothing to say");
});
