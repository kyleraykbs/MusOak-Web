import test from "node:test";
import assert from "node:assert/strict";

import { state } from "../state.js";
import { artistNotice, chosenRadioSources, excludedNotice, mixStations, radioProviders, rememberRadioSources, radioSourceLabel } from "../radio-sources.js";

test("only the providers that build stations are offered", () => {
  const answer = {
    providers: [
      { name: "ytmusic", capabilities: { search: true, radio: true } },
      { name: "youtube", capabilities: { search: true, radio: false } },
      { name: "deezer", capabilities: { search: false, radio: true } },
      { name: "listenbrainz", capabilities: { radio: true } },
    ],
  };
  assert.deepEqual(radioProviders(answer), ["ytmusic", "deezer", "listenbrainz"]);
  assert.deepEqual(radioProviders(answer.providers), ["ytmusic", "deezer", "listenbrainz"], "the bare list too");
  assert.equal(radioSourceLabel("listenbrainz"), "ListenBrainz");
});

test("every source is ticked until this device unticks one, and a new one starts ticked", () => {
  const saved = state.radioOff;
  try {
    state.radioOff = [];
    const names = ["ytmusic", "deezer", "listenbrainz"];
    assert.deepEqual(chosenRadioSources(names), names, "all of them the first time");

    rememberRadioSources(names, ["ytmusic", "listenbrainz"]);
    assert.deepEqual(state.radioOff, ["deezer"]);
    assert.deepEqual(chosenRadioSources(names), ["ytmusic", "listenbrainz"], "the last choice after that");

    // A source the server adds later is on; one it has dropped keeps its mark.
    assert.deepEqual(chosenRadioSources([...names, "spotify"]), ["ytmusic", "listenbrainz", "spotify"]);
    rememberRadioSources(["ytmusic", "listenbrainz"], ["ytmusic", "listenbrainz"]);
    assert.deepEqual(state.radioOff, ["deezer"], "deezer was not offered, so its choice stands");
  } finally {
    state.radioOff = saved;
  }
});

test("stations from several sources are mixed: an even share, no repeats, shuffled", () => {
  const track = (id) => ({ id, title: id });
  const yt = { tracks: ["y1", "y2", "y3", "shared"].map(track) };
  const lb = { tracks: ["l1", "shared", "l2"].map(track) };
  const noShuffle = () => 0.9999; // j = i: every swap is with itself
  const ids = (list) => list.map((t) => t.id);
  assert.deepEqual(ids(mixStations([yt, lb], 4, noShuffle)), ["y1", "l1", "y2", "shared"], "turns, best first");
  assert.deepEqual(ids(mixStations([yt, lb], 25, noShuffle)), ["y1", "l1", "y2", "shared", "y3", "l2"], "a song both found counts once");
  const shuffled = ids(mixStations([yt, lb], 25, () => 0));
  assert.notDeepEqual(shuffled, ["y1", "l1", "y2", "shared", "y3", "l2"]);
  assert.deepEqual([...shuffled].sort(), ["l1", "l2", "shared", "y1", "y2", "y3"]);
});

test("the notices name the sources left out and the artist fallback", () => {
  assert.equal(excludedNotice([]), null);
  assert.equal(
    excludedNotice([{ provider: "listenbrainz", error: "ListenBrainz has no listening data around DWLLRS yet" }]),
    "Couldn't include ListenBrainz (ListenBrainz has no listening data around DWLLRS yet) in this radio."
  );
  assert.equal(artistNotice([{ kind: "artist", message: "Picked from the artist." }]), "Picked from the artist.");
  assert.equal(artistNotice([{ kind: "other", message: "x" }]), null);
});

test("a station from the artist takes every other turn", () => {
  const track = (id) => ({ id, title: id });
  const song = { tracks: ["s1", "s2", "s3", "s4"].map(track) };
  const artist = { tracks: ["a1", "a2", "a3", "a4"].map(track), artistBased: ["deezer"] };
  const keep = () => 0.9999;
  assert.deepEqual(mixStations([song, artist], 6, keep).map((t) => t.id), ["s1", "a1", "s2", "s3", "a2", "s4"]);
});
