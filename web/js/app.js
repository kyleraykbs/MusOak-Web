// The application shell: one backend at a time, one view at a time, and the
// pieces that belong to every view (server picker, login, bell, player).
//
// Views never touch this file's internals: they register themselves and build
// into the container they are handed.

import { favouriteChoice, paintStars } from "./stars.js";
import {
  h, clear, mount, render, dialog, popover, confirm, prompt, toast, fmtAgo, icon, iconOr, iconButton, artworkImage,
} from "./dom.js";
import {
  state, on, emit, loadLocal, saveLocal, sessionFor, session, updateSession,
  isSignedIn, setServer, rememberServer, knownServers, serverLabel, serverId, forgetServer, forgetRoom, renameServer as setServerName, iconVersion, userIdOf,
} from "./state.js";
import { Client, isTimeout, randomId } from "./client.js";
import { subscribeImports, importSummary, importJob, importJobs, importReviewLeft, dismissImport } from "./imports.js";
import { linkedItem } from "./links.js";
import { forgetPlatforms } from "./platforms.js";
import { enterRoom, rejoinRoom, roomsTabTarget } from "./rooms-state.js";

const views = new Map();
let client = null;
let playerModule = null;
/** The player's module, once it has been imported; boot's restores wait on it. */
let playerReady = null;
let booted = false;
let layout = null;
let notifyTimer = 0;
let reachabilityTimer = 0;
/** Friend requests waiting on an answer, for the Friends tab's badge. */
let friendRequestCount = 0;
const routeScroll = new Map();
const VIEW_MODULES = [
  "./views/search.js",
  "./views/catalog.js",
  "./views/playlists.js",
  "./views/playlist.js",
  "./views/provider-playlist.js",
  "./views/favourites.js",
  "./views/history.js",
  "./views/queue.js",
  "./views/import.js",
  "./views/manage.js",
  "./views/friends.js",
  "./views/rooms.js",
  "./views/account.js",
];

// --- what views use --------------------------------------------------------

/** A view: {id, title, icon?, order, hidden?, render(container, params), refresh?} */
export function registerView(view) {
  views.set(view.id, view);
  if (booted) renderNav();
}

export function currentClient() {
  return client;
}

export function currentUser() {
  return state.user;
}
function routeScrollKey(view = state.view, params = state.viewParams) {
  return `${view}:${JSON.stringify(params || {})}`;
}

// How many of this tab's history entries behind the one on screen are the
// app's own, kept in each entry so a reload or a forward/back lands knowing it.
// `history.length` cannot answer that: it counts whatever the tab showed before
// it ever came here, which is how pressing the app's back button a few times
// too many walked the tab off the site. `backsPending` is the presses whose
// `popstate` has not arrived yet - a back is not instant, and the depth on the
// entry is still the old one while a second and third press land.
let routeDepth = 0;
let backsPending = 0;

function routeState() {
  return { view: state.view, params: state.viewParams || {}, depth: routeDepth };
}

function syncBrowserRoute({ replace = false } = {}) {
  if (typeof history === "undefined") return;
  const current = history.state;
  if (!replace && current?.view === state.view && JSON.stringify(current.params || {}) === JSON.stringify(state.viewParams || {})) return;
  if (!replace) routeDepth += 1;
  const method = replace ? "replaceState" : "pushState";
  history[method](routeState(), "", location.href);
}

/** Whether the app's back button has anything of the app's to go back to. */
export function canGoBack() {
  return routeDepth - backsPending > 0;
}

/**
 * The app's own back button: back through the pages of the app, and no further.
 *
 * With nothing of the app's behind this entry it goes to the first page instead
 * of leaving - in place, so pressing it again there does nothing rather than
 * bouncing between the two.
 */
export function goBack(home = "search") {
  if (typeof history === "undefined") return;
  if (canGoBack()) {
    backsPending += 1;
    history.back();
    return;
  }
  // Presses still on their way will land on the app's first entry; this one is
  // one too many, and is dropped rather than sent after them.
  if (backsPending > 0) return;
  if (state.view !== home && views.has(home)) navigate(home, {}, { replace: true });
}

function applyBrowserRoute(route) {
  const id = route?.view;
  if (!views.has(id)) return false;
  state.view = id;
  state.viewParams = route.params && typeof route.params === "object" ? route.params : {};
  saveLocal();
  renderContent();
  renderNav();
  return true;
}
function saveContentScroll() {
  if (layout?.content && state.view) routeScroll.set(routeScrollKey(), layout.content.scrollTop);
}

export function navigate(id, params = {}, { replace = false } = {}) {
  saveContentScroll();
  const view = views.get(id);
  if (!view) {
    banner(`no such view: ${id}`, "error");
    return;
  }
  state.view = id;
  state.viewParams = params;
  saveLocal();
  syncBrowserRoute({ replace });
  renderContent();
  renderNav();
}

export function refreshCurrent() {
  views.get(state.view)?.refresh?.();
}

/**
 * Whether the view on screen is one that shows other people.
 *
 * Those are the ones worth re-reading on the notification tick: a face or a
 * name changing somewhere else should reach the page you are looking at, and
 * this is the only clock the app has. A view that does not say so is left
 * alone - re-running a search every thirty seconds would be a provider round
 * trip nobody asked for.
 */
function currentViewIsLive() {
  return Boolean(views.get(state.view)?.live);
}

/** How long a banner stays before it takes itself away.
 *
 * The GTK client does the same (ten seconds there): a message that never leaves
 * is one people learn to ignore. The dismiss button is still there for anyone
 * who wants it gone sooner.
 */
const BANNER_MS = 5000;
let bannerTimer = 0;

/** A line across the top of the app, for things worth saying and moving on. */
export function banner(message, kind = "") {
  if (!layout) return;
  const slot = layout.bannerSlot;
  const dismiss = () => {
    if (bannerTimer) {
      clearTimeout(bannerTimer);
      bannerTimer = 0;
    }
    clear(slot);
  };

  if (bannerTimer) {
    clearTimeout(bannerTimer);
    bannerTimer = 0;
  }
  clear(slot);
  if (!message) return;
  slot.appendChild(
    h(
      "div",
      { class: `banner ${kind}`.trim() },
      h("span", { text: message, class: "grow" }),
      h("button", { class: "btn flat small", text: "Dismiss", onclick: dismiss })
    )
  );
  bannerTimer = setTimeout(dismiss, BANNER_MS);
}

export function setUnread(count) {
  state.unread = Number(count) || 0;
  if (layout) renderBell();
}

/** The name of whoever we are listening along to, or null. */
export function setFollowing(name) {
  state.following = name || null;
  emit("following-changed", state.following);
}

export function requireLogin() {
  if (isSignedIn()) return true;
  openLogin();
  return false;
}

/** Whether this browser is on a guest account: signed in as far as the server
 *  is concerned - playlists, favourites, history, rooms - and still somebody
 *  who has not signed up. */
export function isGuest() {
  return Boolean(isSignedIn() && state.user?.guest);
}

// The servers that said they give out no guest accounts (they want a login, or
// are too old to know the call), so each is asked once a page rather than on
// every refresh; and the one ask in flight, so two callers share it.
const guestRefused = new Set();
let guestAsk = null;

/**
 * Get this visitor a guest account on the current server, if it gives them.
 *
 * A visitor with no token could look and listen and nothing else: no
 * playlists, no favourites, no imports, and a room knew them as "web". A guest
 * account is a real one with nothing to sign in with, so all of that works,
 * and signing up or in later carries it over (the server does that from the
 * token the request arrives with).
 */
async function becomeGuest() {
  if (isSignedIn() || !client || !state.server || guestRefused.has(state.server)) return false;
  if (guestAsk) return guestAsk;
  const asked = client;
  const server = state.server;
  guestAsk = (async () => {
    try {
      // The name a room already knew this browser by, when it chose one.
      const known = String(session().memberName || "");
      await asked.guest(known && known !== "web" ? known : "");
      if (!asked.token || client !== asked) return false;
      updateSession({ token: asked.token });
      await syncSessionCookies();
      return true;
    } catch (error) {
      // "No" is an answer and is kept; a busy or unreachable server is asked
      // again next time.
      // A server that wanted its own password has not said no to guests.
      if (!error?.serverPasswordRequired && [401, 403, 404, 405].includes(Number(error?.status))) guestRefused.add(server);
      return false;
    } finally {
      guestAsk = null;
    }
  })();
  return guestAsk;
}

export { on, emit, toast };

// --- boot ------------------------------------------------------------------

