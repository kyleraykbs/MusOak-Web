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


test("a radio is as long as asked, split by the shares, kept in balance when one comes up short", () => {
  // 100%, 75% and 30% of a 50-song radio.
  const counts = radioCounts([1, 0.75, 0.3], [100, 100, 100], 50);
  assert.equal(counts.reduce((a, b) => a + b, 0), 50, "the radio's own length, not 205");
  assert.ok(counts[0] > counts[1] && counts[1] > counts[2], `shares kept: ${counts}`);
  // A source that gave little: the others come down with it, then the radio
  // is filled back up to its length from them.
  const short = radioCounts([0.8, 0.4], [3, 100], 30);
  assert.equal(short[0], 3);
  assert.equal(short[0] + short[1], 30);
  // Not enough songs between them: as many as there are.
  assert.deepEqual(radioCounts([1, 1], [5, 5], 50), [5, 5]);
  // A source at 0% brings none.
  assert.deepEqual(radioCounts([1, 0], [50, 50], 20), [20, 0]);
});

test("each source is spread evenly along the radio, not in clumps", () => {
  const track = (id) => ({ id, title: id });
  const a = { station: { tracks: Array.from({ length: 30 }, (_, i) => track(`a${i}`)) }, share: 1 };
  const b = { station: { tracks: Array.from({ length: 30 }, (_, i) => track(`b${i}`)) }, share: 1 };
  const c = { station: { tracks: Array.from({ length: 30 }, (_, i) => track(`c${i}`)) }, share: 0.5 };
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const mixed = mixStations([a, b, c], Math.random, 25).map((t) => t.id[0]);
    assert.equal(mixed.length, 25);
    // In every stretch of ten, each source turns up.
    for (let at = 0; at + 10 <= mixed.length; at += 1) {
      const stretch = new Set(mixed.slice(at, at + 10));
      assert.equal(stretch.size, 3, `a clump: ${mixed.join("")}`);
    }
  }
});

test("sliders start where the sources are good", () => {
  const saved = state.radioShare;
  try {
    state.radioShare = {};
    assert.equal(radioShare("deezer"), 100);
    assert.equal(radioShare("listenbrainz"), 75);
    assert.equal(radioShare("ytmusic"), 20);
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

test("each source's closest songs come first in the radio", () => {
  const track = (id) => ({ id, title: id });
  const a = { station: { tracks: ["a1", "a2", "a3", "a4", "a5", "a6"].map(track) }, share: 1 };
  const b = { station: { tracks: ["b1", "b2", "b3", "b4", "b5", "b6"].map(track) }, share: 1 };
  const mixed = mixStations([a, b], Math.random, 12).map((t) => t.id);
  for (const source of ["a", "b"]) {
    const order = mixed.filter((id) => id[0] === source);
    assert.deepEqual(order, [...order].sort(), `${source}'s songs out of its own order: ${mixed}`);
  }
});
