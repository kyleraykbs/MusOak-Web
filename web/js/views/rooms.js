// Rooms: the ones on this server, and the way into one.
//
// Listen Together is one room at a time — this page opens it, and the page in
// room.js follows it. Both send their commands through rooms-state.js; neither
// talks to the socket itself.

import { h, mount, clear, dialog, toast, status, icon, scheduleFrame, loadingState } from "../dom.js";
import { registerView, navigate, banner, requireLogin, currentClient } from "../app.js";
import { roomsTabTarget } from "../rooms-state.js";
import { state, saveLocal } from "../state.js";
import { player } from "../player.js";
import {
  enterRoom,
  leaveRoom,
  currentRoom,
  subscribe,
  setBlockedNotice,
  setStatusNotice,
  setUnplayableNotice,
  retryItem,
  holdUnplayable,
  isHost,
} from "../rooms-state.js";
import { findSourceDialog } from "./sources.js";
// The question a loosely matched song asks while it plays; loaded with the shell.
import "./match-prompt.js";

// The room page registers itself; this module is what the shell loads. Its
// host-only notice is shared, since the playbar says the same thing.
import { hostOnly, askWhereToLeave } from "./room.js";

// The bar's transport asks the room directly, so the room module is given the
// words to use when the room refuses. Registering here is enough: this module
// is loaded with the shell.
setBlockedNotice(hostOnly);
// And the same box for "the room is getting the track ready", which can take a
// while after a skip.
setStatusNotice(status);

/**
 * The dialogue asking what an unsourced song is, while it is up.
 *
 * `null` means nothing has been asked about this song; a handle means the
 * question has been put, and is not put again for the same song whether or not
 * it is still on screen - somebody who took it down has answered it with "not
 * now", and putting it back up every beat is not asking.
 */
let asking = null;

// A song the room cannot source is a question, and this is the page that asks
// it: somebody listening knows what the song is, and the answer attaches a real
// rendition to it. That is the difference between a room that plays and one that
// sits on "Finding a source…" until the song is over.
//
// The song is whoever queued it's, and the room is its host's: those two are
// asked, and while one of them has the question open the room waits for them.
// Everybody else sees the room say it is waiting.
setUnplayableNotice(({ itemId, item, track }) => {
  if (asking) return;
  const room = currentRoom();
  if (!room) return;
  const mayAnswer = String(item?.addedBy || "") === String(room.me || "") || isHost(room);
  if (!mayAnswer) return;
  const song = track?.id ? track : { id: String(item?.trackId || ""), title: item?.title || "", artists: item?.artists || [] };
  if (!song.id) return;
  const query = [song.title, (song.artists || [])[0]].filter(Boolean).join(" ").trim();
  holdUnplayable(itemId, true);
  const opened = findSourceDialog(song, {
    query,
    // The source is attached now, so the song is worth a resolve the back-off
    // would otherwise refuse - here, and on every other page in the room,
    // which the server tells.
    onDone: () => retryItem(itemId),
    // Put away without a source: this member cannot play it either, and the
    // room is free to move on. (After a source was attached the retry has
    // already cleared the failure, and there is nothing to report.)
    onClose: () => holdUnplayable(itemId, false),
  });
  if (opened) asking = { itemId, close: opened.close };
  else holdUnplayable(itemId, false);
});

// The question is about the song that is playing. When the room moves on to the
// next one there is nothing left to answer it about, so it comes down.
subscribe(() => {
  if (!asking) return;
  if (String(currentRoom()?.current?.item?.id || "") === asking.itemId) return;
  asking.close();
  asking = null;
});

/**
 * Open the room being followed, and remember that this is where the tab was
 * left: pressing Rooms again should come back here, not to the list.
 */
function showRoom() {
  state.roomsShowing = "room";
  saveLocal();
  navigate("room");
}

