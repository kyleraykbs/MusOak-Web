// One playlist: its cover, its tracks, and everything you can do with them.
//
// The row, the ⋮ menu, the Play/Shuffle/Queue buttons and the "add to playlist"
// dialog are shared with favourites.js; the index math and the player live one
// file down, in queue.js.

import {
  appendProgressively,
  confirm,
  dialog,
  fileToBase64,
  fmtDuration,
  h,
  icon,
  iconButton,
  iconOr,
  mount,
  pickFile,
  popover,
  prompt,
  toast,
  notice,
  loadingState, artworkImage, skeletonRows,
} from "../dom.js";
import { artistNotice, askRadioSources, excludedDetail, excludedNotice, loadRadioPrefs, mixStations, radioMin, radioProviders, radioShare, radioSourceLabel, RADIO_ASK, saveRadioPrefs } from "../radio-sources.js";
import { banner, currentClient, navigate, refreshCurrent, registerView, requireLogin, serverAnswered, openFavoriteDialog, favoriteRating, inBrowser } from "../app.js";
import { isSignedIn, state } from "../state.js";
import { currentRoom } from "../rooms-state.js";
import * as offline from "../offline.js";
import { player } from "../player.js";
import { artistLine, artistLineNode, dragHandle, goToArtistItem, listDrag, playFromPlaylist, playOne, playTracks, providerErrorLines, queueButton, queueNextTracks, queueLastTracks, reportError, shuffleIntoQueue, shuffleItems, shufflePlaylist } from "./queue.js";
import { shareTrack } from "./share.js";
import { findSourceDialog, unverifiedMark } from "./sources.js";
import { markStar } from "../stars.js";

registerView({
  id: "playlist",
  title: "Playlist",
  hidden: true,
  render: renderPlaylist,
  refresh: loadPlaylist,
});

// An upload travels in the request body, so it stays modest.
const MAX_COVER_BYTES = 8 << 20;

// What the server accepts, by media type and — when the browser does not know
// one — by the name the file came with.
const COVER_TYPES = new Set(["image/png", "image/jpeg", "image/webp", "image/gif", "image/avif"]);
const COVER_BY_SUFFIX = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
  avif: "image/avif",
};

/** Whether the shell is following a room: there, the room decides what plays. */
function inRoom() {
  return Boolean(currentRoom());
}

// --- the pure parts --------------------------------------------------------

/** How long a list of tracks runs, in milliseconds. */
export function totalDurationMs(tracks = []) {
  return (tracks || []).reduce((sum, track) => sum + Math.max(0, Number(track?.durationMs) || 0), 0);
}

/** "12 tracks · 47:05" — what a playlist says under its name. */
export function trackCountLine(tracks = []) {
  const list = Array.from(tracks || []);
  return `${list.length} track${list.length === 1 ? "" : "s"} · ${fmtDuration(totalDurationMs(list))}`;
}

// --- pieces the list views share -------------------------------------------

/** The icon, a line and a line of explanation a view shows instead of a list. */
export function emptyState(name, title, body, ...extra) {
  return h(
    "div",
    { class: "empty" },
    h("span", { class: "icon" }, iconOr(name, 38)),
    h("span", { class: "title", text: title }),
    body ? h("span", { text: body }) : null,
    ...extra
  );
}

/** The width a tile asks the server for: its own CSS size at twice the density
 *  of a phone screen, which is the most it is ever drawn at.
 *
 *  A row draws 32px or 48px of a cover that may be a megabyte of phone photo, so
 *  it asks for a copy rather than the original; a header draws 168px, which is
 *  336 at the same density. */
const TILE_WIDTHS = { small: 64, "": 112, member: 112, "account-icon": 112, big: 336 };

function tileWidth(size) {
  return TILE_WIDTHS[size] || 0;
}

/** A cover tile: stable dimensions plus lazy, asynchronous image decode. */
export function artworkTile(client, path, size = "") {
  const className = `art ${size}`.trim();
  if (!path) return h("div", { class: className, "aria-hidden": "true" }, icon("note", size === "big" ? 44 : 18));
  return artworkImage(client ? client.artworkUrl(path, "", tileWidth(size)) : path, { className, eager: size === "big" });
}

