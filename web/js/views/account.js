// The account tab: who the server says you are, and the few things of it that
// are yours to change.
//
// Everything here is a small form over the /me endpoints. The display name is
// a plain field that saves on demand, the icon uploads the moment it is picked,
// and the two buttons that change who the account *is* ask for the password
// first. The provider order is the same per-account preference the playbar
// consults when it picks which source of a song plays.

import {
  h, clear, mount, dialog, toast, pickFile, fileToBase64, icon, iconButton, artworkImage, loadingState, skeletonRows,
} from "../dom.js";
import {
  state, saveLocal, isSignedIn, bumpIcon, iconVersion, userIdOf, preloadAhead, preloadMax, DEFAULT_PRELOAD_AHEAD,
  crossfadeMs, DEFAULT_CROSSFADE_MS, MAX_CROSSFADE_MS, fadeOutMs, DEFAULT_FADE_OUT_MS,
} from "../state.js";
import { rejoinRoom } from "../rooms-state.js";
import { registerView, banner, requireLogin, refreshMe, currentClient, openLogin } from "../app.js";
import { enabledPlatforms } from "../platforms.js";

// An icon travels in the request body, so it stays modest.
export const MAX_ICON_BYTES = 8 << 20;

// The image types the icon endpoint takes, by MIME type or file extension.
const ICON_TYPES = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
  avif: "image/avif",
};

/** The image type a file looks like, or "" when it is not one we take. */
export function iconContentType(hint) {
  const value = String(hint || "").toLowerCase().trim();
  if (!value) return "";
  if (Object.values(ICON_TYPES).includes(value)) return value;
  if (value.includes("/")) return "";
  const dot = value.lastIndexOf(".");
  return ICON_TYPES[dot >= 0 ? value.slice(dot + 1) : value] || "";
}

/** Whether a typed field differs from the value the server holds. */
export function isDirty(saved, current) {
  return String(current ?? "").trim() !== String(saved ?? "").trim();
}

/** A copy of `list` with the item at `from` moved to `to`, clamped in range. */
export function moveItem(list, from, to) {
  const items = [...(list || [])];
  if (!items.length) return items;
  const last = items.length - 1;
  const source = Math.min(Math.max(Math.trunc(Number(from) || 0), 0), last);
  const target = Math.min(Math.max(Math.trunc(Number(to) || 0), 0), last);
  if (source === target) return items;
  const [moved] = items.splice(source, 1);
  items.splice(target, 0, moved);
  return items;
}

/** What is wrong with a password change, or "" when it is ready to send. */
export function passwordProblem(current, next, confirm) {
  if (!String(current) || !String(next)) return "Both the current and the new password are needed.";
  if (String(next) !== String(confirm)) return "The two new passwords do not match.";
  return "";
}

/** What is wrong with a username change, or "" when it is ready to send. */
export function usernameProblem(password, username) {
  if (!String(password) || !String(username).trim()) return "A password and a new username are needed.";
  return "";
}

// --- the view ---------------------------------------------------------------

let root = null; // the container the shell handed us
let account = {}; // the last /me we saw: what Save and Discard compare against
let ranking = { order: [], own: false, list: null };
// The platforms a search can ask, which is what the checkboxes here set.
let searchable = [];
/** The two positions that are not platforms: your own copy, and the best of
 *  everybody else's. They sit in the same order and are ranked the same way. */
const SLOTS = new Set(["self", "uploaded"]);

/** What a slot is called where a person reads it. */
function slotLabel(name) {
  if (name === "self") return "Your uploads";
  if (name === "uploaded") return "Other people's uploads";
  return name;
}
let loadGeneration = 0;
let nameInput = null;
let saveButton = null;
let discardButton = null;

export function render(container) {
  root = container;
  clear(container);
  if (!isSignedIn()) {
    guestCard(container);
    return;
  }
  mount(container, h("div", { class: "loading-panel account-loading" }, skeletonRows(4, { artwork: false }), h("span", { class: "loading-caption", text: "Loading your account…" })));
  load();
}

export function refresh() {
  if (!root) return;
  if (!isSignedIn()) {
    clear(root);
    guestCard(root);
    return;
  }
  load();
}