export async function boot() {
  loadLocal();
  // Where this tab was, from the tab's own history entry: the stored view is
  // only a name, shared by every tab, and a detail page without its
  // parameters is "that link does not name an album". A reload keeps the
  // entry, so it lands back on the album, artist or playlist it was showing.
  const route = typeof history === "undefined" ? null : history.state;
  if (route && typeof route.view === "string" && route.view) {
    state.view = route.view;
    state.viewParams = route.params && typeof route.params === "object" ? route.params : {};
    routeDepth = Math.max(0, Math.floor(Number(route.depth)) || 0);
  }
  // The deployment's config, from the last run when there is one. Waiting on
  // this round trip before painting is a page that sits empty for as long as
  // the network takes to say something it already said last time - so when the
  // copy in hand will do, the fetch happens behind the page instead of in front
  // of it. A first visit has nothing stored and still waits, which is right:
  // there is nothing to paint without it.
  const known = Array.isArray(state.config?.servers) && state.config.servers.length > 0;
  if (known) void loadConfig();
  else await loadConfig();

  const wanted = state.server || state.config.defaultServer || "";
  if (wanted) setServer(wanted);

  // The shell draws before any view has arrived. The corner, the page and the
  // tab strip are the app; waiting for thirteen module graphs to land before the
  // first pixel is most of what a cold boot spends its time on. The view this
  // load lands on comes in first, so the empty page is short-lived, and
  // registerView redraws the tabs as the rest arrive behind it.
  buildLayout();
  booted = true;
  buildClient();
  renderNav();
  renderContent();
  window.addEventListener("popstate", (event) => {
    backsPending = Math.max(0, backsPending - 1);
    routeDepth = Math.max(0, Math.floor(Number(event.state?.depth)) || 0);
    if (applyBrowserRoute(event.state)) return;
    syncBrowserRoute({ replace: true });
  });

  // Resolves once the landing view is in hand; the rest keep loading behind the
  // paint.
  await loadViews();

  // A reload should land where the user left off, or on the first view.
  if (!state.view || !views.has(state.view)) {
    const first = [...views.values()].filter((view) => !view.hidden).sort((a, b) => (a.order ?? 50) - (b.order ?? 50))[0];
    if (first) state.view = first.id;
    renderNav();
  }
  renderContent();
  syncBrowserRoute({ replace: true });

  if (wanted) {
    // A private server asks for its password before it answers anything else.
    await ensureServerPassword();
    await refreshMe();
    startNotifications();
    await restorePlayback();
    // The room question waits for a person, and nothing below waits for it: a
    // dialog left unanswered used to hold up the shared link, the server's
    // light, the service worker and everything else this function still has to
    // start. The sign-in popup follows the answer so the two do not stack.
    void restoreRoom()
      .catch((error) => console.warn("could not offer the last room", error))
      .then(maybeLoginPopup);
  }

  // A share link names one song, album or artist. It is read after the session
  // is picked up, so the song somebody sent is what the player ends up holding,
  // not the queue this browser had last.
  void openSharedLink();

  // The server's state, from the client's own calls and a slow poll between
  // them: a light that only changes when something asked is a light that lies.
  window.addEventListener("musoak:reachable", (event) => {
    // Every client says whether its own backend answered, and the Import page
    // reads another server through one: that server being down is not this
    // one being down.
    const about = event?.detail?.server;
    if (about && about !== state.server) return;
    markReachable(event?.detail?.ok);
  });
  // What one backend has enabled is not what the next one has.
  on("server-changed", () => forgetPlatforms());
  // The server refused a request for want of its password (it was changed, or
  // never given): ask for it, then pick up where the page was.
  window.addEventListener("musoak:server-password", (event) => {
    if (event?.detail?.server && event.detail.server !== state.server) return;
    if (passwordAsk || gateSignIn) return;
    updateSession({ gate: "" });
    if (client) client.gate = "";
    ensureServerPassword().then(() => {
      if (!session().gate) return;
      refreshMe().then(() => refreshCurrent());
    });
  });
  window.addEventListener("online", () => markReachable(true));
  window.addEventListener("offline", () => markReachable(false));
  window.addEventListener("focus", () => checkServer());
  startReachability();
  checkServer();
  // Last, and never waited on: a worker that cannot register is a slower load,
  // not a broken one.
  startServiceWorker();
  watchVisibility();
}

/** Put the service worker in place.
 *
 * It is what makes a reload instant: the app's own files come from the copy the
 * last load kept, and the network is asked behind them. Which songs it keeps is
 * the offline module's business, not this one's.
 *
 * The path comes from this module's own URL, not from the page: the app is
 * served under a prefix on the real deployment (`/musoak/`), and a bare
 * "sw.js" would resolve against whatever route the page happens to be on. The
 * scope is the directory the app lives in, which is the whole of what the
 * worker should see - and it is only ever registered once.
 */
function startServiceWorker() {
  if (!("serviceWorker" in navigator)) return;
  try {
    const scope = new URL("../", import.meta.url);
    // `type: "module"` is not optional: sw.js imports the cache names and the
    // media key out of offline.js, and a classic worker cannot have an import
    // at its top. Registering it as one fails with a syntax error, and the
    // failure is invisible - the page simply has no worker, every load is a
    // full one, and the offline shell never exists. That mistake hid here for
    // a while: the only other registration lived in offline.js, so the worker
    // appeared only on the loads that happened to import that feature module.
    navigator.serviceWorker.register(new URL("sw.js", scope), { scope, type: "module" }).then(
      (registration) => {
        // Tell the worker what this page is made of: every script and style it
        // loaded, from the browser's own record of the load. Without that the
        // cache only fills with what a later load happens to ask for, and a
        // phone whose network flips mid-load has nothing to fall back to.
        const ready = registration.active || navigator.serviceWorker.controller;
        if (!ready) return;
        const files = performance
          .getEntriesByType("resource")
          .map((entry) => entry.name)
          .filter((name) => /\.(?:js|css)$/.test(new URL(name).pathname));
        ready.postMessage({ type: "shell", urls: [location.href.split("#")[0], ...new Set(files)] });
      },
      () => {
        /* no worker: every load is a full one, exactly as it was before */
      }
    );
  } catch {
    /* a browser without modules, or without a worker: nothing to do */
  }
}

/** How long the deployment is given to say what it offers.
 *
 *  The page cannot be laid out without this answer on a first visit, and the
 *  page itself has already arrived from this same origin - so an answer that
 *  takes longer than this is a request that is hanging, not a slow one. Without
 *  a deadline a proxy that accepts the request and never answers left the first
 *  visit on a blank page for as long as the browser was willing to wait. */
const CONFIG_TIMEOUT_MS = 5000;

/** Ask the deployment what it offers, and take its answer. */
async function loadConfig() {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), CONFIG_TIMEOUT_MS);
  try {
    const response = await fetch("/ui/config", { signal: controller.signal });
    if (!response.ok) throw new Error(`the config request answered ${response.status}`);
    state.config = await response.json();
    for (const entry of state.config.servers || []) rememberServer(entry);
    saveLocal();
  } catch {
    if (state.config?.servers?.length) return; // the stored answer stands
    state.config = { defaultServer: "", loginPopup: false, servers: [], allowCustomServer: true };
  } finally {
    clearTimeout(timer);
  }
}

/** Ask before putting the listener back in the room they were in.
 *
 * Rejoining is an explicit action, and the browser may refuse audio playback
 * without a user gesture. This click is the gesture that lets it play. */
async function restoreRoom() {
  const saved = state.room;
  if (!saved || !saved.roomId || !client) return;
  // A room that is over is not one to ask about: the saved state outlives the
  // room, and "join it again?" for a room that has ended is a question with no
  // good answer - saying yes would only open a new one under the old name.
  if (!(await roomStillUp(saved.roomId))) {
    forgetRoom();
    return;
  }
  if (!(await askJoin("Rejoin your room?", `You were listening in “${saved.name || "a room"}”. Join it again?`))) {
    forgetRoom();
    return;
  }
  // The card starts with the tap that said yes (see player.holdForRoom).
  const { player } = await import("./player.js");
  player.holdForRoom(saved.name || "");
  try {
    await enterRoom({ client, roomId: saved.roomId, password: saved.password || "" });
    // The click that said yes is also the way in, the way joining from the
    // Rooms list is: the page follows the room it just put you in.
    navigate("room");
  } catch (error) {
    player.cancelRoomHold();
    forgetRoom();
    banner(error && error.message ? error.message : "could not rejoin the room you were in", "error");
  }
}

/**
 * Whether the room a reload remembered is still up. Only a "not found" is proof
 * it is gone; anything else - a server that is down, a network that is not there
 * yet - leaves the question worth asking.
 */
async function roomStillUp(roomId) {
  try {
    await client.room(roomId);
    return true;
  } catch (error) {
    return !(error && (error.status === 404 || error.status === 403));
  }
}

/** Ask a yes/no question and resolve with the answer.
 *
 *  Escape and the declining action are both "no", and the promise settles once,
 *  whichever arrives first. Rejoining the room a reload remembers and taking an
 *  invitation from the bell are the same question with different words, so the
 *  shape lives once. */
function askJoin(title, body, { confirm = "Join", cancel = "Not now" } = {}) {
  return new Promise((resolve) => {
    let settled = false;
    const done = (value) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    dialog({
      title,
      body,
      actions: [
        { label: cancel, onClick: () => done(false) },
        { label: confirm, class: "suggested", onClick: () => done(true) },
      ],
      // Escape and a click beside the dialog close it without pressing either
      // button, and both are "no".
      onClose: () => done(false),
    });
  });
}

/** Rooms whose invitation has been announced this session. Keyed by room, not
 *  by notification: two invites to one room are one thing to answer, and a poll
 *  every thirty seconds must not say it again. */
const announcedRooms = new Set();

/**
 * A room invite nobody has seen is worth interrupting for: somebody is waiting
 * on an answer, which a badge on the bell does not convey. Dismissing leaves it
 * in the bell; taking it goes to the room.
 */
async function announceInvites(payload) {
  const invites = (payload?.notifications || []).filter(
    (note) =>
      note.kind === "room-invite" &&
      !note.read &&
      note.roomId &&
      !announcedRooms.has(String(note.roomId))
  );
  if (!invites.length) return;

  // A notification names the room only by id, so the name comes from the rooms
  // list. Not having it is not worth failing an invitation over.
  const names = new Map();
  try {
    const rooms = await client.rooms();
    for (const room of Array.isArray(rooms) ? rooms : rooms?.rooms || []) {
      names.set(String(room.id), room.name);
    }
  } catch {
    /* the invitation still stands without a name */
  }

  for (const note of invites) {
    announcedRooms.add(String(note.roomId));
    const from = note.from?.displayName || note.from?.username || "Someone";
    const room = names.get(String(note.roomId));
    const body = room
      ? `${from} invited you to room \u201c${room}\u201d.`
      : `${from} invited you to a room.`;
    if (await askJoin("Room invite", body, { cancel: "Dismiss" })) {
      navigate("rooms", { roomId: note.roomId });
    }
  }
}

async function loadViews() {
  // The view this load lands on, and only that one, is waited for: a paint with
  // something in it beats a paint with the whole registry in it. The rest of the
  // tabs are asked for behind that paint, and registerView redraws the nav as
  // each of them arrives.
  const landing = landingView();
  await importView(landing);
  const rest = VIEW_MODULES.filter((path) => path !== landing);
  void Promise.allSettled(rest.map((path) => importView(path)));
}