/**
 * The buttons a list of tracks gets. In a room they queue into the room
 * instead, because there the room decides what plays.
 *
 * `playlistId` is the playlist the tracks came from when the buttons belong to
 * a playlist page, so playing from here records what to reopen next time.
 */
export function playButtons(tracks, { withShuffleQueue = true, playlistId = "", offline = false } = {}) {
  const list = Array.from(tracks || []);
  const empty = !list.length;
  const buttons = [];
  // In a room the same three, for your queue in the room: the room decides
  // what plays, so nothing here plays it - it is all queueing.
  if (inRoom() && !offline) {
    buttons.push(
      h("div", { class: "play-buttons-main" },
        h("button", {
          class: "btn go",
          text: "Shuffle",
          "data-action": "shuffle-all",
          disabled: empty,
          title: "Replace the songs waiting in your room queue with these, in a random order. The song playing now keeps playing.",
          onclick: () => shufflePlaylist(list, { playlistId }),
        }),
        h("button", {
          class: "btn",
          text: "Queue",
          "data-action": "queue-all",
          disabled: empty,
          title: "Add these songs to your queue in the room, in order.",
          onclick: () => playTracks(list, 0),
        }))
    );
    if (withShuffleQueue) {
      buttons.push(
        h("button", {
          class: "btn suggested",
          text: "Shuffle into queue",
          "data-action": "shuffle-into-queue",
          disabled: empty,
          title: "Mix these songs in with everything you already queued in the room, all in a random order. Your song playing now keeps playing, and songs you already queued are not added twice.",
          onclick: () => shuffleIntoQueue(list),
        })
      );
    }
    return buttons;
  }

  // Shuffle (green) is the main way in; Play beside it, in order. Underneath,
  // the list shuffled into whatever is already queued (blue).
  buttons.push(
    h("div", { class: "play-buttons-main" },
      h("button", {
        class: "btn go",
        text: "Shuffle", "data-action": "shuffle-all",
        disabled: empty,
        title: "Play these songs in a random order. If the song playing now is one of them, it keeps playing and the rest are shuffled after it. Replaces what was queued.",
        onclick: () => shufflePlaylist(list, { playlistId }),
      }),
      h("button", {
        class: "btn",
        text: "Play", "data-action": "play-all",
        disabled: empty,
        title: "Play these songs in order, from the first. Replaces what was queued.",
        onclick: () => playTracks(list, 0, { playlistId }),
      }))
  );
  if (withShuffleQueue) {
    buttons.push(
      h("button", {
        class: "btn suggested",
        text: "Shuffle into queue", "data-action": "shuffle-into-queue",
        disabled: empty,
        title: "Mix these songs in with everything already queued, all in a random order. The song playing now keeps playing, and songs already queued are not added twice.",
        onclick: () => shuffleIntoQueue(list),
      })
    );
  }
  return buttons;
}

/** What a station plays, in order: its seed, then what the providers suggested.
 *  The song already on is left out, so queueing a station never repeats the one
 *  the listener is hearing. */
export function stationQueue(station, seed, playingId = "") {
  const playing = String(playingId || "");
  // The song the radio grew from is marked, for the queue to show it.
  const marked = seed ? { ...seed, radioSeed: true } : seed;
  return [marked, ...(station?.tracks || [])].filter(
    (entry) => entry?.id && String(entry.id) !== playing
  );
}

/**
 * Build a station out of a song and start it: the song first, then what the
 * providers think belongs beside it.
 *
 * Starting a station does not interrupt playback. When something is on, the
 * station is queued after it and the song in the listener's ears keeps playing;
 * when nothing is, it starts. The seed is not repeated when it is the song that
 * is already playing.
 *
 * Nothing is saved: the menu's Radio is a station to listen to now, and a saved
 * list would turn up among somebody's playlists unasked.
 */
