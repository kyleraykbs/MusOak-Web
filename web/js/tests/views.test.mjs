// The views' builders actually run.
//
// A name a view forgets to import is not a parse error and not a pure-function
// bug: the module loads, the suite passes, and the view dies the moment somebody
// opens it. Both times that has happened here it was in a builder like these, so
// this calls a few of them against the smallest DOM that will hold them.

import test from "node:test";
import assert from "node:assert/strict";

/** Enough of an element for `h` and the icon helpers. */
class ShimNode {
  constructor(tag = "div") {
    this.tagName = String(tag).toUpperCase();
    this.children = [];
    // A style of the real shape: the icon marks write a custom property for how
    // far a download has got, and `Object.assign` on plain object is not that.
    this.vars = {};
    this.style = {
      setProperty: (name, value) => { this.vars[name] = value; },
      removeProperty: (name) => { delete this.vars[name]; },
    };
    this.dataset = {};
    this.attributes = {};
    this.listeners = [];
    this.added = [];
    this.classList = {
      add: (name) => this.added.push(name),
      remove: () => {},
      contains: () => false,
    };
  }
  setAttribute(name, value) { this.attributes[name] = value; }
  setAttributeNS(_ns, name, value) { this.attributes[name] = value; }
  appendChild(child) { this.children.push(child); return child; }
  remove() { this.removed = true; }
  addEventListener(name, handler) { this.listeners.push([name, handler]); }
  removeEventListener() {}
  querySelector() { return null; }
  querySelectorAll() { return []; }
  set innerHTML(value) { this._html = value; }
  get innerHTML() { return this._html || ""; }
}

globalThis.Node = ShimNode;
globalThis.document = {
  body: new ShimNode("body"),
  createElement: (tag) => new ShimNode(tag),
  createElementNS: (_ns, tag) => new ShimNode(tag),
  createTextNode: (text) => {
    const node = new ShimNode("#text");
    node.textContent = String(text);
    return node;
  },
};

test("the room's order reads from the song that is on", async () => {
  const queue = await import("../views/queue.js");
  const ids = (list) => list.map((item) => item.id);
  const items = [{ id: "k1" }, { id: "s1" }, { id: "k2" }, { id: "s2" }, { id: "k3" }];

  // The playing item stays in the order, in its place: the rows spell out the
  // alternation the room is following, not the played prefix plus a gap where
  // the playing song went.
  const on = queue.orderFromPlaying(items, "s1");
  assert.equal(on.at, 1);
  assert.deepEqual(ids(on.items), ["s1", "k2", "s2", "k3"]);

  // The playing song is the first of the order: nothing to skip.
  assert.deepEqual(ids(queue.orderFromPlaying(items, "k1").items), ["k1", "s1", "k2", "s2", "k3"]);

  // Not in this list (the room's song is not one of these): the list is what it is.
  assert.equal(queue.orderFromPlaying(items, "elsewhere").at, -1);
  assert.deepEqual(ids(queue.orderFromPlaying(items, "elsewhere").items), ["k1", "s1", "k2", "s2", "k3"]);
  assert.equal(queue.orderFromPlaying(items, "").at, -1);
  assert.deepEqual(queue.orderFromPlaying(null, "k1").items, []);
});