let host = null;
/** The create-room form, built once for a visit to this page and kept in the
 *  document through every redraw: the list under it changes with the room's
 *  every event, and a form rebuilt with it lost what was being typed. */
let createPanel = null;
let listed = [];
let loading = false;
/** Why the last read of the rooms came back empty, when it was a failure:
 *  an empty list and an unreadable one are not the same thing to show. */
let loadError = "";
let unsubscribe = null;
let loadGeneration = 0;

function render(container, params = {}) {
  host = container;
  clear(host);
  createPanel = openPanel();
  if (!unsubscribe) unsubscribe = subscribe(() => scheduleRedraw());
  paint();
  const wanted = params.roomId ? String(params.roomId) : "";
  if (wanted) {
    queueMicrotask(() => {
      // Arriving from an invitation or the player's room chip: already being in
      // the room means just showing it — no second join, no second password.
      const mine = currentRoom();
      if (mine && mine.roomId === wanted) navigate("room");
      else openRoom(wanted);
    });
  }
  loadRooms();
}

function refresh() {
  loadRooms();
}

const scheduleRedraw = scheduleFrame(() => {
  if (host && state.view === "rooms") paint();
});

// --- the list --------------------------------------------------------------

function paint() {
  if (!host) return;
  if (!createPanel) createPanel = openPanel();
  const room = currentRoom();
  // Everything around the form is drawn again; the form itself is never taken
  // out of the document, so a name half typed - and the caret in it - is still
  // there after the room list has changed under it.
  for (const child of [...host.childNodes]) {
    if (child !== createPanel) host.removeChild(child);
  }
  if (createPanel.parentNode !== host) host.appendChild(createPanel);
  if (room) host.insertBefore(followingCard(room), createPanel);
  host.appendChild(
    h(
      "div",
      { class: "card" },
      h(
        "div",
        { class: "rooms-section-header" },
        h("span", { class: "section-title grow", text: "Rooms on this server" }),
        h("button", { class: "btn small", text: "Refresh", title: "Refresh", onclick: () => refresh() })
      ),
      roomList()
    )
  );
}

function openPanel() {
  const name = h("input", { class: "input", placeholder: "New room name" });
  const controls = h(
    "select",
    { class: "input", title: "Who may pause, skip and seek" },
    h("option", { value: "everyone", text: "Everyone controls", selected: true }),
    h("option", { value: "host", text: "Host controls" })
  );
  const mode = h(
    "select",
    { class: "input", title: "Where the people in the room are listening from" },
    h("option", { value: "hybrid", text: "Hybrid", selected: true }),
    h("option", { value: "speaker", text: "One room, one speaker" }),
    h("option", { value: "remote", text: "Everyone on their own device" })
  );
  const password = h("input", {
    class: "input",
    type: "password",
    placeholder: "Password (optional)",
    autocomplete: "new-password",
    title: "Leave empty for a room anyone may join",
  });
  const create = () => createRoom(name, controls, password, mode);

  name.addEventListener("keydown", (event) => {
    if (event.key === "Enter") create();
  });
  password.addEventListener("keydown", (event) => {
    if (event.key === "Enter") create();
  });

  return h(
    "div",
    { class: "card room-create-panel" },
    h(
      "div",
      { class: "form-row" },
      field("room-name", "Room", name),
      field("room-controls", "Controls", controls, { flex: "0 0 180px" }),
      field("room-mode", "Listening", mode, { flex: "0 0 230px" }),
      field("room-password", "Password", password),
      h("button", { class: "btn suggested", text: "Create", onclick: create })
    )
  );
}

/** A labelled form field: the label points at the input. */
function field(id, label, input, style = null) {
  input.id = id;
  return h("div", { class: "field", style }, h("label", { for: id, text: label }), input);
}