async function startRadio(track, retry = { failed: [], reason: "" }) {
  const client = currentClient();
  if (!client || !track?.id) return;
  // Which sources to mix, and how much of each: asked each time, kept with
  // the account so every device starts from the same.
  if (!retry.failed?.length) await loadRadioPrefs(client);
  let offered = [];
  try {
    offered = radioProviders(await client.providers());
  } catch {
    offered = [];
  }
  const providers = await askRadioSources(offered, track.title || "", retry);
  if (!providers) return;
  saveRadioPrefs(client);
  if (offered.length && !providers.length) {
    toast("Pick at least one source to build a radio from.");
    return;
  }

  // Each source is asked on its own, all at once, so the notice can count
  // them in as they answer, and name the ones still being waited on.
  const asking = providers.length ? providers : [""];
  const waiting = new Set(asking);
  const progress = notice(radioProgressText(0, asking.length), { progress: true });
  let turn = 0;
  const sayWaiting = () => {
    const names = asking.filter((name) => waiting.has(name));
    if (!names.length) return;
    progress.detail(radioSourceLabel(names[turn % names.length]) || "Building\u2026");
    turn += 1;
  };
  sayWaiting();
  const cycling = setInterval(sayWaiting, 1200);
  let done = 0;
  const answers = await Promise.all(asking.map(async (name) => {
    try {
      const station = await client.radio(track.id, { save: false, providers: name ? [name] : [], length: RADIO_ASK });
      return { name, station };
    } catch (error) {
      return { name, error };
    } finally {
      done += 1;
      waiting.delete(name);
      progress.set(radioProgressText(done, asking.length));
      progress.progress(done / asking.length);
    }
  }));
  clearInterval(cycling);
  progress.close();

  const built = answers.filter((answer) => (answer.station?.tracks || []).length);
  const failed = answers.filter((answer) => !(answer.station?.tracks || []).length);
  const problems = failed.map((answer) => ({
    provider: answer.name,
    error: answer.error ? failureReason(answer.error, [answer.name]) : radioEmptyReason(answer.station),
  }));
  if (!built.length) {
    // Nothing came of any source asked: say so, and offer the others.
    if (!offered.length) {
      reportError(failed[0]?.error || new Error(radioEmptyReason(null)));
      return;
    }
    startRadio(track, {
      failed: providers,
      reason: problems.map((problem) => problem.error).filter(Boolean).join("; "),
    });
    return;
  }

  const station = {
    // Each song remembers which source suggested it, for the queue to say.
    // Each source brings its slider's share, kept in balance when one came
    // up short; each song remembers which source suggested it, for the queue.
    tracks: mixStations(built.map((answer) => ({
      share: built.length > 1 && answer.name ? radioShare(answer.name) / 100 : 1,
      station: {
        ...answer.station,
        tracks: (answer.station.tracks || []).map((song) => (answer.name ? { ...song, radioSource: answer.name } : song)),
      },
    })), Math.random, radioMin(), { seedArtist: (track.artists || [])[0] || track.artist || "" }),
    providerErrors: problems.filter((problem) => problem.provider),
    providerNotes: built.flatMap((answer) => answer.station.providerNotes || []),
  };
  const playing = player.current();
  const list = stationQueue(station, track, playing?.id);
  // A radio from the song playing marks that song as where it began.
  if (playing && String(playing.id) === String(track.id)) playing.radioSeed = true;
  if (playing) {
    // Next up, and the queue behind the current song is left alone: a play
    // that jumps the queue is still a jump, so the station waits its turn.
    player.playNext(list);
    toast(`Radio queued after \u201c${playing.title || "the current song"}\u201d`);
  } else {
    playTracks(list, 0);
  }
  sayHowTheStationWasBuilt(station);
}

/** How long the notice of sources left out of a radio stays. */
const EXCLUDED_NOTICE_MS = 45000;

/** What the building notice says: how many of the sources have answered. */
function radioProgressText(done, total) {
  return `Building radio \u2014 ${done}/${total} radios built`;
}

/** The words for a radio a source could not build: the server's own sentence,
 *  without the prefixes it repeats for every source. */
function failureReason(error, providers = []) {
  let text = String(error?.message || error || "").replace(/^no station could be built:\s*/i, "");
  for (const name of providers) text = text.split(`${name}: `).join("");
  return text.trim();
}

/**
 * The notices a station comes with, above the player bar: the sources it
 * could not include, and a source that built from the song's artist because it
 * did not know the song. That one stays until the song now playing gives way -
 * it is about what is being heard - or until it is dismissed.
 */