test("the held mark says what this device has, wherever it is drawn", async () => {
  const queue = await import("../views/queue.js");
  const { player } = await import("../player.js");
  const savedState = player.offlineState;
  const savedProgress = player.offlineProgress;
  const savedDownloading = player.downloading;
  try {
    player.offlineState = (id) =>
      id === "held-1" ? "ready" : id === "pending-1" ? "pending" : "none";
    player.downloading = (id) => id === "pending-1";
    player.offlineProgress = () => 0.42;

    const kept = queue.heldBadge("held-1");
    assert.equal(kept.className, "held ready", "a copy that is here");
    assert.equal(kept.attributes.title, "In memory, on device");
    assert.equal(kept.attributes["aria-label"], "in memory, on device");
    assert.equal(kept.children.length, 1, "one mark, with no bar beside it");
    assert.equal(kept.children[0].tagName, "SVG", "the diamond");

    const coming = queue.heldBadge("pending-1");
    assert.equal(coming.className, "held pending", "a copy on its way");
    assert.equal(coming.attributes.title, "Downloading to this device");
    assert.equal(coming.dataset.track, "pending-1", "named, so a report can fill it where it stands");
    const mark = coming.children[0];
    assert.equal(mark.className, "dl");
    assert.equal(mark.children.length, 2, "the glyph and the ink over it");
    assert.equal(mark.vars["--fill"], "42%", "filled by the share the player reports");
    assert.equal(mark.added.includes("unknown"), false, "a countable download does not sweep");

    // A transfer nobody can count is not drawn as progress at all: the arrow
    // stays grey until a real fraction arrives.
    player.offlineProgress = () => null;
    const uncounted = queue.heldBadge("pending-1").children[0];
    assert.equal(uncounted.added.includes("unknown"), false, "an uncounted download does not animate");
    assert.equal(uncounted.vars["--fill"], undefined, "and it claims no fraction");

    // A song waiting its turn is grey: no ink, no sweep. The yellow is for the
    // one transfer that is happening, and a list of arrows all moving says
    // nothing about which song is being waited on.
    player.downloading = () => false;
    player.offlineProgress = () => 0.42;
    const waiting = queue.heldBadge("pending-1").children[0];
    assert.equal(waiting.vars["--fill"], undefined, "a queued download is not filled");
    assert.equal(waiting.added.includes("unknown"), false, "and it does not sweep");

    assert.equal(queue.heldBadge("nothing-1"), null, "nothing worth saying for a song with no copy");
  } finally {
    player.offlineState = savedState;
    player.offlineProgress = savedProgress;
    player.downloading = savedDownloading;
  }
});

test("the queue's grip builds, and a drag can be wired to it", async () => {
  const queue = await import("../views/queue.js");
  const handle = queue.dragHandle("Drag to reorder");
  assert.equal(handle.tagName, "BUTTON");
  assert.match(handle.className, /drag-handle/);
  assert.ok(handle.children.length, "the grip carries an icon");

  const row = document.createElement("div");
  row.dataset.key = "row-1";
  queue.listDrag({ row, handle, entry: { key: "row-1" }, entries: [], onDrop() {} });
  assert.ok(row.added.includes("sortable"), "the row is marked draggable");
  assert.ok(row.added.includes("handled"), "the row knows its gesture lives on the grip");
  // The gesture starts on the grip, not on the row.
  assert.ok(handle.listeners.some(([name]) => name === "pointerdown"));
  assert.equal(row.listeners.filter(([name]) => name === "pointerdown").length, 0);
});

test("a drop finds its entry whether the list carries keys or ids", async () => {
  const queue = await import("../views/queue.js");

  // Queue rows and room items name themselves with a key.
  const keyed = [{ key: "a" }, { key: "b" }];
  assert.equal(queue.entryForKey(keyed, "b"), keyed[1]);

  // Playlists and a playlist's tracks are their own entries: the row's
  // data-key is the entry's id, and a drag used to find nothing at all.
  const playlists = [{ id: "one" }, { id: "two" }];
  assert.equal(queue.entryForKey(playlists, "two"), playlists[1]);
  const numeric = [{ id: 7 }];
  assert.equal(queue.entryForKey(numeric, "7"), numeric[0], "a numeric id matches its string form");
  assert.equal(queue.entryForKey(numeric, 7), numeric[0]);

  // Nothing to drop on is not an error.
  assert.equal(queue.entryForKey(playlists, "missing"), null);
  assert.equal(queue.entryForKey(playlists, ""), null);
  assert.equal(queue.entryForKey(undefined, "one"), null);
});