/** The module for the view a reload lands on: its own module when it has one,
 *  the module that registers it when it lives with another, and the first there
 *  is when the view it was left on is gone. Everything else arrives behind it. */
function landingView() {
  const own = `./views/${state.view}.js`;
  if (VIEW_MODULES.includes(own)) return own;
  // A view whose module does not carry its name: the room is registered by the
  // Rooms module, and an artist or an album page by the catalog. A reload on
  // one of those has to ask for that module first, or it lands on nothing.
  const owner = {
    room: "./views/rooms.js",
    artist: "./views/catalog.js",
    album: "./views/catalog.js",
    providerPlaylist: "./views/provider-playlist.js",
  };
  return owner[state.view] || VIEW_MODULES[0];
}

/** One view module. A module that will not load is a tab that will not open, so
 *  its failure is said out loud and the others carry on without it. */
async function importView(path) {
  try {
    await import(path);
  } catch (error) {
    console.warn(`view ${path} failed to load: ${error?.message || error}`);
  }
}

function buildLayout() {
  layout = {
    sidebar: h("aside", { class: "sidebar", "aria-label": "Application sidebar" }),
    main: h("main", { class: "main" }),
    player: h("footer", { class: "player", "aria-label": "Player" }),
    content: h("div", { class: "content", id: "app-content", role: "region", "aria-busy": "false" }),
    bannerSlot: h("div", { class: "banner-slot", role: "status", "aria-live": "polite" }),
    title: h("h1", { text: "MusOak", tabindex: "-1" }),
    back: h("button", { class: "topbar-back btn flat small", title: "Go back", "aria-label": "Go back", onclick: () => goBack() }, icon("arrowLeft", 18)),
    bell: iconButton("bell", { title: "Notifications", onclick: openNotifications }),
    brand: h("div", { class: "brand" }),
    nav: h("nav", { class: "nav", "aria-label": "Primary navigation" }),
    corner: h("div", { class: "corner" }),
    skip: h("a", { class: "skip-link", href: "#app-content", text: "Skip to content" }),
  };
  // The brand, the server and the sign-in live together so a phone can put them
  // on one line across the top while the tabs move down beside the player. The
  // tabs travel inside a wrapper that carries the arrows saying they can.
  layout.top = h("div", { class: "sidebar-top" }, layout.brand, layout.corner);
  // How far along the tabs are, drawn rather than native: a scrollbar you can
  // grab would fight the drag, and one that lights up under the mouse says
  // "drag me" about the wrong thing.
  layout.navIndicator = h("span", { class: "nav-indicator", "aria-hidden": "true" });
  layout.navLeft = h(
    "button",
    { class: "nav-edge left", title: "Scroll the tabs left", "aria-label": "Scroll the tabs left", onclick: () => scrollNav(-1) },
    icon("chevron-left", 18)
  );
  layout.navRight = h(
    "button",
    { class: "nav-edge right", title: "Scroll the tabs right", "aria-label": "Scroll the tabs right", onclick: () => scrollNav(1) },
    icon("chevron-right", 18)
  );
  layout.navWrap = h("div", { class: "nav-wrap" }, layout.nav, layout.navIndicator, layout.navLeft, layout.navRight);

  const topbar = h("div", { class: "topbar" }, layout.back, layout.title, layout.bell);
  mount(layout.main, topbar, layout.bannerSlot, layout.content);
  mount(layout.sidebar, layout.skip, layout.top, layout.navWrap);
  // The queue's own button floats above the bottom panels, clear of the bar:
  // the bar keeps the song's actions, and the queue is always one tap away.
  layout.fab = h(
    "button",
    {
      class: "btn round queue-fab",
      title: "Queue",
      "aria-label": "Queue",
      onclick: () => toggleQueueDrawer(),
    },
    icon("queue", 20)
  );
  // The queue belongs beside the page, not on a page of its own: the floating
  // queue button slides this out from the right.
  layout.queueBody = h("div", { class: "drawer-body" });
  layout.drawer = h(
    "aside",
    { class: "drawer", hidden: true, "aria-label": "Queue", "aria-hidden": "true" },
    h(
      "div",
      { class: "drawer-head" },
      h("span", { class: "drawer-title", text: "Queue" }),
      iconButton("cross", { title: "Close the queue", onclick: () => toggleQueueDrawer(false) })
    ),
    layout.queueBody
  );
  // An import put behind the page: how far it has got, above the queue button,
  // and the way back to it.
  layout.importCard = h("button", {
    class: "import-card",
    hidden: true,
    onclick: () => openImportCard(),
  });
  mount(document.getElementById("app"), layout.sidebar, layout.main, layout.player, layout.drawer, layout.fab, layout.importCard);
  subscribeImports(onImportChanged);
  renderImportCard();

  wireNavScrolling();
  wireQueueDrawer();
  watchViewport();
  watchQueueFab();
  playerReady = mountPlayer();
  renderBrand();
  renderCorner();
}

/** Open or close the queue drawer, and fill it with the queue. */
export async function toggleQueueDrawer(open = null) {
  if (!layout?.drawer) return;
  const wanted = open === null ? layout.drawer.hidden : Boolean(open);
  layout.drawer.hidden = !wanted;
  layout.drawer.setAttribute("aria-hidden", wanted ? "false" : "true");
  layout.drawer.classList.toggle("open", wanted);
  // The button follows the drawer out of the way and becomes the way back: an
  // arrow pointing the way it would slide to close.
  if (layout.fab) {
    layout.fab.classList.toggle("open", wanted);
    mount(layout.fab, icon(wanted ? "chevron-right" : "queue", 20));
    layout.fab.title = wanted ? "Close the queue" : "Queue";
    layout.fab.setAttribute("aria-label", layout.fab.title);
  }
  // On a desktop the page makes room for the drawer instead of hiding under it;
  // a phone has no room to give and keeps the overlay.
  document.getElementById("app")?.classList.toggle("queue-open", wanted);
  if (wanted) await fillQueueDrawer();
}

/** The drawer shows the queue view's own list, so there is one implementation. */
async function fillQueueDrawer() {
  const body = layout?.queueBody;
  if (!body) return;
  try {
    const module = await import("./views/queue.js");
    if (typeof module.renderQueue === "function") {
      module.renderQueue(body, { compact: true });
      return;
    }
  } catch (error) {
    console.warn("queue drawer: could not load the queue view", error);
  }
  mount(body, h("div", { class: "empty" }, h("span", { class: "title", text: "The queue is unavailable" })));
}

/**
 * The shell is pinned to what the phone actually shows.
 *
 * Fixed positioning is relative to the *layout* viewport, which on a phone is
 * the screen with the browser chrome hidden - taller than the part you can see -
 * so the bottom of the shell, where the tab strip and the player live, can fall
 * behind the chrome. visualViewport is the part you can see, and it reports when
 * that changes as the chrome slides away or comes back.
 */
function fitShellToViewport() {
  const app = document.getElementById("app");
  if (!app || typeof window === "undefined") return;
  const view = window.visualViewport;
  // Pinch-zooming shrinks the visual viewport by the zoom: a shell sized to
  // that rode up the screen and left dead space under the player. Its height
  // times the scale is what the screen shows at no zoom - the browser's chrome
  // and the keyboard still taken off, which is what this is for.
  const scale = view && Number(view.scale) > 0 ? Number(view.scale) : 1;
  const height = view ? view.height * scale : window.innerHeight;
  app.style.height = `${Math.round(height)}px`;
}

function watchViewport() {
  if (typeof window === "undefined") return;
  fitShellToViewport();
  window.addEventListener("resize", fitShellToViewport);
  window.visualViewport?.addEventListener("resize", fitShellToViewport);
  window.visualViewport?.addEventListener("scroll", fitShellToViewport);
}

/** The card for the imports running behind the page, or nothing when none are. */
function renderImportCard() {
  const card = layout?.importCard;
  if (!card) return;
  const summary = importSummary();
  card.hidden = !summary;
  if (!summary) return;
  const alert = summary.needs > 0;
  card.classList.toggle("alert", alert);
  card.title = summary.count ? "Show the import" : "Go through the songs that need you";
  card.setAttribute("aria-label", `${summary.title}, ${summary.progress}${alert && summary.count ? `, ${summary.needs} to look at` : ""}. ${card.title}.`);
  mount(card,
    h("span", { class: "import-card-icon" }, icon(summary.count ? "download" : "warning", 16)),
    h("span", { class: "import-card-copy" },
      h("span", { class: "import-card-title", text: summary.title }),
      h("span", { class: "import-card-count", text: summary.progress })),
    // Songs piling up while it is still going: a count on the corner.
    alert && summary.count
      ? h("span", { class: "import-card-alert", title: `${summary.needs} ${summary.needs === 1 ? "song needs" : "songs need"} you`, text: String(summary.needs) })
      : null,
    h("span", { class: "import-card-bar" }, h("span", { style: { width: `${Math.round(summary.fraction * 100)}%` } })));
}

/** What pressing the card opens: the imports still running, or - when all that
 *  is left is songs waiting for somebody - the review of them. */
function openImportCard() {
  const running = importJobs().some((job) => job.state === "running");
  const waiting = importJobs().filter((job) => job.state === "done" && importReviewLeft(job).length);
  if (!running && waiting.length === 1) {
    import("./views/import-review.js").then((view) => view.openImportReview(waiting[0].id));
    return;
  }
  import("./views/playlists.js").then((view) => view.openImportProgress());
}

/** An import moved on. One that ends behind the page says so itself: nobody is
 *  looking at a dialog that could. */