function sayHowTheStationWasBuilt(station) {
  const excluded = excludedNotice(station?.providerErrors);
  if (excluded) {
    // One notice for every source left out, there long enough to be read.
    notice(excluded, { dismissable: true, timeoutMs: EXCLUDED_NOTICE_MS }).node?.setAttribute?.("title", excludedDetail(station?.providerErrors));
  }
  const artist = artistNotice(station?.providerNotes);
  if (!artist) return;
  // Thirty seconds, or until the song playing gives way if that is sooner.
  const said = notice(artist, { dismissable: true, timeoutMs: 30000 });
  const on = String(player.current()?.id || "");
  const off = player.on("track-changed", () => {
    if (String(player.current()?.id || "") === on) return;
    off();
    said.close();
  });
}

/** Why a station came back empty, in the words the toast can use. A provider
 *  that failed is the usual reason, and its own sentence says more than
 *  "nothing came back" ever could. */
export function radioEmptyReason(station) {
  const problems = providerErrorLines(station?.providerErrors || []);
  return problems.length
    ? `Nothing came back to build a radio from \u2014 ${problems.join("; ")}`
    : "Nothing came back to build a radio from.";
}

/** The ⋮ menu every track carries, with whatever the view adds to it.
 *
 * `playlistId` is the playlist a row belongs to, so the menu's own Play records
 * it the same way the row click and the page's Play do; a view that is not a
 * playlist passes nothing, which clears it.
 */
export function trackMenu(track, extra = [], { playlistId = "" } = {}) {
  const items = [];
  if (inRoom()) {
    // In a room the room decides what plays, so there is one way in.
    items.push({ label: "Queue in the room", onClick: () => playTracks([track], 0) });
  } else {
    items.push({ label: "Play", onClick: () => playTracks([track], 0, { playlistId }) });
    items.push({ label: "Queue", onClick: () => queueNextTracks([track]) });
    items.push({ label: "Queue last", onClick: () => queueLastTracks([track]) });
    items.push({ label: "Radio", onClick: () => startRadio(track) });
  }
  items.push({ label: "Add to playlist…", onClick: () => addToPlaylistDialog([track]) });
  items.push({ label: "Download song file", onClick: () => downloadSongFile(track) });
  items.push({ label: "Share…", onClick: () => shareTrack(track) });
  const rating = favoriteRating(track.id);
  items.push({
    label: rating == null ? "Rate…" : `Rating ${Number(rating).toFixed(1)}/5.0…`,
    onClick: () => openFavoriteDialog(track.id),
  });
  // Only when the track names an artist: an artist's page needs an id, and a
  // name alone cannot name one.
  const artist = goToArtistItem(track);
  if (artist) items.push(artist);
  // A song whose source was ever in question - matched loosely, a file of the
  // wrong length, or picked by hand - can have it chosen again at any time,
  // warning or not.
  if (track.checked || track.unverified) items.push(chooseSourceItem(track));
  return [...items, ...extra];
}

/** "Choose a different source…": the search, with a clip of each result, and
 *  the pick attached in place of what the song had. */
export function chooseSourceItem(track) {
  return {
    label: "Choose a different source…",
    onClick: () => findSourceDialog(track, {
      query: [track.title, (track.artists || [])[0]].filter(Boolean).join(" "),
      intro: `Pick the recording \u201c${track.title || "this song"}\u201d should play.`,
      onDone: () => {
        track.unverified = false;
        refreshCurrent();
      },
    }),
  };
}

/**
 * Save a song's file to disk.
 *
 * The browser is handed the media URL itself rather than a fetch: the server
 * answers that path on this origin (the query names which backend it is), so a
 * plain download link saves the .opus without the bytes passing through this
 * page. A song the server has not fetched yet is asked for first, because there
 * is nothing to download until it has the file.
 */
export async function downloadSongFile(track) {
  const client = currentClient();
  if (!client || !track?.id) return;
  try {
    const variants = await client.variants(track.id);
    const variant = (variants || []).find((entry) => entry.downloadable);
    if (!variant) {
      toast("There is no file to download for that song.");
      return;
    }
    // Whether the server has the file is asked of the status the bar's own
    // poll reads, not of the listing the variant just came in: a listing is a
    // snapshot, and "Asking the server for the file…" over a file that landed
    // a moment ago is the page claiming to have asked when it did not.
    const status = await client.mediaStatus(variant.id).catch(() => null);
    if ((status?.state || variant.media?.state) !== "ready") {
      toast("Asking the server for the file…");
      await client.startDownload(variant.id);
    }
    const artists = artistLine(track);
    const name = fileName(`${artists ? `${artists} - ` : ""}${track.title || "song"}`);
    const link = h("a", { class: "visually-hidden", href: client.mediaUrl(variant.id), download: name });
    document.body.appendChild(link);
    link.click();
    link.remove();
    toast(`Saving ${name}`);
  } catch (error) {
    reportError(error);
  }
}