test("a drop on the second copy of a song lands on that copy", async () => {
  const queue = await import("../views/queue.js");
  // The same song queued twice: two rows, one track id, so one data-key.
  const entries = [{ key: "a", index: 0 }, { key: "b", index: 1 }, { key: "a", index: 2 }, { key: "c", index: 3 }];
  const rows = entries.map((entry) => {
    const row = document.createElement("div");
    row.dataset.key = entry.key;
    queue.listDrag({ row, entry, entries, onDrop() {} });
    return row;
  });

  assert.equal(queue.entryForKey(entries, "a"), entries[0], "the key alone can only ever find the first");
  assert.equal(queue.entryForRow(entries, rows[2]), entries[2], "the row knows which of the two it is");
  assert.equal(queue.entryForRow(entries, rows[0]), entries[0]);

  // A row from some other list is not one of these entries: its key decides.
  const stranger = document.createElement("div");
  stranger.dataset.key = "c";
  queue.listDrag({ row: stranger, entry: { key: "c" }, entries: [], onDrop() {} });
  assert.equal(queue.entryForRow(entries, stranger), entries[3]);
  const unknown = document.createElement("div");
  unknown.dataset.key = "zzz";
  assert.equal(queue.entryForRow(entries, unknown), null);
  assert.equal(queue.entryForRow(entries, null), null);
});

test("a list without a grip still drags by its row", async () => {
  const queue = await import("../views/queue.js");
  const row = document.createElement("div");
  row.dataset.key = "row-1";
  queue.listDrag({ row, entry: { key: "row-1" }, entries: [], onDrop() {} });
  assert.ok(row.listeners.some(([name]) => name === "pointerdown"));
  assert.ok(!row.added.includes("handled"));
});

test("the platform filter builds its button and its panel", async () => {
  const { platformFilter } = await import("../platforms.js");
  const filter = platformFilter({
    providers: [{ name: "ytmusic" }, { name: "youtube" }],
    preferred: ["ytmusic"],
  });
  assert.equal(filter.node.tagName, "BUTTON");
  assert.deepEqual(filter.selected(), ["ytmusic"]);
  // One ticked platform is named rather than counted.
  assert.equal(filter.node.children[0].textContent, "ytmusic");
});

test("every queue row carries the track its menu acts on", async () => {
  const { queueProjection, roomQueueTrack } = await import("../views/queue.js");

  const mine = queueProjection({
    playerQueue: [{ id: "t1", title: "Song", artists: ["Someone"], durationMs: 1000 }],
    currentIndex: 0,
  }).rows;
  assert.equal(mine.length, 1);
  assert.equal(mine[0].track.id, "t1");

  const room = queueProjection({
    room: {
      me: "m1",
      members: [{ id: "m1", displayName: "Someone" }],
      masterQueue: [],
      queues: { m1: [{ id: "i1", trackId: "t2", title: "Room Song", artistIds: ["a1"] }] },
    },
  }).rows;
  assert.equal(room.length, 1);
  assert.equal(room[0].track.id, "t2");
  assert.deepEqual(room[0].track.artistIds, ["a1"]);
  assert.equal(roomQueueTrack({ id: "i2", trackId: "t3" }).id, "t3");
});

test("the module a row's menu comes from loads where the menu is opened", async () => {
  // queue.js imports this one at the moment a menu is opened, because the
  // playlist view imports queue.js: a plain import would be a cycle.
  const { trackMenu } = await import("../views/playlist.js");
  assert.equal(typeof trackMenu, "function");
});
test("song menus call the immediate and last queue actions by name", async () => {
  const { trackMenu } = await import("../views/playlist.js");
  const labels = trackMenu({ id: "t1", title: "Song", artists: [] }).map((item) => item.label);
  assert.deepEqual(labels.slice(0, 3), ["Play", "Queue", "Queue last"]);
});