async function load() {
  const client = currentClient();
  const mine = ++loadGeneration;
  if (!client) {
    if (root && mine === loadGeneration) {
      clear(root);
      guestCard(root);
    }
    return;
  }
  try {
    const [me, payload, order, providers] = await Promise.all([
      client.me(), client.ranking(), client.providerOrder(), client.providers().catch(() => []),
    ]);
    if (mine !== loadGeneration || !root?.isConnected) return;
    account = { ...me };
    // Only the platforms a search can actually ask get a checkbox: Spotify
    // answers metadata-only, so a search asking it would only add an error line.
    searchable = enabledPlatforms(providers).map((provider) => provider.name);
    const own = Array.isArray(payload.ranking) ? payload.ranking : [];
    ranking = { order: order.length ? order : own, own: own.length > 0, list: null };
    if (root) build();
  } catch (error) {
    if (mine !== loadGeneration || !root?.isConnected) return;
    fail(error);
    // Whatever went wrong, the view must stop saying it is loading - the 401
    // included. That one is answered by the sign-in dialog, and the page used
    // to sit on "Loading your account…" for the rest of the session behind it.
    clear(root);
    if (error?.status === 401) {
      guestCard(root);
      return;
    }
    root.appendChild(h("div", { class: "card" },
      h("div", { class: "empty" },
        h("span", { class: "icon account-error-icon" }, icon("gear", 38)),
        h("span", { class: "title", text: "Your account could not be loaded" }),
        h("span", { text: String(error?.message || error) }),
        h("button", { class: "btn suggested", text: "Try again", onclick: () => load() }))));
  }
}

function build() {
  if (!root) return;
  clear(root);
  // A guest account has a name and a picture like any other, and nothing to
  // sign in with: where an account changes its password, a guest is offered
  // the account itself.
  if (account.guest) root.appendChild(guestAccountCard());
  root.appendChild(profileCard());
  if (!account.guest) root.appendChild(actionsRow());
  root.appendChild(saveFooter());
  root.appendChild(deviceCard());
  root.appendChild(providerCard());
}

/** What this device does, rather than what the account is.
 *
 * It saves itself: there is nothing to review and nothing the server needs to
 * know, since it is about the browser fetching copies for itself and how it
 * plays them. Each setting is one row: what it is and a line on what it does
 * on the left, its control on the right.
 */
function deviceCard() {
  const level = h("input", {
    type: "checkbox",
    class: "switch",
    checked: state.levelLoudness !== false,
    onchange: (event) => {
      state.levelLoudness = event.target.checked;
      saveLocal();
      // Loaded when it is used: the player is the app's, not this page's.
      import("../player.js").then(({ player }) => player.setLevelLoudness(state.levelLoudness));
    },
  });
  return h(
    "div",
    { class: "card settings-card" },
    h("div", { class: "section-title", text: "This device" }),
    settingRow("account-preload-ahead", "Songs ahead",
      `Downloaded ahead of the one playing, one at a time. ${DEFAULT_PRELOAD_AHEAD} by default; your server allows up to ${preloadMax()}.`,
      preloadStepper()),
    settingRow("account-level", "Even out loudness",
      "Brings every song to one loudness, so the volume stays where you set it from song to song.",
      level),
    settingRow("account-fade-out", "Fade out",
      `How long the end of a song fades out, when the next is downloaded. The next starts as it begins. ${DEFAULT_FADE_OUT_MS / 1000}s by default.`,
      fadeSelect("fadeOutMs", fadeOutMs(), (ms) => (ms ? `Songs fade out over ${ms / 1000}s` : "Songs play to their end"))),
    settingRow("account-fade-in", "Fade in",
      `How long the next song takes to rise. ${DEFAULT_CROSSFADE_MS / 1000}s by default. A room uses its own fades, so everyone fades together.`,
      fadeSelect("crossfadeMs", crossfadeMs(), (ms) => (ms ? `Songs fade in over ${ms / 1000}s` : "Songs start at full volume"))),
    lockScreenNote()
  );
}