const announced = new Set();
function onImportChanged(job) {
  renderImportCard();
  if (job.state === "running" || !job.background || !importJob(job.id) || announced.has(job.id)) return;
  announced.add(job.id);
  const name = job.title ? `“${job.title}”` : "the playlist";
  const left = importReviewLeft(job).length;
  if (job.state === "done") {
    toast(`Imported ${name}: ${job.done} track(s), ${job.playable} ready to play${left ? `. ${left} ${left === 1 ? "song needs" : "songs need"} you: see the card by the queue button.` : ""}`);
  } else {
    banner(`Importing ${name} failed: ${job.error || "the import failed"}`, "error");
  }
  // Songs waiting for somebody keep the job, and the card with them.
  if (job.state !== "done" || !left) dismissImport(job.id);
  if (state.view === "playlists") refreshCurrent();
}

/**
 * The floating queue button sits just above whichever panel is topmost down
 * there: the player on a desktop, the tab strip on a phone. Those heights move
 * with the song's text, so the offset is measured rather than guessed.
 */
function placeQueueFab() {
  if (!layout?.fab || typeof window === "undefined") return;
  const phone = window.matchMedia("(max-width: 700px), (max-aspect-ratio: 2/3)").matches;
  const anchor = document.querySelector(phone ? ".nav-wrap" : ".player");
  const rect = anchor?.getBoundingClientRect();
  // The queue button floats above whichever panel is topmost down there, and the
  // room's bubble floats beside it: both take this offset, so they cannot drift
  // apart. The stylesheet cannot know how tall the bar and the tab strip are,
  // and a fixed offset there landed the bubble on the bar.
  document.documentElement.style.setProperty(
    "--queue-fab-bottom",
    rect ? `${Math.round(window.innerHeight - rect.top) + 10}px` : "100px"
  );
}

function watchQueueFab() {
  if (typeof window === "undefined" || !layout?.fab) return;
  placeQueueFab();
  window.addEventListener("resize", placeQueueFab);
  if (typeof ResizeObserver !== "undefined") {
    // The bar grows and shrinks with the song's title and the phone's rows, and
    // the tab strip moves with them.
    const observer = new ResizeObserver(placeQueueFab);
    for (const selector of [".player", ".nav-wrap"]) {
      const anchor = document.querySelector(selector);
      if (anchor) observer.observe(anchor);
    }
  }
  // Crossing into the phone layout moves which panel is the topmost one.
  window.matchMedia("(max-width: 700px), (max-aspect-ratio: 2/3)").addEventListener?.("change", placeQueueFab);
}

function wireQueueDrawer() {
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && layout?.drawer && !layout.drawer.hidden) toggleQueueDrawer(false);
    const target = event.target;
    const typing = target && (target.matches?.("input, textarea, select") || target.isContentEditable);
    if (event.key === "q" && !typing && !event.ctrlKey && !event.metaKey && !event.altKey && !transportBlocked()) {
      event.preventDefault();
      toggleQueueDrawer();
    }
    if (event.key === "/" && !typing && !event.ctrlKey && !event.metaKey && !event.altKey && !transportBlocked()) {
      event.preventDefault();
      navigate("search");
      requestAnimationFrame(() => document.querySelector("input[type='search']")?.focus());
    }
  });
}
/** Scroll the tab strip by about a screenful, the way the arrows do. */
function scrollNav(direction) {
  if (!layout) return;
  const nav = layout.nav;
  nav.scrollBy({ left: direction * Math.max(nav.clientWidth * 0.7, 120), behavior: "smooth" });
}

/**
 * Make the tab strip draggable, and keep the edge arrows honest.
 *
 * A finger already scrolls an overflow strip; a mouse does not, so the drag is
 * there for one and left to the browser for the other. What the arrows say is
 * read from where the strip actually is, so they cannot lie about it.
 */
function wireNavScrolling() {
  const nav = layout.nav;
  let dragging = null;
  let swallowClick = false;

  nav.addEventListener("pointerdown", (event) => {
    if (event.pointerType === "touch") return; // the browser's own scrolling is better
    dragging = { x: event.clientX, left: nav.scrollLeft, moved: false, pointerId: event.pointerId };
  });
  nav.addEventListener("pointermove", (event) => {
    if (!dragging) return;
    const moved = event.clientX - dragging.x;
    if (Math.abs(moved) > 3) {
      if (!dragging.moved) {
        // Capture only once this is a drag: capturing on the press itself sends
        // the click to the strip instead of the tab under it, and no tab would
        // ever be pressed again.
        dragging.moved = true;
        nav.setPointerCapture?.(dragging.pointerId);
      }
      nav.scrollLeft = dragging.left - moved;
    }
  });
  const release = () => {
    if (!dragging) return;
    swallowClick = dragging.moved;
    dragging = null;
  };
  nav.addEventListener("pointerup", release);
  nav.addEventListener("pointercancel", release);
  // A drag that ended on a tab must not also press it.
  nav.addEventListener("click", (event) => {
    if (!swallowClick) return;
    swallowClick = false;
    event.stopPropagation();
    event.preventDefault();
  }, true);

  nav.addEventListener("scroll", updateNavEdges, { passive: true });
  // The strip scrolls sideways, but a mouse wheel only goes up and down, and
  // the page itself cannot scroll to take the gesture instead. Over the strip, a
  // vertical wheel scrolls it across.
  nav.addEventListener(
    "wheel",
    (event) => {
      if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return; // a sideways wheel already
      if (nav.scrollWidth <= nav.clientWidth) return; // nothing to scroll
      nav.scrollLeft += event.deltaY;
      event.preventDefault();
    },
    { passive: false }
  );
  window.addEventListener("resize", updateNavEdges);
  updateNavEdges();
}

/** Which way the tab strip has somewhere to go, and how far along it is. */
function updateNavEdges() {
  if (!layout?.navWrap) return;
  const nav = layout.nav;
  const room = nav.scrollWidth - nav.clientWidth;
  const wrap = layout.navWrap;
  wrap.dataset.scrollable = room > 4 ? "true" : "false";
  wrap.dataset.moreLeft = nav.scrollLeft > 4 ? "true" : "false";
  wrap.dataset.moreRight = nav.scrollLeft < room - 4 ? "true" : "false";

  // The indicator is the strip's scrollbar drawn by hand: it shows where the
  // tabs are, and cannot be grabbed, so it never fights the drag.
  const indicator = layout.navIndicator;
  if (!indicator) return;
  const fraction = nav.scrollWidth > 0 ? nav.clientWidth / nav.scrollWidth : 1;
  indicator.style.width = `${(Math.max(fraction, 0.12) * 100).toFixed(2)}%`;
  const travel = room > 0 ? (nav.scrollLeft / nav.scrollWidth) * 100 : 0;
  indicator.style.left = `${travel.toFixed(2)}%`;
}

/**
 * Mark the song that is playing in every list that shows it.
 *
 * One rule, rewritten when the track changes, rather than a pass over the rows:
 * every song row carries its track's id (`data-track-id`), so a playlist, an
 * album or a search drawn after the change is marked the moment it appears,
 * and nothing has to know which views are open. The colour is theme.css's.
 */