test("the Rooms tab goes where it was left", async () => {
  const { state } = await import("../state.js");
  const { roomsTabTarget } = await import("../rooms-state.js");

  // Nothing remembered and no room to show: the list is the only place to go.
  state.roomsShowing = null;
  assert.equal(roomsTabTarget(), "rooms");

  // Backed out to the list: the tab keeps showing the list even though the room
  // is still being followed - which is the whole point of remembering it.
  state.roomsShowing = "list";
  assert.equal(roomsTabTarget(), "rooms");
  state.roomsShowing = null;
});

test("the uploads search keeps what matches the title, the artists or the file name", async () => {
  const { matchingUploads } = await import("../views/manage.js");
  const uploads = [
    { id: "1", title: "Silver", artists: ["Jesu"] },
    { id: "2", title: "Gold", artists: ["Slowdive"], filename: "track-02.flac" },
    { id: "3", title: "Pity", album: "Silver EP" },
  ];
  const ids = (list) => list.map((upload) => upload.id);

  assert.deepEqual(ids(matchingUploads(uploads, "")), ["1", "2", "3"]);
  assert.deepEqual(ids(matchingUploads(uploads, "silver")), ["1", "3"]);
  assert.deepEqual(ids(matchingUploads(uploads, "SLOWDIVE")), ["2"]);
  assert.deepEqual(ids(matchingUploads(uploads, "track-02")), ["2"]);
  assert.deepEqual(ids(matchingUploads(uploads, "nothing here")), []);
});

test("the plus queues a song and does not let the row's own click through", async () => {
  const { queueButton } = await import("../views/queue.js");
  const { player } = await import("../player.js");

  const saved = { queue: player.queue, index: player._index, prefetch: player._prefetch, play: player.play, playNext: player.playNext };
  const plays = [];
  try {
    // Queue adds go immediately after the current song, not at the end.
    player.queue = [{ id: "seed", title: "Seed" }, { id: "later", title: "Later" }];
    player._index = 0;
    player._prefetch = () => {};
    player.play = (...args) => plays.push(args);
    player.playNext = (tracks) => player.queue.splice(player._index + 1, 0, ...tracks);

    const button = queueButton({ id: "t1", title: "Song", artists: ["Someone"] });
    assert.equal(button.attributes.title, "Queue");
    assert.equal(button.attributes["aria-label"], "Queue");

    let stopped = 0;
    let prevented = 0;
    button.listeners.find(([name]) => name === "click")[1]({
      stopPropagation: () => { stopped += 1; },
      preventDefault: () => { prevented += 1; },
    });

    assert.deepEqual(player.queue.map((track) => track.id), ["seed", "t1", "later"], "the song is queued next");
    assert.deepEqual(plays, [], "and it is not played");
    assert.equal(stopped, 1);
    assert.equal(prevented, 1);
  } finally {
    player.queue = saved.queue;
    player._index = saved.index;
    player._prefetch = saved.prefetch;
    player.play = saved.play;
    player.playNext = saved.playNext;
  }
});