/** A name safe to save under: the song's own, minus what a path would object
 *  to, with the extension the media is stored in. */
function fileName(value) {
  const cleaned = String(value)
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, "_")
    .replace(/\s+/g, " ")
    .trim();
  return `${cleaned || "song"}.opus`;
}

/** The small star a narrow row shows after the artist in place of the star
 *  button: a mark, not a control - the song menu's Rate is where a rating is
 *  changed. */
function miniRating(trackId, rating) {
  // The same colours as the big star it stands in for: grey when not rated,
  // blue when rated, gold for a favourite (stars.js repaints it on a change).
  return markStar(h("span", {
    class: "mini-rating",
    "aria-label": rating == null ? "not rated" : `rated ${Number(rating).toFixed(1)} out of 5`,
  }, icon("star", 11)), trackId, "var(--fg4)");
}

/** One track in a list: number, artwork, title, artist, rating, time and actions. */
export function trackRow({ track, position, client, onActivate, menu = [], trailing = null, drag = null }) {
  const rating = favoriteRating(track.id);
  const rate = iconButton("star", {
    class: "btn flat small track-rating-edit",
    title: rating == null ? "Rate" : `Rating ${Number(rating).toFixed(1)}/5.0`,
    "aria-label": "Edit rating",
    onclick: (event) => {
      event.stopPropagation();
      openFavoriteDialog(track.id);
    },
  });
  rate.setAttribute("aria-label", "Edit rating");
  markStar(rate, track.id, "var(--fg4)");
  return h(
    "div",
    {
      class: "row clickable",
      "data-track-id": track.id || null,
      onclick: (event) => {
        if (event.target.closest?.("button")) return;
        onActivate?.();
      },
    },
    h("span", { class: "time playlist-track-number", text: String(position + 1) }),
    drag,
    artworkTile(client, track.artworkUrl, "small"),
    h("div", { class: "grow" },
      h("div", { class: "title", text: track.title || "" }),
      // The artist, and - only when the row is short of room, where it takes
      // the place of the star button - a small star beside it (see theme.css).
      h("div", { class: "row-subline" },
        artistLineNode(artistLine(track), (track.artistIds || [])[0]),
        miniRating(track.id, rating))),
    // A loose match: the warning, and the way to say whether it is right.
    unverifiedMark(track),
    rating != null ? h("span", { class: "time track-rating-value", text: `${Number(rating).toFixed(1)}/5.0` }) : null,
    h("span", { class: "time", text: track.durationMs ? fmtDuration(track.durationMs) : "" }),
    queueButton(track, { class: "btn flat round" }),
    rate,
    iconButton("dots", { title: "More actions", onclick: (event) => popover(event.currentTarget, menu) }),
    trailing
  );
}

/**
 * Add tracks to one of the account's playlists, or to a new one named on the
 * spot. The new name wins over the pick, as it does in the GTK client.
 */
export async function addToPlaylistDialog(tracks) {
  const client = currentClient();
  const list = Array.from(tracks || []);
  if (!client || !list.length) return;
  const picker = h("select", { class: "input", disabled: true }, h("option", { text: "Loading playlists…" }));
  const name = h("input", { class: "input", placeholder: "…or a new playlist name", disabled: true });
  const status = h("span", { class: "subtitle", role: "status", text: "Loading playlists…" });
  const body = h("div", { class: "field" }, h("label", { text: `${list.length} track(s)` }), picker, name, status);
  let submit = null;
  const ref = dialog({ title: "Add to playlist", body, actions: [{ label: "Cancel" }, { label: "Add", class: "suggested", onClick: () => submit?.() }], onOpen: () => name.focus() });
  let playlists;
  try {
    playlists = await client.playlists();
  } catch (error) {
    ref.close();
    reportError(error);
    return;
  }
  mount(picker, playlists.length
    ? playlists.map((playlist) => h("option", { value: playlist.id, text: playlist.name }))
    : h("option", { value: "", text: "(no playlists yet)" }));
  picker.disabled = false;
  name.disabled = false;
  status.textContent = "";
  submit = async () => {
    const wanted = name.value.trim();
    const chosen = playlists.find((playlist) => playlist.id === picker.value);
    if (!wanted && !chosen) {
      status.textContent = "pick a playlist or name a new one";
      return false;
    }
    try {
      const target = wanted ? await client.createPlaylist(wanted) : chosen;
      await client.addToPlaylist(target.id, list.map((track) => track.id));
      toast(`Added ${list.length} track(s) to “${target.name}”`);
      refreshCurrent();
    } catch (error) {
      reportError(error);
      status.textContent = error?.message || String(error);
      return false;
    }
  };
}