/** One setting: its name and what it does, and its control beside them. */
function settingRow(id, label, description, control) {
  const input = control.matches?.("input, select, textarea") ? control : control.querySelector?.("input, select, textarea");
  if (input) {
    input.id = id;
    input.setAttribute("aria-describedby", `${id}-note`);
  }
  return h(
    "div",
    { class: "setting-row" },
    h("div", { class: "setting-text" },
      h("label", { class: "setting-label", for: id, text: label }),
      h("div", { class: "setting-note", id: `${id}-note`, text: description })),
    h("div", { class: "setting-control" }, control)
  );
}

/** A fade length, from off to the most allowed. */
function fadeSelect(key, currentMs, said) {
  const current = Math.round(Number(currentMs || 0) / 500) / 2;
  const steps = [0, 0.5, 1, 1.5, 2, 2.5, 3];
  for (let seconds = 4; seconds <= MAX_CROSSFADE_MS / 1000; seconds += 1) steps.push(seconds);
  return h("select", {
    class: "input",
    onchange: (event) => {
      state[key] = Number(event.currentTarget.value) || 0;
      saveLocal();
      toast(said(state[key]));
    },
  }, steps.map((seconds) => h("option", {
    value: String(seconds * 1000),
    text: seconds === 0 ? "Off" : `${seconds} s`,
    selected: seconds === current,
  })));
}

/** Whether this browser lets the player keep the lock screen's card between
 *  songs: the one fact about the phone's card a person cannot see from here. */
function lockScreenNote() {
  const note = h("div", { class: "setting-footnote", text: "" });
  import("../player.js").then(({ player }) => {
    const said = {
      ready: "Lock screen: this browser lets the player keep its card between songs.",
      blocked: "Lock screen: this browser refused the player's stand-in between songs, so the card may drop. Allowing autoplay for this site fixes it.",
      untested: "Lock screen: checked when you next press play.",
    };
    note.textContent = said[player.sessionHoldState?.()] || "";
  }).catch(() => {});
  return note;
}

/**
 * A number of songs, by typing it or by one step at a time.
 *
 * The bounds are the deployment's: nothing below zero (only the song playing is
 * fetched) and nothing above `preloadMax()`, which is the server config's ceiling
 * on what a device may preload. A number typed past it is clamped rather than
 * refused, so the control always shows what will happen.
 */
function preloadStepper() {
  const max = preloadMax();
  const step = (value) => {
    const next = Math.min(max, Math.max(0, Math.floor(Number(value) || 0)));
    state.preloadAhead = next;
    saveLocal();
    input.value = String(next);
    less.disabled = next <= 0;
    more.disabled = next >= max;
    toast(next === 0 ? "Downloading only the song playing" : `Downloading ${next} song${next === 1 ? "" : "s"} ahead`);
  };
  const input = h("input", {
    class: "input stepper-value",
    type: "number",
    min: "0",
    max: String(max),
    step: "1",
    value: String(preloadAhead()),
    inputmode: "numeric",
    "aria-label": "Songs ahead",
    onchange: () => step(input.value),
  });
  // The arrows are markup the browser draws differently on every platform, so
  // the steps are our own buttons and the field's spinners are hidden.
  const less = iconButton("minus", {
    title: "One song fewer ahead",
    class: "btn flat round stepper-step",
    onclick: () => step(Number(input.value) - 1),
  });
  const more = iconButton("plus", {
    title: "One song more ahead",
    class: "btn flat round stepper-step",
    onclick: () => step(Number(input.value) + 1),
  });
  less.disabled = Number(input.value) <= 0;
  more.disabled = Number(input.value) >= max;
  return h("div", { class: "stepper" }, less, input, more);
}



// --- the form ---------------------------------------------------------------

function field(id, label, input) {
  // The id belongs to the control the label names, which is not always the
  // element handed over: a stepper is a field with a button either side of it.
  const control = input.matches?.("input, select, textarea")
    ? input
    : input.querySelector?.("input, select, textarea");
  (control || input).id = id;
  return h("div", { class: "field" }, h("label", { for: id, text: label }), input);
}