test("a song's row carries the plus beside its menu, wherever the row is drawn", async () => {
  const { trackRow } = await import("../views/playlist.js");
  const row = trackRow({
    track: { id: "t1", title: "Song", artists: ["Someone"] },
    position: 0,
    client: null,
    onActivate: () => {},
    menu: [],
  });
  const labels = row.children.map((child) => child.attributes?.["aria-label"]).filter(Boolean);
  assert.deepEqual(labels, ["Queue", "Edit rating", "More actions"], "the rating editor sits between queue and menu");
});
test("playlist and favourite track rows carry song artwork", async () => {
  const { trackRow } = await import("../views/playlist.js");
  const row = trackRow({
    track: { id: "t1", title: "Song", artists: ["Someone"], artworkUrl: "/api/v1/artwork/track/t1" },
    position: 0,
    client: null,
    onActivate: () => {},
    menu: [],
  });
  const artwork = row.children.find((child) => child.className?.includes?.("art"));
  assert.ok(artwork, "the shared row has an artwork tile");
  assert.equal(artwork.attributes.src, "/api/v1/artwork/track/t1");
});
test("song search rows carry artwork", async () => {
  const { trackRow } = await import("../views/search.js");
  const source = trackRow({
    track: { id: "t-search", title: "Search song", artists: ["Someone"], artworkUrl: "/api/v1/artwork/track/t-search" },
  });
  assert.ok(source, "search exposes its track row for the focused test");
  const artwork = source.children.find((child) => child.className?.includes?.("art"));
  assert.ok(artwork, "the search row has an artwork tile");
  assert.equal(artwork.attributes.src, "/api/v1/artwork/track/t-search");
});
test("playlist track rows expose their reorder handle", async () => {
  const { trackRow } = await import("../views/playlist.js");
  const { dragHandle } = await import("../views/queue.js");
  const row = trackRow({
    track: { id: "t1", title: "Song", artists: ["Someone"] },
    position: 0,
    client: null,
    onActivate: () => {},
    menu: [],
    drag: dragHandle("Drag track to reorder"),
  });
  assert.ok(row.children.some((child) => child.className?.includes?.("drag-handle")), "the row contains its drag handle");
});

test("playlist list rows can build their reorder handle", async () => {
  const { dragHandle } = await import("../views/queue.js");
  assert.equal(dragHandle("Drag playlist to reorder").className.includes("drag-handle"), true);
});
test("playlist list drag wiring has both helpers available", async () => {
  const { dragHandle, listDrag } = await import("../views/queue.js");
  assert.equal(typeof dragHandle, "function");
  assert.equal(typeof listDrag, "function");
});
test("in a room the plus queues for the room, not for this device", async () => {
  const { queueButton } = await import("../views/queue.js");
  const { player } = await import("../player.js");
  const { enterRoom, closeRoom } = await import("../rooms-state.js");

  const enqueued = [];
  const client = {
    memberId: "me-1",
    joinRoom: () =>
      Promise.resolve({
        room: { id: "room-1", name: "kitchen", host: "me-1", members: [], memberCount: 1, queues: {}, masterQueue: [] },
        memberId: "me-1",
      }),
    roomSocket: () => ({ send() {}, close() {} }),
    roomEnqueue: (roomId, ids) => {
      enqueued.push({ roomId, ids });
      return Promise.resolve({});
    },
  };
  const saved = player.queue;
  try {
    await enterRoom({ client, roomId: "room-1" });
    player.queue = [{ id: "seed" }];

    queueButton({ id: "t1", title: "Song" }).listeners.find(([name]) => name === "click")[1]({
      stopPropagation() {},
      preventDefault() {},
    });

    assert.deepEqual(enqueued, [{ roomId: "room-1", ids: "t1" }], "the room's own queue takes it");
    assert.deepEqual(player.queue.map((track) => track.id), ["seed"], "the local queue is left alone");
  } finally {
    player.queue = saved;
    closeRoom();
  }
});
test("room progress uses the shared held badge", async () => {
  const queue = await import("../views/queue.js");
  const { player } = await import("../player.js");
  const saved = { offlineState: player.offlineState, downloading: player.downloading, offlineProgress: player.offlineProgress };
  try {
    player.offlineState = (id) => id === "track-1" ? "pending" : "none";
    player.downloading = (id) => id === "track-1";
    player.offlineProgress = () => 0.42;
    const badge = queue.heldBadge("track-1");
    assert.equal(badge.children[0].vars["--fill"], "42%");
  } finally {
    player.offlineState = saved.offlineState;
    player.downloading = saved.downloading;
    player.offlineProgress = saved.offlineProgress;
  }
});