// --- the playlist page -----------------------------------------------------

let sheet = null; // the piece of the page this view owns
let activeId = ""; // and the playlist it drew
let activeName = "Playlist";
let loadGeneration = 0;

function renderPlaylist(container, params = {}) {
  // A sheet of its own inside the container, so a fetch that finishes after the
  // user has moved on lands in a detached node instead of another view's page.
  sheet = h("div", { class: "view-sheet" });
  mount(container, sheet);
  activeId = String(params?.id || "");
  return loadPlaylist();
}

async function loadPlaylist() {
  const target = sheet;
  const mine = ++loadGeneration;
  if (!isSignedIn()) {
    // A guest has no playlist to show: the same ask the playlists list makes.
    mount(
      target,
      emptyState(
        "note",
        "No playlist",
        "Sign in to this server to see your playlists.",
        h("button", { class: "btn suggested", text: "Sign in", onclick: () => requireLogin() })
      )
    );
    return;
  }
  const client = currentClient();
  if (!client || !activeId) {
    mount(target, emptyState("note", "No playlist", "Open one from the Playlists tab."));
    return;
  }

  if (!target.firstChild || !target.querySelector(".playlist-refresh-loading")) mount(target, h("div", { class: "loading-panel playlist-refresh-loading" }, skeletonRows(5), h("span", { class: "loading-caption", text: "Loading playlist…" })));

  // A kept playlist is immediately playable from this browser. Draw that copy
  // before asking a server that may be stopped or slow, so the Play control is
  // not held behind the request timeout on a fresh reload.
  const keptShown = await drawKept(target);
  if (keptShown && !player.online()) return;
  let detail;
  try {
    detail = await client.playlist(activeId);
  } catch (error) {
    // The server cannot say what this playlist holds, but this browser can: a
    // kept playlist is still playable from its local copy.
    if (await drawKept(target)) return;
    mount(target, emptyState("note", "Could not load this playlist", error?.message || ""));
    return;
  }
  if (mine !== loadGeneration || !target.isConnected) return;

  const playlist = detail.playlist || {};
  const tracks = detail.tracks || [];
  activeName = playlist.name || "Playlist";

  if (!tracks.length) {
    mount(target, header(client, playlist, tracks), emptyState("note", "Empty playlist", "Add tracks from search."));
    return;
  }
  const list = h("div", { class: "list" });
  mount(target, header(client, playlist, tracks), list);
  void appendPlaylistRows(list, tracks, client, mine);
}

/**
 * Draw this playlist from the copy kept on this machine. Says whether there was
 * one to draw, so the caller can report the failure it had when there was not.
 *
 * What comes back is the page's ordinary shape - the same header, the same
 * rows, the same Play button - filled from the index and the cache rather than
 * from the server, because that is all a kept playlist needs: its songs carry
 * the URL their own bytes are at, and the player plays them without asking
 * anybody. The header's own actions are the ones the server would have to
 * perform, so a kept copy shows none of them.
 */
async function reorderPlaylistTracks(tracks, from, to, list) {
  const fromIndex = tracks.indexOf(from);
  const toIndex = tracks.indexOf(to);
  if (fromIndex < 0 || toIndex < 0 || fromIndex === toIndex) return;
  const original = [...tracks];
  tracks.splice(fromIndex, 1);
  tracks.splice(toIndex, 0, from);
  const rows = [...list.children];
  const moved = rows[fromIndex];
  list.removeChild(moved);
  list.insertBefore(moved, list.children[toIndex] || null);
  try {
    await currentClient().reorderPlaylist(activeId, tracks.map((track, index) => original.indexOf(track)));
    // The rows were re-ordered by hand above, but each row's own actions still
    // close over the *position it had before the drop* - so "Remove from
    // playlist" on the moved row would delete whatever now sits at that index.
    // The list is redrawn from the order that is now the server's.
    refreshCurrent();
  } catch (error) {
    tracks.splice(0, tracks.length, ...original);
    refreshCurrent();
    reportError(error);
  }
}