function iconTile() {
  const version = Number(account.iconVersion) || iconVersion(userIdOf(account));
  const url = currentClient()?.artworkUrl(account.iconUrl || "", version) || "";
  const tile = url
    ? artworkImage(url, { className: "art big round", alt: "Your icon", eager: true })
    : h("div", { class: "art big round", role: "img", "aria-label": "No icon yet" }, icon("users", 48));
  return h("button", {
    class: "btn account-icon-button",
    title: "Choose a new icon",
    onclick: chooseIcon,
  }, tile);
}

function profileCard() {
  const card = h("div", { class: "list" });

  card.appendChild(h("div", { class: "row account-profile-row" },
    iconTile(),
    h("div", { class: "grow account-profile-copy" },
      h("div", { class: "title", text: "Profile picture" }),
      h("div", { class: "subtitle wrap", text: "A png, jpeg, webp, gif or avif image, up to 8 MB. Animated pngs and gifs keep moving." })),
    h("button", { class: "btn", text: "Upload icon", onclick: chooseIcon })));

  nameInput = h("input", {
    class: "input",
    type: "text",
    value: account.displayName || "",
    placeholder: account.guest ? "The name other people see" : "Display name",
  });
  card.appendChild(h("div", { class: "row" }, field("account-display-name", account.guest ? "Your name here, for now" : "Display name", nameInput)));

  // A guest's username is a random handle nobody chose or will type.
  if (!account.guest) {
    card.appendChild(h("div", { class: "row" },
      h("div", { class: "grow", text: "Username" }),
      h("span", { class: "subtitle", text: account.username || "" })));
  }

  return card;
}

function actionsRow() {
  return h("div", { class: "form-row" },
    h("button", { class: "btn account-action-button", text: "Change password", onclick: openPassword }),
    h("button", { class: "btn account-action-button", text: "Change username", onclick: openUsername }));
}

function saveFooter() {
  discardButton = h("button", { class: "btn account-action-button", text: "Discard", disabled: true, onclick: discardName });
  saveButton = h("button", { class: "btn suggested account-action-button", text: "Save", disabled: true, onclick: saveName });
  nameInput.addEventListener("input", syncNameButtons);
  return h("div", { class: "form-row" }, discardButton, saveButton);
}

function syncNameButtons() {
  const dirty = isDirty(account.displayName || "", nameInput.value);
  saveButton.disabled = !dirty;
  discardButton.disabled = !dirty;
}

async function saveName() {
  const client = currentClient();
  if (!client) return;
  try {
    await client.updateProfile(nameInput.value.trim());
    await refreshMe();
    // A room membership carries the name it was made with, so a change here has
    // to reach the room: the member is joined again under the new name.
    await rejoinRoom().catch(() => {});
    toast("Display name saved.");
    await load();
  } catch (error) {
    fail(error);
  }
}

function discardName() {
  nameInput.value = account.displayName || "";
  syncNameButtons();
}

// --- the icon ---------------------------------------------------------------

async function chooseIcon() {
  const file = await pickFile("image/png,image/jpeg,image/webp,image/gif,image/avif");
  if (!file) return;
  const contentType = iconContentType(file.type) || iconContentType(file.name);
  if (!contentType) {
    banner("That file is not a png, jpeg, webp, gif or avif image.", "error");
    return;
  }
  if (file.size > MAX_ICON_BYTES) {
    banner(`That image is larger than ${MAX_ICON_BYTES >> 20} MB.`, "error");
    return;
  }
  const client = currentClient();
  if (!client) return;
  try {
    const data = await fileToBase64(file);
    await client.uploadIcon(data, contentType);
    // The icon lives at a path that never changes and is served with a long
    // cache, so say it changed and ask who we are again: the tile and the
    // corner show the new picture with no reload.
    bumpIcon(userIdOf(account));
    await refreshMe();
    // Same as the name: the room shows the picture the membership was made
    // with, so it has to be made again to show this one.
    await rejoinRoom().catch(() => {});
    toast("Icon updated.");
    await load();
  } catch (error) {
    fail(error);
  }
}

// --- the two confirmations ---------------------------------------------------

function dialogFields(...entries) {
  return h("div", { class: "account-dialog-fields" }, entries);
}

