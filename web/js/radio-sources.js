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

/** Each source's own colour, for its name, its slider and its part of the
 *  ratio bar. */
const COLOURS = {
  deezer: "var(--purple)",
  listenbrainz: "var(--orange)",
  ytmusic: "var(--red)",
  youtube: "var(--red-dim)",
  spotify: "var(--green)",
};

/** A source's colour. */
export function radioSourceColour(name) {
  return COLOURS[name] || "var(--blue)";
}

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

/** Names in a sentence: "A", "A and B", "A, B and C". */
export function inWords(names = []) {
  const list = names.filter(Boolean);
  if (list.length <= 1) return list[0] || "";
  return `${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}`;
}

/** The one notice for a station some sources could not take part in, or
 *  null: which ones, plainly. Why is for whoever hovers (`excludedDetail`). */
export function excludedNotice(problems = []) {
  const names = [...new Set((problems || []).filter((p) => p?.provider).map((p) => radioSourceLabel(p.provider)))];
  if (!names.length) return null;
  return `${inWords(names)} couldn\u2019t find songs for this radio, so it\u2019s built from the rest.`;
}

/** Why each source could not take part, a line each. */
export function excludedDetail(problems = []) {
  return (problems || []).filter((p) => p?.provider && p.error)
    .map((p) => `${radioSourceLabel(p.provider)}: ${p.error}`).join("\n");
}

/** The notice for a station a source built from the artist rather than the
 *  song, or null. */
export function artistNotice(notes = []) {
  const said = (notes || []).filter((note) => note?.kind === "artist" && note.message).map((note) => note.message);
  return said.length ? said.join(" ") : null;
}

/** How many songs each source is asked for; a share is a percentage of it. */
export const RADIO_ASK = 100;
/** The fewest songs a mix is cut down to by keeping its shares in balance -
 *  under it, the sources with songs left fill the gap - when the account has
 *  not said; and the range it may choose from. */
export const DEFAULT_RADIO_MIN = 30;
export const MAX_RADIO_MIN = 200;

/** The fewest songs a radio should have, as this account last set it. */
export function radioMin() {
  const value = Math.round(Number(state.radioMin));
  return Number.isFinite(value) && value > 0 ? Math.min(MAX_RADIO_MIN, value) : DEFAULT_RADIO_MIN;
}

/** Remember the fewest songs a radio should have. */
export function setRadioMin(value) {
  state.radioMin = Math.min(MAX_RADIO_MIN, Math.max(1, Math.round(Number(value) || DEFAULT_RADIO_MIN)));
  saveLocal();
}

/** Where each source's slider starts: Deezer's picks are the best of the
 *  three, ListenBrainz's close behind, YouTube Music's well behind. */
const DEFAULT_SHARES = { deezer: 100, listenbrainz: 75, spotify: 75, ytmusic: 20 };

/** A source's share of a radio, 0-100, as this account last set it. */
export function radioShare(name) {
  const value = Number(state.radioShare?.[name]);
  if (Number.isFinite(value)) return Math.min(100, Math.max(0, Math.round(value)));
  return DEFAULT_SHARES[name] ?? 100;
}

/** The radio choices as the account keeps them on the server. */
function radioPrefs() {
  return { shares: { ...(state.radioShare || {}) }, off: [...(state.radioOff || [])], minSongs: radioMin() };
}

/** Read the account's radio choices into this page, so a device it signs in
 *  on starts from them. A guest, or a server that cannot say, keeps this
 *  device's own. */
export async function loadRadioPrefs(client) {
  try {
    const answer = await client?.prefs?.();
    const radio = answer?.radio;
    if (!radio || typeof radio !== "object") return;
    if (radio.shares && typeof radio.shares === "object") state.radioShare = { ...radio.shares };
    if (Array.isArray(radio.off)) state.radioOff = radio.off.filter((name) => typeof name === "string");
    if (Number.isFinite(Number(radio.minSongs)) && Number(radio.minSongs) > 0) state.radioMin = Number(radio.minSongs);
    saveLocal();
  } catch {
    /* this device's own choices stand */
  }
}

/** Keep the radio choices with the account. Best effort: this device has them
 *  either way. */
export function saveRadioPrefs(client) {
  Promise.resolve()
    .then(() => client?.setPref?.("radio", radioPrefs()))
    .catch(() => {});
}

/** Remember a source's share. */
export function setRadioShare(name, value) {
  state.radioShare = { ...(state.radioShare || {}), [name]: Math.min(100, Math.max(0, Math.round(Number(value) || 0))) };
  saveLocal();
}

/**
 * How many songs to take from each source for a radio `length` songs long:
 * `wanted` is each one's slider share (0-1), `got` how many it gave.
 *
 * The length is split by the shares - 100%, 75% and 30% of 50 songs are about
 * 24, 18 and 7. A source that came up short scales the others down by the
 * same factor, so the ratio holds and the long lists do not drown the short
 * one; and then the radio is filled back up to its length from the sources
 * with songs left, in proportion to their shares.
 */
