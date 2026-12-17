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
 * source or none - is answered without asking.
 */
export function askRadioSources(names = [], seedTitle = "") {
  if (names.length <= 1) return Promise.resolve(names);
  return new Promise((resolve) => {
    let answer = null;
    const ticked = new Set(chosenRadioSources(names));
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
      title: seedTitle ? `Radio from “${seedTitle}”` : "Build a radio",
      body: h(
        "div",
        { class: "radio-sources" },
        h("p", { class: "dialog-intro", text: "Mix suggestions from:" }),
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