export function markNowPlaying(track) {
  if (typeof document === "undefined") return;
  let style = document.getElementById("now-playing-rule");
  if (!style) {
    style = h("style", { id: "now-playing-rule" });
    document.head.appendChild(style);
  }
  const id = String(track?.id || "");
  const escaped = typeof CSS !== "undefined" && CSS.escape ? CSS.escape(id) : id.replace(/["\\]/g, "");
  style.textContent = id
    ? `.row[data-track-id="${escaped}"] .title { color: var(--now-playing); }`
    : "";
  // The tab says what is on, so a page behind twenty others can be found by
  // the song in it.
  const artists = Array.isArray(track?.artists) ? track.artists.filter(Boolean).join(", ") : "";
  document.title = id && track?.title ? `${track.title}${artists ? ` \u2014 ${artists}` : ""} \u00b7 MusOak` : "MusOak";
}

async function mountPlayer() {
  try {
    const module = await import("./player.js");
    playerModule = module;
    module.mountPlayer?.(layout.player);
    module.player?.on?.("track-changed", markNowPlaying);
    markNowPlaying(module.player?.current?.());
    // The drawer needs no following from here: the queue view repaints every
    // sheet it has drawn, the drawer's among them, and drawing it afresh on
    // each change is what pulled the list back to the playing row under a
    // thumb that had scrolled away from it.
  } catch (error) {
    console.warn("player unavailable", error);
    mount(layout.player, h("div", { class: "row" }, h("span", { class: "subtitle", text: "player unavailable" })));
  }
}

/**
 * Pick up where the last session left off, the way the GTK client does: the
 * queue, the track and the position come back from the account.
 *
 * It hands playback back and says so; it does not move the page. A restore can
 * land after somebody has already opened a tab - the boot restore is not
 * awaited by the router - and taking them to the playlist the queue came from
 * (or refreshing the view they chose) is a page changing under their hands for
 * a session they have already left behind. The queue views redraw from the
 * player's own events, so nothing needs re-rendering here.
 */
export async function restorePlayback() {
  if (!client || !isSignedIn()) return null;
  // The player arrives as its own module, and a boot that gets here first used
  // to find nothing to restore into and silently pick nothing up.
  await playerReady;
  const restore = playerModule?.player?.restorePlayback;
  if (typeof restore !== "function") return null;
  try {
    const restored = await restore.call(playerModule.player, client);
    if (!restored?.restored) return null;
    banner("Picked up where you left off.");
    return restored;
  } catch (error) {
    console.warn("could not pick up the last session", error);
    return null;
  }
}

/**
 * Open the item a share link names. A song is loaded into the player paused, at
 * the top: a link is a song somebody sent, not a play pressed in your hand. An
 * album or an artist opens its own page, which is what their links are.
 */
async function openSharedLink() {
  const shared = linkedItem(location.href);
  if (!shared || !client) return false;
  if (shared.kind !== "track") {
    // The other tabs load behind the first paint, so the page an album or
    // artist link names may not be registered yet.
    await importView("./views/catalog.js");
    forgetSharedLink();
    navigate(shared.kind, { id: shared.id });
    return true;
  }
  await playerReady;
  const player = playerModule?.player;
  if (!player) return false;
  try {
    const track = await client.track(shared.id);
    if (!track?.id) throw new Error("that song could not be read");
    player.setContext({ playlistId: "" });
    player.loadPaused([track], 0);
    forgetSharedLink();
    toast(`Shared song: ${track.title || "a song"}`);
    return true;
  } catch (error) {
    banner(
      error?.status === 404 ? "That shared song is not on this server." : error?.message || String(error),
      "error"
    );
    return false;
  }
}

/**
 * Take the share parameter off the address once it has been acted on.
 *
 * The router never changes the address, so the parameter stayed for the life
 * of the tab and was acted on again by every reload: a queue built since was
 * replaced by the one shared song, and an album link dragged the page back to
 * that album. A link is opened once.
 */
function forgetSharedLink() {
  if (typeof history === "undefined" || typeof location === "undefined") return;
  let url;
  try {
    url = new URL(location.href);
  } catch {
    return;
  }
  let named = false;
  for (const kind of ["track", "album", "artist"]) {
    if (!url.searchParams.has(kind)) continue;
    url.searchParams.delete(kind);
    named = true;
  }
  if (named) history.replaceState(history.state, "", url.href);
}

function renderBrand() {
  // The same icon the desktop client shows, then the name: one element for the
  // word, because as siblings the brand's flex gap sat between its halves and
  // read as a space. The picture is the 64px file, which is what a 26px corner
  // asks for: the 1080px one is a third of a megabyte behind a favicon.
  const image = artworkImage("icon-64.png", { className: "brand-icon", alt: "", eager: true });
  mount(
    layout.brand,
    image,
    h(
      "span",
      { class: "wordmark" },
      h("span", { class: "accent", text: "Mus" }),
      h("span", { class: "oak", text: "Oak" })
    )
  );
}

/** The top-left corner: the server picker, and the sign-in button beside it
 *  when this deployment points at a default server and asks people to sign in. */
function renderCorner() {
  const online = Boolean(state.online);
  const status = h("span", {
    class: `server-dot ${online ? "online" : "offline"}`.trim(),
    title: online ? `${serverLabel()} is answering` : `${serverLabel()} is not answering`,
    "aria-label": online ? "connected" : "not connected",
  });
  const serverButton = h("button", {
    class: "btn flat",
    title: "Choose the backend this page routes to",
    onclick: (event) => openServerPicker(event.currentTarget),
  }, status, h("span", { class: "label", text: serverLabel() }));

  // A server that is not answering gets a way to ask it again, right here.
  const retryButton = online
    ? null
    : iconButton("retry", {
        title: `Try ${serverLabel()} again`,
        class: "btn flat round retry",
        onclick: () => retryServer(),
      });

  mount(layout.corner, h("div", { class: "corner-row" }, serverButton, retryButton), accountCard());
}

/** Who you are on this server: the account's own icon and name. Anyone we
 *  cannot put a name to - no token, or a token this server will not name -
 *  gets the one button that fixes that, and nothing else. */
function accountCard() {
  const user = isSignedIn() ? state.user : null;
  if (!user) {
    return h("button", {
      class: "btn account-card signin",
      text: "Sign in",
      title: "Sign in to this server",
      onclick: () => openLogin(),
    });
  }
  const name = user.displayName || (user.guest ? "Guest" : user.username);
  const iconUrl = user.iconUrl && client ? client.artworkUrl(user.iconUrl, iconVersion(userIdOf(user))) : "";
  // Their own face, at a size worth looking at: the card is about one person,
  // not a list of them, and a row's 32px tile reads as a thumbnail of somebody
  // you barely know.
  const artwork = iconUrl
    ? artworkImage(iconUrl, { className: "art round account-icon" })
    : h("span", { class: "art round account-icon placeholder" }, icon("users", 24));
  return h(
    "button",
    { class: "account-card", title: user.guest ? "You are a guest here: set a name, or make it an account" : "Your account", onclick: () => navigate("account") },
    artwork,
    h(
      "span",
      { class: "who" },
      h("span", { class: "name", text: name }),
      // A guest's handle is a random one nobody chose; what is worth saying
      // under their name is that they are a guest.
      user.guest
        ? h("span", { class: "handle", text: "guest" })
        : user.username && user.displayName ? h("span", { class: "handle", text: `@${user.username}` }) : null
    )
  );
}

/**
 * Whether a failed call means the server is down, or merely answered "no".
 *
 * A refusal is an answer. A server that asks for a login is up and working, and
 * calling it "not answering" sends people looking for a network problem that
 * does not exist - which is exactly what a deployment with requireLogin on
 * looked like. Only a call that never got a response counts as down, and the
 * client reports those with no status at all.
 */
export function serverAnswered(error) {
  return Number(error?.status) > 0;
}

/** The browser's own view of the network, said the same way a failed request
 *  is: the views redraw, and checkServer corrects it if the server disagrees. */
function markReachable(ok) {
  if (Boolean(state.online) === Boolean(ok)) return;
  state.online = Boolean(ok);
  renderCorner();
  emit("online-changed", state.online);
}

/** Ask the backend whether it is there, and draw the answer. */
async function checkServer({ force = false } = {}) {
  if (!client || !state.server) return;
  const before = Boolean(state.online);
  try {
    await client.get("/api/v1/clock");
    state.online = true;
  } catch (error) {
    // A request this page gave up on says nothing either way: the server may be
    // working on something slow, and the light should not flicker for it.
    if (!isTimeout(error)) state.online = serverAnswered(error);
  }
  if (force || state.online !== before) {
    renderCorner();
    emit("online-changed", state.online);
  }
}

/**
 * A private server's password: asked for once per server and kept with its
 * session, so a browser that has it is never asked again - unless the server's
 * password changes, which the server says by refusing the next request.
 *
 * A browser somebody with an account has been signed in on is never asked at
 * all: the server hands a signed-in browser a pass, kept in the password's
 * place, which outlives the session, signing out and a new password. And the
 * question itself offers signing in instead, for an account on a new browser.
 *
 * Resolves once the server either asks for nothing or has been given what it
 * asks for. Somebody who closes the question without an answer is asked again
 * the next time the server refuses them.
 */
let passwordAsk = null;
// The sign-in offered by the question is open: a refusal meanwhile (the page
// trying to carry on as a guest) is not a reason to ask again over it.
let gateSignIn = false;
async function ensureServerPassword() {
  if (!client || !state.server) return;
  if (passwordAsk) return passwordAsk;
  const asked = client;
  passwordAsk = (async () => {
    let answer = null;
    try {
      answer = await asked.gateStatus();
    } catch {
      return;   // a server that cannot say is not one to lock the page over
    }
    if (asked === client) await keepGatePass(answer);
    if (!answer?.required) return;
    const saved = String(session().gate || "");
    if (saved && (await asked.checkServerPassword(saved).catch(() => false))) {
      asked.gate = saved;
      return;
    }
    const password = await askServerPassword(asked);
    if (!password) return;
    updateSession({ gate: password });
    asked.gate = password;
    await syncSessionCookies();
  })().finally(() => {
    passwordAsk = null;
  });
  return passwordAsk;
}

/** Keeps the pass a private server hands a signed-in browser, in place of its
 *  password, so this browser is never asked again. */
async function keepGatePass(answer) {
  const pass = String(answer?.pass || "");
  if (!pass || !client) return;
  updateSession({ gate: pass });
  client.gate = pass;
  await syncSessionCookies();
}

/** The question itself: resolves with a password the server accepted, or "" for
 *  somebody who put the question away (or chose to sign in instead). */
function askServerPassword(asked) {
  return new Promise((resolve) => {
    let accepted = "";
    const input = h("input", {
      class: "input",
      type: "password",
      autocomplete: "current-password",
      "aria-label": "Server password",
      placeholder: "Server password",
    });
    const status = h("div", { class: "subtitle", role: "status" });
    const tryIt = async () => {
      const value = input.value;
      if (!value) return false;
      status.className = "subtitle";
      status.textContent = "Checking…";
      const ok = await asked.checkServerPassword(value).catch(() => false);
      if (!ok) {
        status.className = "subtitle dialog-error";
        status.textContent = "That is not this server's password.";
        input.select();
        return false;
      }
      accepted = value;
      return true;
    };
    input.addEventListener("keydown", (event) => {
      if (event.key !== "Enter") return;
      event.preventDefault();
      document.getElementById("server-password-enter")?.click();
    });
    dialog({
      title: "This server is private",
      body: h("div", { class: "field server-password" },
        h("p", { class: "dialog-intro", text: `${serverLabel()} asks for its password before you can use it.` }),
        input,
        status),
      actions: [
        { label: "Not now" },
        {
          // An account is its own way in: whoever has one is never asked
          // for the server's password again on this browser.
          id: "server-password-sign-in",
          label: "I have an account",
          onClick: () => {
            gateSignIn = true;
            setTimeout(() => openLogin({ onClose: () => { gateSignIn = false; } }), 0);
            return true;
          },
        },
        {
          id: "server-password-enter",
          label: "Enter",
          class: "suggested",
          onClick: async () => (accepted ? true : (await tryIt()) ? true : false),
        },
      ],
      onOpen: () => input.focus(),
      onClose: () => resolve(accepted),
    });
  });
}

/** The retry button: try the server again, and bring the view back with it. */
async function retryServer() {
  await checkServer({ force: true });
  if (!state.online) {
    toast(`${serverLabel()} is still not answering`);
    return;
  }
  await syncSessionCookies();
  await refreshMe();
  refreshCurrent();
  startNotifications();
  checkServer();
}

function startReachability(intervalMs = 20000) {
  clearInterval(reachabilityTimer);
  reachabilityTimer = setInterval(() => checkServer(), intervalMs);
}

/**
 * A hidden tab has nothing to redraw, so the two polls that keep it current -
 * the bell every thirty seconds and the server light every twenty - stop while
 * it is hidden and start again when it is looked at. A page nobody is watching
 * is a page that has no business asking the server anything.
 */
function watchVisibility() {
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      clearInterval(notifyTimer);
      clearInterval(reachabilityTimer);
      return;
    }
    startNotifications();
    startReachability();
  });
}