export function radioCounts(wanted = [], got = [], length = radioMin()) {
  const shares = wanted.map((share) => Math.max(0, Number(share) || 0));
  const sum = shares.reduce((a, b) => a + b, 0);
  const have = got.map((n) => Math.max(0, Number(n) || 0));
  if (!sum) return shares.map(() => 0);
  const ideal = shares.map((share) => (share / sum) * length);
  let scale = 1;
  ideal.forEach((want, i) => {
    if (want > 0) scale = Math.min(scale, have[i] / want);
  });
  const counts = ideal.map((want, i) => Math.min(have[i], Math.floor(want * scale + 1e-9)));
  const available = have.reduce((total, n, i) => total + (shares[i] > 0 ? n : 0), 0);
  const target = Math.min(length, available);
  let total = counts.reduce((a, b) => a + b, 0);
  while (total < target) {
    // The next song from the source furthest under its share.
    let best = -1;
    let bestGap = -Infinity;
    shares.forEach((share, i) => {
      if (share <= 0 || counts[i] >= have[i]) return;
      const gap = share / (counts[i] + 1);
      if (gap > bestGap) {
        bestGap = gap;
        best = i;
      }
    });
    if (best < 0) break;
    counts[best] += 1;
    total += 1;
  }
  return counts;
}

/** The most of a source's picks that may be by the seed's own artist: a few
 *  are welcome, a catalogue is not. */
const SEED_ARTIST_SHARE = 0.35;

/** Whether a song credits this artist. */
function byArtist(track, artist) {
  const want = String(artist || "").trim().toLowerCase();
  if (!want) return false;
  const credits = Array.isArray(track?.artists) ? track.artists : [track?.artist];
  return credits.some((name) => String(name || "").trim().toLowerCase() === want);
}

/**
 * A source's list with the seed's own artist held to about a third of it (two
 * at least), the songs by other artists first in its order. A few of the
 * artist's songs are welcome; a source that answers with the whole catalogue
 * (ListenBrainz did, for DWLLRS) would otherwise be a playlist of one artist.
 * Where they land in the radio is `spreadSeedArtist`'s.
 */
export function fewerOfTheSeedArtist(list = [], seedArtist = "") {
  if (!seedArtist) return list;
  const theirs = list.filter((track) => byArtist(track, seedArtist));
  if (!theirs.length) return list;
  const others = list.filter((track) => !byArtist(track, seedArtist));
  const keep = Math.max(2, Math.floor((others.length + theirs.length) * SEED_ARTIST_SHARE));
  // Theirs spread through the others, a few at a time, rather than all last.
  const kept = theirs.slice(0, keep);
  const out = [];
  const every = Math.max(1, Math.floor(others.length / (kept.length + 1)));
  let k = 0;
  others.forEach((track, i) => {
    out.push(track);
    if ((i + 1) % every === 0 && k < kept.length) out.push(kept[k++]);
  });
  while (k < kept.length) out.push(kept[k++]);
  return out;
}

/**
 * The seed's artist's songs spread evenly through a radio, as far apart as
 * they can be, so there are always other artists between them - which is what
 * makes a few of them fine.
 */
export function spreadSeedArtist(mixed = [], seedArtist = "") {
  if (!seedArtist) return mixed;
  const theirs = mixed.filter((track) => byArtist(track, seedArtist));
  if (!theirs.length || theirs.length === mixed.length) return mixed;
  const others = mixed.filter((track) => !byArtist(track, seedArtist));
  const total = mixed.length;
  const at = new Set(theirs.map((_, k) => Math.min(total - 1, Math.floor(((k + 0.5) * total) / theirs.length))));
  const out = [];
  let t = 0;
  let o = 0;
  for (let i = 0; i < total; i += 1) {
    if (at.has(i) && t < theirs.length) out.push(theirs[t++]);
    else if (o < others.length) out.push(others[o++]);
    else out.push(theirs[t++]);
  }
  return out;
}

/**
 * One radio out of each source's own: each brings the count `radioCounts`
 * gives it, from the top of its list (its best guesses first), and a song two
 * sources both found counts once. Then each source's songs are spread evenly
 * along the whole radio - a source with a third of it has a song about every
 * third place - with a little jitter so it is not a pattern, each source's
 * closest songs first. Even, so no source comes in clumps; in order, so the
 * songs most like the seed are at the top.
 * `parts` are `{ station, share }`, share 0-1.
 */