function openPassword() {
  const current = h("input", { class: "input", type: "password", placeholder: "Current password" });
  const next = h("input", { class: "input", type: "password", placeholder: "New password" });
  const again = h("input", { class: "input", type: "password", placeholder: "Repeat the new password" });
  // Whatever goes wrong is said here, in the dialog: a banner on the page
  // behind a modal is a message nobody reads.
  const status = h("span", { class: "login-status" });
  const say = (message, kind = "error") => {
    status.className = kind ? `login-status ${kind}` : "login-status";
    status.textContent = message;
  };
  dialog({
    title: "Change password",
    body: dialogFields(
      h("p", { class: "dialog-intro", text: "The current password proves it is you." }),
      field("account-current-password", "Current password", current),
      field("account-new-password", "New password", next),
      field("account-confirm-password", "Repeat the new password", again),
      status
    ),
    actions: [
      { label: "Cancel" },
      {
        label: "Change",
        class: "suggested",
        onClick: async (event) => {
          const button = event?.currentTarget;
          say("");
          const problem = passwordProblem(current.value, next.value, again.value);
          if (problem) {
            say(problem);
            return false;
          }
          if (button) button.dataset.busy = "true";
          try {
            await currentClient().changePassword(current.value, next.value);
            toast("Password changed.");
          } catch (error) {
            say(String(error?.message || "the password could not be changed"));
            return false;
          } finally {
            if (button) delete button.dataset.busy;
          }
        },
      },
    ],
    onOpen: (panel) => panel.querySelector("input")?.focus(),
  });
}

function openUsername() {
  const password = h("input", { class: "input", type: "password", placeholder: "Password" });
  const username = h("input", { class: "input", type: "text", placeholder: "New username" });
  const status = h("span", { class: "login-status" });
  const say = (message, kind = "error") => {
    status.className = kind ? `login-status ${kind}` : "login-status";
    status.textContent = message;
  };
  dialog({
    title: "Change username",
    body: dialogFields(
      h("p", { class: "dialog-intro", text: "Changing your username changes how everyone finds you. The old name stops working right away." }),
      field("account-username-password", "Password", password),
      field("account-new-username", "New username", username),
      status
    ),
    actions: [
      { label: "Cancel" },
      {
        label: "Change",
        class: "suggested",
        onClick: async (event) => {
          const button = event?.currentTarget;
          say("");
          const problem = usernameProblem(password.value, username.value);
          if (problem) {
            say(problem);
            return false;
          }
          if (button) button.dataset.busy = "true";
          try {
            await currentClient().changeUsername(password.value, username.value.trim());
            await refreshMe();
            toast("Username changed.");
            await load();
          } catch (error) {
            say(String(error?.message || "the username could not be changed"));
            return false;
          } finally {
            if (button) delete button.dataset.busy;
          }
        },
      },
    ],
    onOpen: (panel) => panel.querySelector("input")?.focus(),
  });
}

// --- providers ---------------------------------------------------------------

function providerCard() {
  const card = h("div", { class: "card" },
    h("div", { class: "row" },
      h("span", { class: "grow section-title", text: "Providers" }),
      ranking.order.length ? h("span", { class: "tag", text: ranking.own ? "your order" : "server default" }) : null),
    h("div", { class: "row" },
      h("span", { class: "grow subtitle wrap", text: "This order decides which source of a song plays. Official sources still come first." })),
    h("div", { class: "row" },
      h("span", { class: "grow subtitle wrap", text: "The boxes are which platforms a search asks. A search starts from them every time you open it." })));

  const list = h("div", { class: "list" });
  ranking.list = list;
  mount(list, rankingRows());
  card.appendChild(list);
  return card;
}