// Views name their sidebar icon; a few were asked for as glyphs, which some
// fonts show as a box. Both spellings reach the same drawn icon.
const GLYPH_ALIASES = {
  "\u2315": "search", "\u2630": "list", "\u2605": "star", "\u266b": "note", "\u266a": "note",
  "\u21a5": "upload", "\u263a": "people", "\u2302": "home", "\u2699": "gear", "\u2691": "bell",
  "\u25b2": "up", "\u25bc": "down",
};

function nameForIcon(glyph) {
  return GLYPH_ALIASES[glyph] || glyph;
}

let navSignature = "";

/** How many people are waiting on an answer, for the Friends tab. Zero hides
 *  the badge. The bell's poll keeps it current, so the count arrives whether or
 *  not the Friends page has ever been opened. */
export function setFriendRequestCount(count) {
  const next = Math.max(0, Math.trunc(Number(count) || 0));
  if (next === friendRequestCount) return;
  friendRequestCount = next;
  renderNav();
}

/** The number a tab carries. Only Friends has one. */
function navBadge(view) {
  return view.id === "friends" ? friendRequestCount : 0;
}

function renderNav() {
  if (!layout) return;
  const items = [...views.values()].filter((view) => !view.hidden).sort((a, b) => (a.order ?? 50) - (b.order ?? 50));
  // The count is part of the signature: a tab that gains or loses a badge is a
  // different strip, and a strip is only rebuilt when it is.
  const signature = items.map((view) => `${view.id}:${navBadge(view)}`).join("\u0000");
  // The strip scrolls sideways on a phone, and rebuilding it throws that scroll
  // away: a click on a tab would snap the bar back to its start. When only the
  // highlight moved, move the highlight.
  if (signature === navSignature && layout.nav.childElementCount === items.length) {
    for (const [index, view] of items.entries()) {
      layout.nav.children[index].classList.toggle("active", navCovers(view));
    }
    updateNavEdges();
    return;
  }
  const scroll = layout.nav.scrollLeft;
  mount(
    layout.nav,
    items.map((view) =>
      h("button", {
        class: `nav-item ${navCovers(view) ? "active" : ""}`.trim(),
        onclick: () => navigate(navTarget(view)),
      },
        h("span", { class: "icon" }, iconOr(nameForIcon(view.icon), 16)),
        h("span", { text: view.title }),
        navBadge(view)
          ? h("span", { class: "badge", text: navBadge(view) > 99 ? "99+" : String(navBadge(view)) })
          : null
      )
    )
  );
  layout.nav.scrollLeft = scroll;
  navSignature = signature;
  // The strip is new, so whether it has more to show is new too.
  updateNavEdges();
}

/** Whether a tab is the one on screen: its own view, or one it stands for -
 *  the Rooms tab covers the room being followed, which has no tab of its own. */
function navCovers(view) {
  return state.view === view.id || (view.also || []).includes(state.view);
}

/** Where a tab goes: its own view, or wherever it says it should go today. */
function navTarget(view) {
  return typeof view.to === "function" ? view.to() : view.id;
}

function renderBell() {
  if (!layout) return;
  const unread = state.unread;
  layout.bell.classList.toggle("has-unread", unread > 0);
  layout.bell.title = unread ? `${unread} unread` : "Notifications";
  mount(
    layout.bell,
    icon("bell", 17),
    unread ? h("span", { class: "badge", text: unread > 99 ? "99+" : String(unread) }) : null
  );
}

function renderContent() {
  if (!layout) return;
  const view = views.get(state.view);
  layout.title.textContent = view ? view.title : "MusOak";
  // Keep one page shell mounted: views own their loading state, so navigation
  // changes content without blanking the whole layout or shifting the drawer.
  // The outer page shell survives navigation; each view gets a fresh child so
  // a slow response from the previous view becomes disconnected and cannot
  // paint over the destination.
  const shell = layout.viewContainer || (layout.viewContainer = h("div", { class: "page" }));
  const container = h("div", { class: "view-surface" });
  if (!shell.isConnected) layout.content.appendChild(shell);
  layout.content.setAttribute("aria-busy", "true");
  mount(shell, container);

  if (!state.server) {
    mount(container, h("div", { class: "empty" },
      h("span", { class: "icon" }, icon("home", 38)),
      h("span", { class: "title", text: "No server yet" }),
      h("span", { text: "Choose a backend to browse. This page is only a frontend: your music lives on your own server." }),
      h("button", { class: "btn suggested", text: "Choose a server", onclick: (event) => openServerPicker(event.currentTarget) })
    ));
    layout.content.setAttribute("aria-busy", "false");
    return;
  }
  if (!view) {
    mount(container, h("div", { class: "empty" }, h("span", { class: "title", text: "Nothing here yet" })));
    layout.content.setAttribute("aria-busy", "false");
    return;
  }

  clear(container);
  const rendered = (() => {
    try {
      return view.render?.(container, state.viewParams);
    } catch (error) {
      reportViewFailure(container, view, error);
      return null;
    }
  })();
  if (view && container.isConnected) layout.title.focus?.({ preventScroll: true });
  const restoreScroll = () => {
    const savedScroll = routeScroll.get(routeScrollKey());
    if (savedScroll != null && container.isConnected) layout.content.scrollTop = savedScroll;
  };
  Promise.resolve(rendered).finally(() => {
    restoreScroll();
    if (container.isConnected && container === layout.viewContainer?.firstElementChild) layout.content.setAttribute("aria-busy", "false");
  }).catch((error) => {
    if (container.isConnected && container === layout.viewContainer?.firstElementChild) reportViewFailure(container, view, error);
  });
}

function reportViewFailure(container, view, error) {
  console.error(`view ${view.id} failed`, error);
  if (!container.isConnected) return;
  mount(container, h("div", { class: "empty" },
    h("span", { class: "title", text: "This view could not be shown" }),
    h("span", { text: String(error?.message || error) })
  ));
}

// --- the client ------------------------------------------------------------

function buildClient() {
  const current = session();
  client = new Client({
    server: state.server,
    gate: current.gate || "",
    token: current.token,
    memberId: current.memberId || ensureMemberId(),
    memberName: current.memberName || "web",
  });
  syncSessionCookies();
  return client;
}

function ensureMemberId() {
  const existing = session().memberId;
  if (existing) return existing;
  const id = randomId();
  updateSession({ memberId: id, memberName: "web" });
  return id;
}

/** Media elements cannot set a routing header or a bearer token: a cookie
 *  carries both for them. */
async function syncSessionCookies() {
  try {
    await fetch("/ui/session", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ server: state.server, token: session().token || "", gate: session().gate || "" }),
    });
  } catch {
    /* the router is down: every call will say so on its own */
  }
}

export function rebindClient() {
  buildClient();
  emit("client-changed", client);
}

export async function refreshMe() {
  if (!isSignedIn()) await becomeGuest();
  if (!isSignedIn()) {
    state.user = null;
    state.favorites = new Map();
    state.favouriteChoices = new Map();
    emit("user-changed", null);
    renderCorner();
    return;
  }
  try {
    state.user = await client.me();
    await refreshFavorites();
  } catch (error) {
    if (error.status === 401) {
      updateSession({ token: "" });
      state.user = null;
      buildClient();
    } else {
      banner(`could not load your account: ${error.message}`, "error");
    }
  }
  emit("user-changed", state.user);
  renderCorner();
}

async function refreshFavorites() {
  try {
    const tracks = await client.favorites();
    state.favorites = new Map(
      tracks.map((track) => [String(track.id), normalizeRating(track.rating)])
    );
    // A song starred before songs were rated has no rating at all: it was
    // picked as a favourite, and stays one (stars.js) unless its person says.
    state.favouriteChoices = new Map(
      tracks.map((track) => {
        const choice = String(track.favourite || "auto");
        return [String(track.id), Number(track.rating) <= 0 && choice === "auto" ? "yes" : choice];
      })
    );
    emit("favorites-changed", state.favorites);
  } catch {
    /* a guest has none */
  }
}

function normalizeRating(value) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.min(5, Math.max(0.1, Math.round(number * 10) / 10)) : 5;
}

// Every star on the page says the same thing the moment a rating changes.
on("favorites-changed", () => paintStars());

export function favoriteRating(trackId) {
  return state.favorites instanceof Map ? state.favorites.get(String(trackId)) : null;
}

/**
 * The rating control: five big stars side by side, with an invisible range
 * input over the whole row.
 *
 * The stars are drawn twice - grey underneath, the same five again on top -
 * and the top row is clipped to the fraction the value stands for, so the
 * yellow always ends where the position is. The input covers every star, so a
 * drag anywhere on the rectangle sets the rating; it is the only part that
 * takes the pointer, and the only part a reader hears.
 */
export function ratingStage(value, onInput, { min = "0.1", max = "5", step = "0.1", ariaLabel = "Your rating" } = {}) {
  const row = (className) => h(
    "div",
    { class: className, "aria-hidden": "true" },
    ...Array.from({ length: 5 }, () => h("span", { class: "rating-glyph" }, icon("star")))
  );
  const input = h("input", {
    class: "rating-range", type: "range", min, max, step,
    value: String(value), "aria-label": ariaLabel,
  });
  const stage = h(
    "div",
    { class: "rating-stage" },
    row("rating-stars"),
    row("rating-stars rating-stars-fill"),
    input
  );
  const paint = () => {
    const rating = Number(input.value) || 0;
    stage.style.setProperty("--rating-fill", `${Math.min(100, Math.max(0, (rating / 5) * 100))}%`);
    onInput?.(rating);
  };
  input.addEventListener("input", paint);
  paint();
  return { stage, input };
}

