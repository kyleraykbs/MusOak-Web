import test from "node:test";
import assert from "node:assert/strict";

import { state } from "../state.js";
import { artistNotice, chosenRadioSources, excludedNotice, fewerOfTheSeedArtist, mixStations, radioCounts, radioProviders, radioShare, rememberRadioSources, radioSourceLabel } from "../radio-sources.js";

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

test("the notices name the sources left out and the artist fallback", () => {
  assert.equal(excludedNotice([]), null);
  assert.equal(
    excludedNotice([{ provider: "listenbrainz", error: "ListenBrainz has no listening data around DWLLRS yet" }]),
    "ListenBrainz couldn\u2019t find songs for this radio, so it\u2019s built from the rest."
  );
  // Several sources, one notice, in plain words.
  assert.equal(
    excludedNotice([{ provider: "deezer", error: "x" }, { provider: "listenbrainz", error: "y" }, { provider: "ytmusic" }]),
    "Deezer, ListenBrainz and YouTube Music couldn\u2019t find songs for this radio, so it\u2019s built from the rest."
  );
  assert.equal(artistNotice([{ kind: "artist", message: "Picked from the artist." }]), "Picked from the artist.");
  assert.equal(artistNotice([{ kind: "other", message: "x" }]), null);
});


test("each source brings its share, kept in balance when one comes up short", () => {
  // Kyle's examples: 80% and 40% of 100 each are 80 and 40.
  assert.deepEqual(radioCounts([0.8, 0.4], [100, 100], 100, 50), [80, 40]);
  // The 80% source gave only 30: the 40% one comes down to keep 2:1.
  assert.deepEqual(radioCounts([0.8, 0.4], [30, 100], 100, 15), [30, 15]);
  // ...unless that falls under the radio's length: then the longer source
  // fills it up to it.
  assert.deepEqual(radioCounts([0.8, 0.4], [30, 100], 100, 50), [30, 20]);
  // A balance that would leave a radio under the chosen length is filled
  // back up, in proportion.
  const small = radioCounts([1, 1], [2, 100], 50, 15);
  assert.equal(small[0], 2);
  assert.equal(small[0] + small[1], 15);
  // A source at 0% brings none.
  assert.deepEqual(radioCounts([1, 0], [50, 50], 50, 15), [50, 0]);
});

test("the mix deals sources out without runs while another has songs left", () => {
  const track = (id) => ({ id, title: id });
  const a = { station: { tracks: ["a1", "a2", "a3", "a4", "shared"].map(track) }, share: 1 };
  const b = { station: { tracks: ["b1", "shared", "b2"].map(track) }, share: 1 };
  const mixed = mixStations([a, b], Math.random, 5).map((t) => t.id);
  assert.equal(new Set(mixed).size, mixed.length, "a song both found counts once");
  assert.equal(mixed.length, 7, "eight songs, one of them found by both");
  // a brings 5 and b 2 (its "shared" is a's): a, b, a, b, a, a, a at best,
  // so two repeats are unavoidable and any more would be a run it chose.
  const counts = { a: mixed.filter((id) => id[0] === "a" || id === "shared").length };
  counts.b = mixed.length - counts.a;
  const unavoidable = Math.max(0, Math.abs(counts.a - counts.b) - 1);
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const again = mixStations([a, b], Math.random, 5).map((t) => t.id);
    let runs = 0;
    for (let i = 1; i < again.length; i += 1) {
      const from = (id) => (id[0] === "b" ? "b" : "a");
      if (from(again[i]) === from(again[i - 1])) runs += 1;
    }
    assert.ok(runs <= unavoidable, `more songs in a row from one source than needed: ${again}`);
  }
});

test("sliders start where the sources are good", () => {
  const saved = state.radioShare;
  try {
    state.radioShare = {};
    assert.equal(radioShare("deezer"), 100);
    assert.equal(radioShare("listenbrainz"), 75);
    assert.equal(radioShare("ytmusic"), 30);
    state.radioShare = { ytmusic: 50 };
    assert.equal(radioShare("ytmusic"), 50, "the account's own choice wins");
  } finally {
    state.radioShare = saved;
  }
});

test("a few of the seed's artist are fine, a catalogue is not, and they are spread out", () => {
  const song = (id, artist) => ({ id, title: id, artists: [artist] });
  const list = [
    ...["d1", "d2", "d3", "d4", "d5", "d6", "d7", "d8"].map((id) => song(id, "DWLLRS")),
    ...["o1", "o2", "o3", "o4", "o5", "o6", "o7", "o8", "o9", "o10", "o11", "o12"].map((id) => song(id, "Other")),
  ];
  const kept = fewerOfTheSeedArtist(list, "dwllrs");
  assert.equal(kept.filter((t) => t.artists[0] === "DWLLRS").length, 7, "about a third of twenty");
  assert.deepEqual(fewerOfTheSeedArtist(list, ""), list, "no seed artist, nothing changes");

  const mix = mixStations([{ station: { tracks: list }, share: 1 }], () => 0.5, 20, { seedArtist: "DWLLRS" });
  const places = mix.map((t, i) => (t.artists[0] === "DWLLRS" ? i : -1)).filter((i) => i >= 0);
  for (let i = 1; i < places.length; i += 1) {
    assert.ok(places[i] - places[i - 1] >= 2, `two of the seed's artist back to back: ${places}`);
  }
});