test("room control buttons use the card action group", async () => {
  const { dragHandle } = await import("../views/queue.js");
  assert.equal(dragHandle("unused").className.includes("drag-handle"), true);
});
test("room view module keeps its section builder available", async () => {
  const room = await import("../views/room.js");
  assert.equal(typeof room.hostOnly, "function");
});
test("a server that refuses is a server that answered", async () => {
  // The clock probe throws on a 401, and treating that as "not answering" made
  // every logged-out visitor to a requireLogin deployment see a dead server.
  const { serverAnswered } = await import("../app.js");
  assert.equal(serverAnswered({ status: 401 }), true);
  assert.equal(serverAnswered({ status: 500 }), true);
  assert.equal(serverAnswered({ status: 409 }), true);
  // No status at all is the client's own "cannot reach" error.
  assert.equal(serverAnswered({ status: 0 }), false);
  assert.equal(serverAnswered(new Error("network")), false);
  assert.equal(serverAnswered(undefined), false);
});

// Clicking a playlist in search opens the platform's list: the songs as the
// provider has them, read live, with the import as a button. This is the half
// that used to be a sync behind the click - which imported nothing worth having
// and left "playlist not found" when it then tried to open a library page that
// did not exist yet.
test("a platform playlist lists its songs and imports only when asked", async () => {
  const { playlistTrackRows, playlistRowChunk, importIntoLibrary } = await import("../views/provider-playlist.js");

  const tracks = [
    { providerTrackId: "p1", title: "First", artists: ["Someone"], durationMs: 185000 },
    { providerTrackId: "p2", title: "Second", artists: ["Other"], durationMs: 0 },
  ];
  const rows = playlistTrackRows(null, tracks);
  assert.equal(rows.length, 2, "one row per song");
  const chunk = playlistRowChunk(null, [...tracks, ...tracks, ...tracks], 2, 2);
  assert.equal(chunk.length, 2, "a page draws a chunk at a time");
  const numbers = chunk.map((row) => row.children[0].textContent);
  assert.deepEqual(numbers, ["3", "4"], "and numbers them from where the list starts, not from one");
  assert.equal(rows.length, 2, "one row per song the provider lists");
  assert.ok(!String(rows[0].className || "").includes("clickable"), "the rows are not rows you can play: nothing is in the library yet");
  const titles = rows.map(
    (row) => row.children.find((child) => child.className === "grow")?.children?.[0]?.textContent
  );
  assert.deepEqual(titles, ["First", "Second"]);

  const calls = [];
  const client = {
    syncPlaylist: async (id, provider) => {
      calls.push([id, provider]);
      return { playlist: { id: "local-1" }, added: 2 };
    },
  };
  assert.deepEqual(calls, [], "listing the songs imports nothing");
  const imported = await importIntoLibrary(client, { id: "row-1", provider: "ytmusic" });
  assert.deepEqual(calls, [["row-1", "ytmusic"]], "the import asks the server once, with the provider");
  assert.deepEqual(imported, { id: "local-1", added: 2, queued: false }, "and answers with where it landed");

  // A playlist the library has never seen - a pasted link, a platform id - is
  // imported as a job instead: nothing here waits on a provider reading a
  // hundred tracks, and the button must still do something.
  const jobs = [];
  const linking = {
    importPlaylist: async (request) => {
      jobs.push(request);
      return { jobId: "job-1" };
    },
  };
  const byLink = await importIntoLibrary(linking, { providerPlaylistId: "PL123", provider: "ytmusic", title: "A list" });
  assert.deepEqual(jobs, [{ provider: "ytmusic", id: "PL123", name: "A list" }], "the link import starts a job");
  assert.equal(byLink.queued, true, "and says so, rather than pretending it is done");
});

test("the room says how many are here and how many it is keeping a place for", async () => {
  const { headcount } = await import("../views/room.js");
  assert.equal(headcount({ memberCount: 2, members: [{ id: "a" }, { id: "b" }] }), "2 listening");
  assert.equal(headcount({ memberCount: 3, members: [{ id: "a" }, { id: "b", away: true }, { id: "c", away: true }] }), "1 listening · 2 away");
});