function rankingRows() {
  const order = ranking.order;
  if (!order.length) return [h("div", { class: "row" }, h("span", { class: "subtitle", text: "No providers to rank." }))];
  return order.map((name, index) =>
    h("div", { class: "row" },
      h("span", { class: "time", text: String(index + 1) }),
      h("span", { class: "grow title", text: slotLabel(name) }),
      // The two slots are not platforms - they are where a copy of your own and
      // the household's favourite go - so they are not something to search.
      SLOTS.has(name)
        ? null
        : searchable.includes(name)
          ? h("input", {
              type: "checkbox",
              title: "Ask this platform when searching",
              "aria-label": `Ask ${name} when searching`,
              checked: searchDefault().includes(name),
              onchange: (event) => toggleSearchPlatform(name, event.target.checked),
            })
          : h("input", {
              type: "checkbox",
              disabled: true,
              checked: false,
              title: `${name} answers metadata only, so it cannot be searched`,
              "aria-label": `${name} cannot be searched`,
            }),
      h("button", {
        class: "btn small flat",
        title: "Move up",
        "aria-label": "Move up",
        disabled: index === 0,
        onclick: () => moveRanking(index, index - 1),
      }, icon("up", 14)),
      h("button", {
        class: "btn small flat",
        title: "Move down",
        "aria-label": "Move down",
        disabled: index === order.length - 1,
        onclick: () => moveRanking(index, index + 1),
      }, icon("down", 14))));
}

/**
 * The platforms a search asks by default: what the account chose, else the
 * built-in default of every searchable platform except YouTube.
 */
function searchDefault() {
  const chosen = Array.isArray(account?.searchPlatforms) ? account.searchPlatforms : [];
  if (chosen.length) return searchable.filter((name) => chosen.includes(name));
  return searchable.filter((name) => name !== "youtube");
}

/** Tick or untick a platform for searches, and save the account's choice. */
async function toggleSearchPlatform(name, on) {
  const next = new Set(searchDefault());
  if (on) next.add(name);
  else next.delete(name);
  const list = searchable.filter((entry) => next.has(entry));
  const client = currentClient();
  if (!client) return;
  try {
    await client.setSearchPlatforms(list);
    account = { ...account, searchPlatforms: list };
    // The shell holds the account too, and the search page reads its copy.
    await refreshMe().catch(() => {});
    toast("Search platforms saved.");
  } catch (error) {
    fail(error);
    // Put the box back where the account still says it is.
    if (ranking.list) mount(ranking.list, rankingRows());
  }
}

async function moveRanking(from, to) {
  const next = moveItem(ranking.order, from, to);
  if (next.every((name, index) => name === ranking.order[index])) return;
  const client = currentClient();
  if (!client) return;
  try {
    await client.setRanking(next);
    ranking = { ...ranking, order: next, own: true };
    if (ranking.list) mount(ranking.list, rankingRows());
    toast("Provider order saved.");
  } catch (error) {
    fail(error);
  }
}

// --- the guest ---------------------------------------------------------------

/** What a guest account is, and the two ways it becomes a real one. */
function guestAccountCard() {
  return h("div", { class: "card account-guest-card" },
    h("div", { class: "title", text: "You are a guest here" }),
    h("div", { class: "subtitle wrap", text: "Playlists, favourites, imports and history all work, and they are kept for this browser. Create an account or sign in to keep them for good and reach them from anywhere: everything you have made as a guest comes with you." }),
    h("div", { class: "form-row" },
      h("button", { class: "btn suggested account-action-button", text: "Create an account", onclick: () => openLogin({ register: true }) }),
      h("button", { class: "btn account-action-button", text: "Sign in", onclick: () => openLogin() })));
}

function guestCard(container) {
  container.appendChild(h("div", { class: "card" },
    h("div", { class: "empty" },
      h("span", { class: "icon account-guest-icon" }, icon("gear", 38)),
      h("span", { class: "title", text: "Guest session" }),
      h("span", { text: "You are browsing this server as a guest, so there is no account here to edit. Sign in to change your display name, icon, providers and password." }),
      h("button", { class: "btn suggested", text: "Sign in", onclick: () => requireLogin() }))));
}

// --- failures ----------------------------------------------------------------

function fail(error) {
  if (error?.status === 401) {
    requireLogin();
    return;
  }
  banner(error?.message || String(error), "error");
}

// --- registration ------------------------------------------------------------

registerView({
  id: "account",
  title: "Account",
  icon: "gear",
  order: 80,
  render,
  refresh,
});