export function mixStations(parts = [], random = Math.random, length = radioMin(), { seedArtist = "" } = {}) {
  const lists = parts.map((part) => fewerOfTheSeedArtist([...(part?.station?.tracks || [])], seedArtist));
  const counts = radioCounts(parts.map((part) => part?.share ?? 1), lists.map((list) => list.length), length);
  const seen = new Set();
  const placed = [];
  lists.forEach((list, i) => {
    const pile = [];
    for (const track of list) {
      if (pile.length >= counts[i]) break;
      const id = String(track?.id || "");
      if (!id || seen.has(id)) continue;
      seen.add(id);
      pile.push(track);
    }
    // Each source's songs keep its own order - its closest to the seed first
    // (Deezer's ranked by tags, ListenBrainz's by how often they are played
    // alongside it, YouTube Music's as its radio has them) - so the top of
    // the radio is the songs most like the one it began from, and it wanders
    // further as it goes. Its k-th song goes (k + 0.5) / n of the way along,
    // nudged by up to a third of its spacing either way.
    const offset = random();
    pile.forEach((track, k) => {
      const at = (k + 0.5 + (random() - 0.5) * 0.66) / pile.length;
      placed.push({ track, at, tie: i + offset });
    });
  });
  placed.sort((a, b) => a.at - b.at || a.tie - b.tie);
  return spreadSeedArtist(placed.map((entry) => entry.track), seedArtist);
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
    // A slider beside every source for how much of the radio it brings. They
    // are always there, so it is plain they exist; with one source ticked
    // there is nothing to balance and they are all greyed, and a source that
    // is not ticked has its own greyed.
    const sliders = [];
    // The ratio, drawn: a bar of each ticked source's colour, as wide as its
    // share of the mix - one colour all the way across with one source.
    const bar = h("div", { class: "radio-ratio-bar", role: "img" });
    const showRatio = () => {
      const live = sliders.filter(({ name }) => ticked.has(name));
      const several = live.length > 1;
      const weights = live.map(({ slider }) => (several ? Number(slider.value) || 0 : 1));
      const total = weights.reduce((a, b) => a + b, 0);
      bar.replaceChildren(...live.map(({ name }, i) => h("span", {
        class: "radio-ratio-part",
        style: { flexGrow: String(total ? weights[i] : 1), background: radioSourceColour(name) },
        title: `${radioSourceLabel(name)}: ${total ? Math.round((weights[i] / total) * 100) : 0}%`,
      })));
      bar.setAttribute("aria-label", live.map(({ name }, i) => `${radioSourceLabel(name)} ${total ? Math.round((weights[i] / total) * 100) : 0}%`).join(", ") || "nothing ticked");
    };
    const showSliders = () => {
      const several = ticked.size > 1;
      for (const { name, wrap, slider, row } of sliders) {
        const live = several && ticked.has(name);
        slider.disabled = !live;
        wrap.classList.toggle("disabled", !live);
        row.classList.toggle("unticked", !ticked.has(name));
        wrap.title = live ? "" : several ? "Tick it to mix it in" : "Tick more than one source to balance them";
      }
      showRatio();
    };
    const boxes = names.map((name) => {
      const readout = h("span", { class: "radio-share-value", text: `${radioShare(name)}%` });
      const slider = h("input", {
        type: "range",
        min: "0",
        max: "100",
        step: "5",
        value: String(radioShare(name)),
        "aria-label": `How much of the radio ${radioSourceLabel(name)} brings`,
        class: "radio-share-range",
        oninput: (event) => {
          readout.textContent = `${event.currentTarget.value}%`;
          event.currentTarget.style.setProperty("--fill", `${event.currentTarget.value}%`);
          showRatio();
        },
        onchange: (event) => setRadioShare(name, event.currentTarget.value),
      });
      // The part left of the handle is the source's own colour (see theme.css).
      slider.style.setProperty("--fill-colour", radioSourceColour(name));
      slider.style.setProperty("--fill", `${radioShare(name)}%`);
      const wrap = h("span", { class: "radio-share" }, slider, readout);
      const row = h(
        "div",
        { class: "row radio-source" },
        h("label", { class: "radio-source-name" },
          h("input", {
            type: "checkbox",
            value: name,
            checked: ticked.has(name),
            dataset: { e2e: `radio-source-${name}` },
            onchange: (event) => {
              if (event.currentTarget.checked) ticked.add(name);
              else ticked.delete(name);
              showSliders();
            },
          }),
          h("span", { class: "radio-source-label", text: radioSourceLabel(name), style: { color: radioSourceColour(name) } })),
        wrap
      );
      sliders.push({ name, wrap, slider, row });
      return row;
    });
    showSliders();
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
        ...boxes,
        h("div", { class: "radio-ratio" }, h("span", { class: "radio-ratio-label", text: "Mix" }), bar),
        h("label", { class: "radio-min" },
          h("span", { text: "Radio length:" }),
          h("input", {
            class: "input radio-min-input",
            type: "number",
            min: "1",
            max: String(MAX_RADIO_MIN),
            step: "5",
            value: String(radioMin()),
            onchange: (event) => {
              setRadioMin(event.currentTarget.value);
              event.currentTarget.value = String(radioMin());
            },
          }),
          h("span", { text: "songs" }))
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
