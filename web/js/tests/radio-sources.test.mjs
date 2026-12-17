import test from "node:test";
import assert from "node:assert/strict";

import { state } from "../state.js";
import { chosenRadioSources, radioProviders, rememberRadioSources, radioSourceLabel } from "../radio-sources.js";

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