function followingCard(room) {
  return h(
    "div",
    { class: "card row" },
    h(
      "div",
      { class: "grow" },
      h("div", { class: "title", text: room.name || "Room" }),
      h("div", { class: "subtitle", text: `following · ${room.memberCount} listening` })
    ),
    h("button", { class: "btn", text: "Open", onclick: () => showRoom() }),
    h("button", { class: "btn destructive", text: "Leave", onclick: () => leave(room.roomId) })
  );
}

function roomList() {
  if (loading && !listed.length) return loadingState("Loading rooms…");
  if (!listed.length) {
    // A list nobody could read is not a server with no rooms on it: the one
    // that failed says so, and offers the ask again.
    if (loadError) {
      return h(
        "div",
        { class: "empty rooms-empty" },
        h("span", { class: "icon" }, icon("room", 38)),
        h("span", { class: "title", text: "The rooms could not be listed" }),
        h("span", { text: loadError }),
        h("button", { class: "btn suggested", text: "Try again", onclick: () => loadRooms() })
      );
    }
    return h(
      "div",
      { class: "empty rooms-empty" },
      h("span", { class: "icon" }, icon("room", 38)),
      h("span", { class: "title", text: "No rooms yet" }),
      h("span", { text: "Create one above, or wait for someone else to open one." })
    );
  }

  const mine = currentRoom();
  const list = h("div", { class: "list" });
  for (const room of listed) {
    const following = mine && mine.roomId === room.id;
    list.appendChild(
      h(
        "div",
        { class: "row clickable", onclick: () => (following ? showRoom() : openRoom(room.id)) },
        h(
          "div",
          { class: "grow" },
          h("div", { class: "title", text: `${room.name} (${room.memberCount ?? (room.members || []).length})` }),
          h("div", { class: "subtitle", text: (following ? "following · " : "") + describeRoom(room) })
        ),
        room.hasPassword ? h("span", { class: "tag", text: "password" }) : null,
        h("button", {
          class: following ? "btn destructive small" : "btn small",
          text: following ? "Leave" : "Join",
          title: `${following ? "Leave" : "Join"} “${room.name}”`,
          onclick: (event) => {
            event.stopPropagation();
            if (following) leave(room.id);
            else openRoom(room.id);
          },
        })
      )
    );
  }
  return list;
}

/** One line about a room, for the list. */
function describeRoom(room) {
  const parts = [`${room.memberCount ?? (room.members || []).length} listening`];
  const current = room.current;
  if (current && current.item) {
    parts.push(current.started ? `playing ${current.item.title}` : `up next ${current.item.title}`);
  } else if ((room.masterQueue || []).length) parts.push(`${room.masterQueue.length} queued`);
  if (room.controls === "everyone") parts.push("everyone controls");
  return parts.join(" · ");
}

// --- data ------------------------------------------------------------------

async function loadRooms() {
  const client = currentClient();
  const mine = ++loadGeneration;
  loadError = "";
  if (!client) {
    listed = [];
    paint();
    return;
  }
  loading = true;
  try {
    const next = await client.rooms();
    if (mine !== loadGeneration || !host?.isConnected) return;
    listed = next;
  } catch (error) {
    if (mine !== loadGeneration || !host?.isConnected) return;
    listed = [];
    loadError = error?.message || String(error);
    report(error);
  } finally {
    if (mine === loadGeneration) loading = false;
  }
  if (host && state.view === "rooms" && mine === loadGeneration) paint();
}

// --- actions ---------------------------------------------------------------

function report(error) {
  if (error && error.status === 401) {
    requireLogin();
    return;
  }
  banner(error && error.message ? error.message : String(error), "error");
}

function createRoom(nameInput, controlsSelect, passwordInput, modeSelect = null) {
  const client = currentClient();
  const name = nameInput.value.trim();
  if (!client) {
    banner("choose a server first", "error");
    return;
  }
  if (!name) {
    banner("a room needs a name", "error");
    return;
  }
  const controls = controlsSelect.value === "everyone" ? "everyone" : "host";
  const password = passwordInput.value;
  nameInput.value = "";
  passwordInput.value = "";
  Promise.resolve()
    .then(async () => {
      const payload = await client.createRoom(name, controls, password, modeSelect ? modeSelect.value : "");
      const room = payload?.room || {};
      await join(room.id || "", password, room.name || name);
      loadRooms();
    })
    .catch(report);
}