/** Open the rating dialog for a track. Existing favourites can be removed here. */
export function openFavoriteDialog(trackId) {
  if (!requireLogin()) return;
  const id = String(trackId || "");
  if (!id) return;
  const existing = favoriteRating(id);
  const value = h("strong");
  const { stage, input } = ratingStage(existing == null ? 5 : existing, (rating) => {
    value.textContent = `${rating.toFixed(1)}/5.0`;
  });
  const status = h("div", { class: "subtitle", text: "" });
  // Whether it is a favourite is its own question: by default the songs rated
  // 4 stars and up are.
  const choice = h("select", { class: "input favourite-choice", "aria-label": "Favourite" },
    h("option", { value: "auto", text: "Auto (4★ and up)", selected: favouriteChoice(id) === "auto" }),
    h("option", { value: "yes", text: "Yes", selected: favouriteChoice(id) === "yes" }),
    h("option", { value: "no", text: "No", selected: favouriteChoice(id) === "no" }));
  const actions = [{ label: "Cancel" }];
  if (existing != null) actions.push({ label: "Remove rating", class: "destructive", onClick: () => saveFavoriteRating(id, null) });
  actions.push({ label: existing == null ? "Rate" : "Save", class: "suggested", onClick: () => saveFavoriteRating(id, Number(input.value), status, choice.value) });
  dialog({
    title: existing == null ? "Rate this song" : "Change rating",
    body: h("div", { class: "field" },
      h("label", { text: "Your rating" }), stage, value,
      h("label", { class: "favourite-choice-label", text: "Favourite" }), choice,
      status),
    actions,
  });
}

async function saveFavoriteRating(trackId, rating, status, choice = "") {
  const id = String(trackId);
  const before = favoriteRating(id);
  const beforeChoice = favouriteChoice(id);
  if (!(state.favouriteChoices instanceof Map)) state.favouriteChoices = new Map();
  if (rating == null) {
    state.favorites.delete(id);
    state.favouriteChoices.delete(id);
  } else {
    state.favorites.set(id, normalizeRating(rating));
    if (choice) state.favouriteChoices.set(id, choice);
  }
  emit("favorites-changed", state.favorites);
  try {
    if (rating == null) await client.removeFavorite(trackId);
    else await client.addFavorite(trackId, rating, choice);
  } catch (error) {
    if (before == null) state.favorites.delete(id);
    else state.favorites.set(id, before);
    state.favouriteChoices.set(id, beforeChoice);
    emit("favorites-changed", state.favorites);
    if (status) status.textContent = error?.message || String(error);
    else banner(`could not change that favourite: ${error.message}`, "error");
    return false;
  }
  return true;
}

/** Compatibility action used by stars and menus: opening is the action now. */
export function toggleFavorite(trackId) {
  openFavoriteDialog(trackId);
}

// --- the server picker -----------------------------------------------------

export function openServerPicker(anchor) {
  const known = knownServers();
  const items = known.map((entry) => ({
    label: entry.name,
    icon: entry.url === state.server ? "*" : sessionFor(entry.url).token ? "+" : "",
    title: entry.url,
    onClick: () => switchServer(entry.url),
    trailing: [
      { icon: "pencil", title: `Rename ${entry.name}`, onClick: () => editServer(entry) },
      { icon: "cross", title: `Remove ${entry.name} from this list`, onClick: () => removeServer(entry) },
    ],
  }));

  if (state.config.allowCustomServer) {
    items.push({ separator: true });
    items.push({ label: "Add a server…", icon: "plus", onClick: () => addServerDialog() });
  }
  if (known.length && state.server) {
    items.push({ separator: true });
    items.push({
      // A guest has nothing to sign out of that they could get back to: for
      // them this is the way to an account, as it is for somebody with none.
      label: isSignedIn() && !isGuest() ? "Sign out of this server" : "Sign in to this server",
      icon: isSignedIn() && !isGuest() ? "logout" : "login",
      onClick: () => (isSignedIn() && !isGuest() ? signOut() : openLogin()),
    });
  }
  popover(anchor, items);
}

/** Edit a backend in this browser: what it is called, and where it points.
 *  Changing the address moves the entry, carrying its sign-in with it. */
async function editServer(entry) {
  const nameInput = h("input", { class: "input", value: entry.name, placeholder: "What to call it" });
  const urlInput = h("input", { class: "input", value: entry.url, placeholder: "https://music.example.com" });
  const status = h("span", { class: "login-status" });

  dialog({
    title: `Edit ${entry.name}`,
    body: h(
      "div",
      { class: "field" },
      h("label", { text: "Name" }),
      nameInput,
      h("label", { text: "Address" }),
      urlInput,
      status
    ),
    actions: [
      { label: "Cancel" },
      {
        label: "Save",
        class: "suggested",
        onClick: () => {
          const name = nameInput.value.trim();
          const url = urlInput.value.trim().replace(/\/+$/, "");
          if (!/^https?:\/\/[^\s/]+/i.test(url)) {
            status.className = "login-status error";
            status.textContent = "an address starts with http:// or https:// and names a host";
            return false;
          }
          applyServerEdit(entry, { name, url });
        },
      },
    ],
    onOpen: () => {
      nameInput.focus();
      nameInput.select?.();
    },
  });
}

/** Put an edited server back: the same entry, possibly at a new address. */
function applyServerEdit(entry, { name, url }) {
  const wasActive = entry.url === state.server;
  if (url === entry.url) {
    setServerName(entry.url, name);
    toast(name ? `${entry.name} is now ${name}` : `${entry.name} goes by its own name again`);
  } else {
    // The entry moves: its sign-in goes with it, and the address it left is
    // forgotten, so a deployment's own list does not bring it back.
    const carried = sessionFor(entry.url);
    rememberServer({ url, name: name || serverLabel(url) });
    state.sessions[serverId(url)] = carried;
    delete state.sessions[serverId(entry.url)];
    setServerName(entry.url, "");
    if (name) setServerName(url, name);
    forgetServer(entry.url);
    toast(`${entry.name} now points at ${url}`);
  }
  renderCorner();
  renderBrand();
  if (wasActive && url !== state.server) switchServer(url);
}

/** Drop a backend from this browser: it leaves the list and its sign-in is
 *  forgotten. The server itself is untouched, which is what the dialog says. */
async function removeServer(entry) {
  const agreed = await confirm(
    `Remove ${entry.name}?`,
    "It leaves this list and this browser forgets its sign-in. The server itself is untouched, and you can add it again by address.",
    { confirm: "Remove", destructive: true }
  );
  if (!agreed) return;
  const wasCurrent = entry.url === state.server;
  forgetServer(entry.url);
  toast(`${entry.name} removed`);
  const next = knownServers()[0];
  if (wasCurrent && next) {
    switchServer(next.url);
    return;
  }
  if (wasCurrent) {
    buildClient();
    state.user = null;
    emit("user-changed", null);
    renderBrand();
    renderCorner();
    renderContent();
    return;
  }
  renderCorner();
}

export function switchServer(url) {
  if (!url || url === state.server) return;
  setServer(url);
  buildClient();
  state.user = null;
  state.favorites = new Map();
  state.favouriteChoices = new Map();
  state.online = true;
  emit("user-changed", null);
  renderBrand();
  renderCorner();
  ensureServerPassword().then(() => refreshMe()).then(() => {
    refreshCurrent();
    startNotifications();
    checkServer({ force: true });
  });
}

function addServerDialog() {
  const nameInput = h("input", { class: "input", placeholder: "What to call it" });
  const input = h("input", { class: "input", placeholder: "https://music.example.com" });
  dialog({
    title: "Add a server",
    body: h(
      "div",
      { class: "field" },
      h("label", { text: "Name" }),
      nameInput,
      h("label", { text: "The address of a MusOak backend" }),
      input
    ),
    actions: [
      { label: "Cancel" },
      {
        label: "Add",
        class: "suggested",
        onClick: () => {
          const url = input.value.trim().replace(/\/+$/, "");
          if (!/^https?:\/\//i.test(url)) {
            banner("a server address starts with http:// or https://", "error");
            return false;
          }
          rememberServer({ url, name: nameInput.value.trim() });
          switchServer(url);
        },
      },
    ],
    onOpen: () => nameInput.focus(),
  });
}

// --- signing in ------------------------------------------------------------

function maybeLoginPopup() {
  const asks = state.config.loginPopup && state.config.defaultServer;
  const skipped = session().loginSkipped;
  if (asks && (!isSignedIn() || isGuest()) && !skipped) openLogin({ arrival: true });
}

