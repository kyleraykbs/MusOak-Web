// Which sources a radio is built from.
//
// The server says which of its providers can build a station; building one
// asks which of those to use, with every one ticked the first time and this
// device's last choice after that. The songs they suggest are mixed together
// at random by the server, so ticking more is a broader station, not a longer
// run of one source's picks.

import { h, dialog } from "./dom.js";
import { state, saveLocal } from "./state.js";

/** What each source is called where a person picks it. */
const LABELS = {
  ytmusic: "YouTube Music",
  youtube: "YouTube",
  spotify: "Spotify",
  deezer: "Deezer",
  listenbrainz: "ListenBrainz",
};

/** A source's name as a person reads it. */
export function radioSourceLabel(name) {
  return LABELS[name] || String(name || "");
}

/** The providers that can build a station, out of what `client.providers()`
 *  answered (the list, or the wrapper it comes in). */
export function radioProviders(answer) {
  const list = Array.isArray(answer) ? answer : answer?.providers || [];
  return list.filter((provider) => provider?.name && provider?.capabilities?.radio).map((provider) => provider.name);
}

/** The sources ticked: every one, less those this device unticked. */
export function chosenRadioSources(names = [], off = state.radioOff) {
  const left = new Set(Array.isArray(off) ? off : []);
  return names.filter((name) => !left.has(name));
}

/** What the failure dialog opens with: which sources could not build the
 *  radio, why, and what is left to try. */
function failedIntro(failed, reason, names) {
  const who = failed.map(radioSourceLabel).join(" and ");
  const others = names.filter((name) => !failed.includes(name));
  const why = reason ? ` (${reason})` : "";
  return others.length
    ? `${who} couldn't build a radio from this song${why}. Pick another source to try.`
    : `${who} couldn't build a radio from this song${why}, and there is no other source to try.`;
}

/** The notice for a station some sources could not take part in, or null. */
export function excludedNotice(problems = []) {
  const lines = (problems || []).filter((p) => p?.provider)
    .map((p) => `${radioSourceLabel(p.provider)}${p.error ? ` (${p.error})` : ""}`);
  return lines.length ? `Couldn't include ${lines.join(" or ")} in this radio.` : null;
}

/** The notice for a station a source built from the artist rather than the
 *  song, or null. */
export function artistNotice(notes = []) {
  const said = (notes || []).filter((note) => note?.kind === "artist" && note.message).map((note) => note.message);
  return said.length ? said.join(" ") : null;
}

/**
 * One station out of each source's own: they take turns, a song two sources
 * both found counts once, and the whole is shuffled - "mixed together
 * randomly". A station built from the seed's artist rather than the song (its
 * answer names its source in `artistBased`) takes every other turn, so it is
 * a smaller part of the mix. `stations` is each source's answer.
 */
export function mixStations(stations = [], length = 25, random = Math.random) {
  const lists = stations
    .map((station) => ({
      tracks: [...(station?.tracks || [])],
      every: (station?.artistBased || []).length ? 2 : 1,
      next: 0,
    }))
    .filter((list) => list.tracks.length);
  const seen = new Set();
  const mixed = [];
  for (let round = 0; mixed.length < length; round += 1) {
    let progressed = false;
    for (const list of lists) {
      if (list.next >= list.tracks.length || mixed.length >= length) continue;
      progressed = true;
      if (round % list.every !== 0) continue;
      const track = list.tracks[list.next];
      list.next += 1;
      const id = String(track?.id || "");
      if (!id || seen.has(id)) continue;
      seen.add(id);
      mixed.push(track);
    }
    if (!progressed) break;
  }
  for (let i = mixed.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [mixed[i], mixed[j]] = [mixed[j], mixed[i]];
  }
  return mixed;
}

/** Remember the choice: which of `names` were left unticked. A source that is
 *  not offered now keeps whatever it was, for when it is back. */
export function rememberRadioSources(names = [], chosen = []) {
  const kept = (state.radioOff || []).filter((name) => !names.includes(name));
  state.radioOff = [...kept, ...names.filter((name) => !chosen.includes(name))];
  saveLocal();
}

/**
 * Ask which sources to build a radio from. Resolves to the names ticked, or
 * null when the person thought better of it. Nothing to choose between - one
 * source or none - is answered without asking, unless the last try failed:
 * then the dialog says so (`failed` names the sources that could not build
 * one, left unticked, and `reason` is why) and asks for another.
 */
export function askRadioSources(names = [], seedTitle = "", { failed = [], reason = "" } = {}) {
  if (names.length <= 1 && !failed.length) return Promise.resolve(names);
  return new Promise((resolve) => {
    let answer = null;
    const ticked = new Set(chosenRadioSources(names).filter((name) => !failed.includes(name)));
    const boxes = names.map((name) => h(
      "label",
      { class: "row radio-source" },
      h("input", {
        type: "checkbox",
        value: name,
        checked: ticked.has(name),
        dataset: { e2e: `radio-source-${name}` },
        onchange: (event) => {
          if (event.currentTarget.checked) ticked.add(name);
          else ticked.delete(name);
        },
      }),
      h("span", { text: radioSourceLabel(name) })
    ));
    dialog({
      title: failed.length
        ? "Couldn't build that radio"
        : seedTitle ? `Radio from “${seedTitle}”` : "Build a radio",
      body: h(
        "div",
        { class: "radio-sources" },
        failed.length
          ? h("p", { class: "dialog-intro radio-failed", text: failedIntro(failed, reason, names) })
          : null,
        h("p", { class: "dialog-intro", text: failed.length ? "Try building it from:" : "Mix suggestions from:" }),
        ...boxes
      ),
      actions: [
        { label: "Cancel" },
        {
          id: "radio-build",
          label: "Build radio",
          class: "suggested",
          onClick: () => {
            const chosen = names.filter((name) => ticked.has(name));
            rememberRadioSources(names, chosen);
            answer = chosen;
          },
        },
      ],
      onClose: () => resolve(answer),
    });
  });
}