/** Open a room by id: the notification bell lands here. */
async function openRoom(roomId) {
  const client = currentClient();
  if (!client) return;
  try {
    const room = await client.room(roomId);
    if (room.hasPassword) askPassword(room, {});
    else await join(roomId, "", room.name);
  } catch (error) {
    report(error);
  }
}

/** Ask for the room's password, and say why the last one was wrong. */
function askPassword(room, { password = "", error = "" } = {}) {
  const input = h("input", {
    class: "input",
    type: "password",
    placeholder: "Password",
    "aria-label": "Password",
    value: password,
    autocomplete: "current-password",
  });
  // One way in for the button and for Enter, and it closes this dialog itself
  // either way it ends: Enter used to join and leave the question on screen,
  // and a wrong password put a second dialog on top of the first. `false` is
  // what tells the dialog's own button not to close it a second time.
  let opened = null;
  let joining = false;
  const submit = async () => {
    if (joining) return false;
    joining = true;
    try {
      await join(room.id, input.value, room.name);
      opened?.close();
    } catch (failure) {
      opened?.close();
      askPassword(room, { password: input.value, error: failure.message || "could not join" });
    }
    return false;
  };
  input.addEventListener("keydown", (event) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    submit();
  });
  opened = dialog({
    title: `Join “${room.name}”`,
    body: h(
      "div",
      { class: "field" },
      h("p", { text: "This room has a password." }),
      input,
      error ? h("span", { class: "dialog-error", role: "alert", text: error }) : null
    ),
    actions: [{ label: "Cancel" }, { label: "Join", class: "suggested", onClick: submit }],
    onOpen: () => input.focus(),
  });
}

/**
 * Join a room and put the player under its orders: while we are in one,
 * playing a song anywhere queues it for the room instead.
 */
async function join(roomId, password, name) {
  const client = currentClient();
  if (!client) throw new Error("choose a server first");
  // The lock screen's card starts here, inside the tap that joins: a phone lets
  // a page start audio only in answer to one (see player.holdForRoom).
  player.holdForRoom(name);
  let room;
  try {
    room = await enterRoom({
      client,
      roomId,
      password,
      onLeave: () => player.clearRoom(),
    });
  } catch (error) {
    player.cancelRoomHold();
    throw error;
  }
  // The player's room - and its transport hooks - are set by the room module
  // itself, so that a reload which restores a room gets them too.
  toast(`joined ${room.name || name}`);
  showRoom();
  return room;
}

async function leave(roomId) {
  const client = currentClient();
  if (!client) return;
  const mine = currentRoom();
  // Listening somewhere else as well: leave here only, or everywhere?
  let where = "everywhere";
  if (mine && mine.roomId === roomId) {
    where = await askWhereToLeave(client, mine);
    if (!where) return;
  }
  let left = false;
  try {
    await leaveRoom({ client, roomId, everywhere: where === "everywhere" });
    left = true;
  } catch (error) {
    // The same rule as the room page's own Leave: this page is out of the room
    // either way, and a "left the room" over a call that failed is a lie.
    report(error);
  }
  if (left && mine && mine.roomId === roomId) toast(`left ${mine.name || "the room"}`);
  loadRooms();
}

registerView({
  // People are what this shows, so it re-reads them on the notification tick.
  live: true,
  id: "rooms",
  title: "Rooms",
  icon: "home",
  order: 70,
  render,
  refresh,
  // The tab opens the room being followed unless the list is where it was left,
  // and it stays lit while that room is on screen.
  to: roomsTabTarget,
  also: ["room"],
});