export function openLogin({ arrival = false, register = false, onClose } = {}) {
  const username = h("input", { class: "input", placeholder: "username", autocomplete: "username" });
  const password = h("input", { class: "input", type: "password", placeholder: "password", autocomplete: "current-password" });
  const status = h("span", { class: "subtitle" });
  let registering = Boolean(register);
  // A guest signing up or in keeps what they made: say so where they decide.
  const carried = isGuest();

  const submit = async (event) => {
    const button = event?.currentTarget;
    status.className = "login-status";
    if (!username.value.trim() || !password.value) {
      status.className = "login-status error";
      status.textContent = "a username and a password, please";
      return false;
    }
    status.textContent = registering ? "Creating your account…" : "Signing in…";
    if (button) {
      button.disabled = true;
      button.dataset.busy = "true";
    }
    try {
      if (registering) await client.register(username.value.trim(), password.value);
      else await client.login(username.value.trim(), password.value);
      updateSession({ token: client.token, loginSkipped: true });
      await syncSessionCookies();
      // A private server's pass for this browser, now that it has an account.
      await client.gateStatus().then(keepGatePass).catch(() => {});
      await refreshMe();
      // A room membership carries the name and picture it was made with, so
      // signing in has to join again for the room to show who this now is.
      await rejoinRoom().catch(() => {});
      const who = state.user?.displayName || state.user?.username || username.value.trim();
      renderCorner();
      startNotifications();
      // Picking up can say its own piece; the confirmation is what should stay.
      await restorePlayback();
      banner(`Signed in to ${serverLabel()} as ${who}`);
      refreshCurrent();
      return true;
    } catch (error) {
      status.className = "login-status error";
      status.textContent = error?.message || (registering ? "could not create that account" : "could not sign in");
      return false;
    } finally {
      if (button) {
        button.disabled = false;
        delete button.dataset.busy;
      }
    }
  };

  const form = h(
    "div",
    { class: "field" },
    arrival ? h("p", { text: `${serverLabel()} asks who you are. Sign in, or carry on as a guest.` }) : null,
    carried ? h("p", { class: "subtitle wrap", text: "Your playlists, favourites and history as a guest come with you, whether you create an account or sign in to one you have." }) : null,
    h("label", { text: "Username" }),
    username,
    h("label", { text: "Password" }),
    password,
    status
  );

  const { close } = dialog({
    title: arrival ? `Sign in to ${serverLabel()}` : "Sign in",
    body: form,
    actions: [
      { id: "skip", label: "Skip", onClick: () => { updateSession({ loginSkipped: true }); renderCorner(); } },
      {
        id: "toggle-registration",
        label: registering ? "I have an account" : "Create an account",
        onClick: (event) => {
          registering = !registering;
          event.currentTarget.textContent = registering ? "I have an account" : "Create an account";
          const submitButton = event.currentTarget.closest(".dialog")?.querySelector("[data-action='submit']");
          if (submitButton) submitButton.textContent = registering ? "Create account" : "Sign in";
          status.textContent = registering ? "a new account on this server" : "";
          return false;
        },
      },
      { id: "submit", label: registering ? "Create account" : "Sign in", class: "suggested", onClick: submit },
    ],
    onOpen: () => username.focus(),
    onClose,
  });
  return { close };
}

function signOut() {
  client?.logout().catch(() => null);
  updateSession({ token: "" });
  state.user = null;
  state.favorites = new Map();
  state.favouriteChoices = new Map();
  // Signed out is signed out: the bell's poll has nothing left to ask this
  // account for, and a tab that keeps asking every thirty seconds as a guest is
  // a request nobody is waiting on.
  clearInterval(notifyTimer);
  buildClient();
  emit("user-changed", null);
  renderCorner();
  toast("signed out");
  // Signed out is a visitor again, and a visitor gets a guest account where
  // the server gives them: the page carries on as one rather than as nobody.
  refreshMe().then(() => {
    startNotifications();
    refreshCurrent();
  });
}

// --- notifications ---------------------------------------------------------

function startNotifications() {
  clearInterval(notifyTimer);
  if (!isSignedIn()) {
    setUnread(0);
    setFriendRequestCount(0);
    return;
  }
  const tick = async () => {
    let payload;
    try {
      payload = await client.notifications();
      setUnread(payload.unread || 0);
      setFriendRequestCount(payload.friendRequests || 0);
    } catch {
      /* offline is not an error worth shouting about */
      return;
    }
    await announceInvites(payload);
    // Somebody may have changed their picture or their name: the views that
    // show people ask again, and the icon versions in the answer are what make
    // a new picture a new URL.
    if (currentViewIsLive()) refreshCurrent();
  };
  tick();
  notifyTimer = setInterval(tick, 30000);
}

async function openNotifications(event) {
  // The anchor has to be taken now: `currentTarget` is only set while the event
  // is being dispatched, and this handler awaits before it draws.
  const anchor = event?.currentTarget || layout?.bell;
  if (!requireLogin()) return;
  let payload = { notifications: [], unread: 0 };
  try {
    payload = await client.notifications();
  } catch (error) {
    banner(`could not load notifications: ${error.message}`, "error");
    return;
  }
  const items = (payload.notifications || []).map((note) => ({
    label: describeNotification(note),
    icon: note.read ? "" : "\u2022",
    onClick: () => {
      if (note.kind === "room-invite" && note.roomId) navigate("rooms", { roomId: note.roomId });
      // A request is answered on the Requests tab, so go there rather than to
      // the person's page: that is where the button is.
      else if (note.kind === "friend-request") navigate("friends", { tab: "requests" });
      else if (note.from?.id) navigate("friends", { userId: note.from.id });
    },
  }));
  if (!items.length) items.push({ label: "nothing yet", disabled: true });
  popover(anchor, items);
  try {
    await client.markNotificationsRead();
    setUnread(0);
  } catch {
    /* leaving it unread is harmless */
  }
}

function describeNotification(note) {
  const from = note.from?.displayName || note.from?.username || "someone";
  const when = note.createdAt ? ` (${fmtAgo(note.createdAt)})` : "";
  switch (note.kind) {
    case "friend-request":
      return `${from} asked to be friends${when}`;
    case "friend-accepted":
      return `${from} accepted your friend request${when}`;
    case "room-invite":
      return `${from} invited you to a room${when}`;
    case "share":
      return `${from} shared a song with you${when}`;
    default:
      return `${from} shared something with you${when}`;
  }
}

// --- keyboard --------------------------------------------------------------

/** A browser runs the shell on import; a test importing a view must not. */
export const inBrowser = typeof document !== "undefined" && typeof window !== "undefined";

/**
 * Whether the keyboard belongs to a field the user is typing into. Space is a
 * space there, and a command everywhere else - including on the controls, where
 * a click has just left the focus: clicking the seek used to make space do
 * nothing at all.
 */
export function isTypingTarget(element) {
  if (!element || typeof element !== "object") return false;
  if (element.isContentEditable) return true;
  if (typeof HTMLTextAreaElement !== "undefined" && element instanceof HTMLTextAreaElement) return true;
  if (typeof HTMLSelectElement !== "undefined" && element instanceof HTMLSelectElement) return true;
  if (typeof HTMLInputElement === "undefined" || !(element instanceof HTMLInputElement)) return false;
  const type = (element.getAttribute("type") || "text").toLowerCase();
  return !NON_TYPING_INPUTS.has(type);
}

/**
 * Whether a key belongs to the control the keyboard is on.
 *
 * A control clicked with the mouse keeps focus, and space after that is the
 * player's: that is the rule above, and why clicking the seek no longer made
 * space do nothing. A control reached with Tab is different - the person is
 * driving the page by keyboard, and space on a focused button has to press that
 * button, and an arrow on a focused slider has to move it. The browser already
 * tells the two apart: only keyboard focus matches `:focus-visible`.
 */
export function keyboardControlKey(event) {
  const target = event?.target;
  if (!target || typeof target.matches !== "function") return false;
  let keyboard = false;
  try {
    keyboard = target.matches(":focus-visible");
  } catch {
    return false;
  }
  if (!keyboard) return false;
  const type = String(target.getAttribute?.("type") || "").toLowerCase();
  const role = String(target.getAttribute?.("role") || "").toLowerCase();
  const tag = String(target.tagName || "").toUpperCase();
  if (event.key === " ") {
    return tag === "BUTTON" || tag === "A" || tag === "SUMMARY" || role === "button" ||
      role === "menuitem" || role === "tab" || type === "checkbox" || type === "radio";
  }
  if (event.key?.startsWith?.("Arrow")) {
    return type === "range" || role === "slider" || role === "menu" || role === "menuitem" ||
      role === "tablist" || role === "tab" || role === "listbox";
  }
  return false;
}

/** Input types that never take a space: the ones that are controls, not fields. */
const NON_TYPING_INPUTS = new Set([
  "range", "checkbox", "radio", "button", "submit", "reset",
  "color", "file", "image", "hidden",
]);

/**
 * Which transport command a key means, and "" for a key that is not one.
 *
 * These are the terminal player's keys (`musoak play`): l/→ next, h/←
 * previous, k/↑ volume up, j/↓ volume down, space pause/resume. A page is the
 * same kind of player, so a person who has used the one in the terminal
 * presses these in both. `m` mutes, which is the one a terminal player has no
 * need for.
 *
 * What decides whether a key is a command is who has the keyboard: a field
 * being typed into keeps every one of them, and so does a combination with a
 * modifier - ctrl+L is the browser's address bar, never a skip. Everything
 * else - a button, the seek, the page itself - belongs to the player, which is
 * the rule space already ran under.
 */
export function transportCommand(event) {
  if (!event || isTypingTarget(event.target)) return "";
  if (event.ctrlKey || event.metaKey || event.altKey) return "";
  if (keyboardControlKey(event)) return "";
  switch (event.key) {
    case " ":
      return "toggle-play";
    case "ArrowRight":
    case "l":
    case "L":
      return "next-track";
    case "ArrowLeft":
    case "h":
    case "H":
      return "previous-track";
    case "ArrowUp":
    case "k":
    case "K":
      return "volume-up";
    case "ArrowDown":
    case "j":
    case "J":
      return "volume-down";
    case "m":
    case "M":
      return "toggle-mute";
    default:
      return "";
  }
}

/**
 * Whether something modal is on screen and has the keyboard: a dialog, or an
 * open menu. Transport behind one of those is a song changing under a question
 * nobody has answered yet, and Escape is what the keys are for there.
 */
export function transportBlocked(root = typeof document === "undefined" ? null : document) {
  return Boolean(root?.querySelector?.(".dialog-backdrop, .popover"));
}

/** The commands a held key may keep repeating. Volume is a knob, and holding
 *  it is how a knob is turned; a held skip would run through the queue. */
const REPEATING_COMMANDS = new Set(["volume-up", "volume-down"]);

if (inBrowser) {
  document.addEventListener("keydown", (event) => {
    const command = transportCommand(event);
    if (!command || event.defaultPrevented) return;
    if (event.repeat && !REPEATING_COMMANDS.has(command)) return;
    if (transportBlocked()) return;
    // Every one of these is the player's now: an arrow that skips must not
    // also scroll the page, and a space that pauses must not also page down.
    event.preventDefault();
    emit(command);
  });
  boot();
}