async function appendPlaylistRows(list, tracks, client, mine) {
  const rows = tracks.map((track, position) => {
    const handle = dragHandle("Drag track to reorder");
    const row = trackRow({
      track,
      position,
      client,
      drag: handle,
      onActivate: () => playFromPlaylist(tracks, position, { playlistId: activeId }),
      menu: trackMenu(track, [{ label: "Remove from playlist", onClick: () => removeEntry(position) }], {
        playlistId: activeId,
      }),
    });
    row.dataset.key = track.id;
    listDrag({ row, handle, entry: track, entries: tracks, onDrop: (from, to) => void reorderPlaylistTracks(tracks, from, to, list) });
    return row;
  });
  await appendProgressively(list, rows, { isCurrent: () => mine === loadGeneration && Boolean(sheet?.isConnected) });
}
async function drawKept(target) {
  await offline.ensureLoaded();
  if (!offline.isKept(activeId)) return false;
  const kept = await offline.playlistEntries(activeId);
  if (!kept) return false;
  if (!target.isConnected) return true;
  const tracks = offline.keptTracks(kept.entries);
  activeName = kept.name || "Playlist";
  if (!tracks.length) {
    // Kept, and the browser has since let every song of it go: the page says so
    // rather than drawing a list of nothing with a Play button over it.
    mount(
      target,
      emptyState("cloud", "Nothing to play", offline.keptGoneMessage(kept.name, kept.missing, kept.missing.length))
    );
    return true;
  }
  if (kept.missing.length) {
    // Some songs are gone and the rest are here: the page plays what it has and
    // says what it does not, rather than refusing the whole list.
    banner(offline.keptGoneMessage(kept.name, kept.missing, tracks.length + kept.missing.length));
  }

  const list = h("div", { class: "list" });
  mount(
    target,
    header(currentClient(), { id: activeId, name: kept.name, mine: false }, tracks, { offline: true }),
    h("div", {
      class: "subtitle",
      text: "Kept on this machine \u2014 this page plays without the server.",
    }),
    list
  );
  // Rows are appended in chunks and their artwork fills in behind the spinner,
  // as in every other list: this page used to wait for each picture, and the
  // helper it waited with was removed with that behaviour - leaving this call
  // to throw a ReferenceError, which is what "the kept playlist never opens"
  // was.
  await appendProgressively(list, tracks.map((track, position) => keptTrackRow(tracks, track, position)));
  return true;
}

/** One song of a kept copy: the row every list draws, with the menu cut to what
 *  can be done with no server - play it here, or put it in this page's queue. */
function keptTrackRow(tracks, track, position) {
  return trackRow({
    track,
    position,
    client: null,
    onActivate: () => playFromPlaylist(tracks, position, { playlistId: activeId }),
    menu: [
      { label: "Play", onClick: () => playOne(tracks, position, { playlistId: activeId }) },
      { label: "Queue", onClick: () => queueNextTracks([track]) },
      { label: "Queue last", onClick: () => queueLastTracks([track]) },
    ],
  });
}

function header(client, playlist, tracks, { offline = false } = {}) {
  // A server that predates visibilities says nothing about who owns a
  // playlist, and then this is the owner looking at their own.
  const mine = playlist.mine !== false;
  const management = mine
    ? h(
        "div",
        { class: "playlist-header-management" },
        h("button", { class: "btn", text: "Upload cover", title: "Set this playlist's cover", onclick: uploadCover }),
        h("button", { class: "btn", text: "Rename", title: "Rename this playlist", onclick: renamePlaylist }),
        h("button", { class: "btn destructive", text: "Delete", title: "Delete this playlist", onclick: deletePlaylist })
      )
    : null;
  return h(
    "div",
    { class: "card collection-header playlist-header" },
    // First, so that when there is no room beside the title it sits above the
    // cover rather than over it; with room it is placed at the top right.
    mine ? management : null,
    h(
      "div",
      { class: "collection-header-row" },
      artworkTile(client, playlist.artworkUrl, "big"),
      h(
        "div",
        { class: "grow collection-header-copy" },
        h(
          "div",
          { class: "collection-header-title-row playlist-header-title-row" },
          h("div", { class: "title collection-header-title", text: playlist.name || "Playlist" }),
          playlist.public === false ? h("span", { class: "tag", text: "private" }) : null
        ),
        h("div", { class: "subtitle", text: trackCountLine(tracks) })
      )
    ),
    mine ? visibilityControl(playlist) : null,
    h(
      "div",
      { class: "playlist-detail-actions" },
      ...playButtons(tracks, { playlistId: activeId, offline })
    )
  );
}

function visibilityControl(playlist) {
  const isPublic = playlist.public !== false;
  return h(
    "div",
    { class: "field playlist-visibility" },
    h("label", { text: "Visibility" }),
    h(
      "select",
      {
        class: "input",
        "aria-label": "Playlist visibility",
        onchange: (event) => setPlaylistVisibility(playlist, event.currentTarget.value === "public", event.currentTarget),
      },
      h("option", { value: "public", text: "Public", selected: isPublic }),
      h("option", { value: "private", text: "Private", selected: !isPublic })
    )
  );
}

/** Set the playlist's visibility and redraw the header with the server's answer. */
async function setPlaylistVisibility(playlist, isPublic, control) {
  const client = currentClient();
  if (!client) return;
  control.disabled = true;
  try {
    await client.setPlaylistPublic(activeId, isPublic);
    toast(isPublic ? "Anyone who can see your page can see it now." : "Only you can see it now.");
    await loadPlaylist();
  } catch (error) {
    control.value = playlist.public === false ? "private" : "public";
    reportError(error);
  } finally {
    control.disabled = false;
  }
}

async function renamePlaylist() {
  const client = currentClient();
  if (!client) return;
  const name = await prompt("Rename playlist", "Name", activeName, { confirm: "Rename" });
  if (!name) return;
  try {
    await client.renamePlaylist(activeId, name);
    toast("Playlist renamed");
    await loadPlaylist();
  } catch (error) {
    reportError(error);
  }
}

async function uploadCover() {
  const client = currentClient();
  if (!client) return;
  const file = await pickFile("image/*");
  if (!file) return;
  if (file.size > MAX_COVER_BYTES) {
    banner(`that image is larger than ${MAX_COVER_BYTES / (1 << 20)} MB`, "error");
    return;
  }
  const contentType = coverType(file);
  if (!contentType) {
    banner("that file is not a png, jpeg, webp, gif or avif image", "error");
    return;
  }
  try {
    await client.uploadPlaylistArtwork(activeId, await fileToBase64(file), contentType);
    toast("Cover set");
    await loadPlaylist();
  } catch (error) {
    reportError(error);
  }
}

function coverType(file) {
  if (COVER_TYPES.has(file.type)) return file.type;
  const suffix = String(file.name || "").split(".").pop().toLowerCase();
  return COVER_BY_SUFFIX[suffix] || "";
}

async function deletePlaylist() {
  const client = currentClient();
  if (!client) return;
  const agreed = await confirm("Delete playlist?", `“${activeName}” and its entries are removed.`, {
    confirm: "Delete",
    destructive: true,
  });
  if (!agreed) return;
  try {
    await client.deletePlaylist(activeId);
    toast("Playlist deleted");
    navigate("playlists");
  } catch (error) {
    reportError(error);
  }
}

async function removeEntry(position) {
  const client = currentClient();
  if (!client) return;
  try {
    await client.removeFromPlaylist(activeId, position);
    toast("Removed from the playlist");
    await loadPlaylist();
  } catch (error) {
    reportError(error);
  }
}

// The playbar's ⋮ asks for the song's menu rather than building one: the actions
// live here, with the rows that already offer them, so the menu is built in the
// same tick as the click.
if (inBrowser) {
  window.addEventListener("musoak:track-menu", (event) => {
    const { anchor, track } = event.detail || {};
    if (!anchor) return;
    popover(
      anchor,
      track
        ? trackMenu(track)
        : [
            { header: "Nothing playing" },
            { label: "View queue", onClick: () => window.dispatchEvent(new CustomEvent("musoak:open-queue")) },
          ]
    );
  });
}
