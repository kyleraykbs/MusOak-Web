// "Is this the right song?", asked while it plays.
//
// A loose match (see the server's match/loose.go) plays with a warning, and
// the best moment to ask about it is while it is playing: the person can hear
// it. A small card comes up beside the player - not a dialog, the song carries
// on under it - with yes and no, once per song per visit. In a room only the
// person who queued the song and the room's host are asked; the answer is the
// server's, which tells everybody else.

import { banner, currentClient, requireLogin } from "../app.js";
import { h, icon, toast } from "../dom.js";
import { player } from "../player.js";
import { currentRoom, isHost } from "../rooms-state.js";
import { findSourceDialog, verifyAnswered, verifyDialog } from "./sources.js";

let askedFor = "";
let card = null;

function closeCard() {
  card?.remove();
  card = null;
}

/** Whether this page's person may answer for the song the player is on. */
function mayAnswer(track) {
  if (!player.inRoom?.()) return true;
  const room = currentRoom();
  if (!room) return false;
  return String(track?.addedBy || "") === String(room.me || "") || isHost(room);
}

/** Put the question to this page's person, if the song on is one to ask about. */
export function askAboutMatch(track = player.current?.()) {
  const id = String(track?.id || "");
  if (!id || !track.unverified || verifyAnswered(id) || askedFor === id) return;
  if (!mayAnswer(track)) return;
  const client = currentClient();
  if (!client) return;
  askedFor = id;
  closeCard();

  const inRoom = Boolean(player.inRoom?.());
  const settle = () => {
    track.unverified = false;
    closeCard();
  };
  const answer = async (correct) => {
    try {
      await client.verifyTrack(id, correct);
    } catch (error) {
      if (error?.status === 401) requireLogin();
      else banner(error?.message || String(error), "error");
      return;
    }
    settle();
    if (correct) {
      toast(`“${track.title || "The song"}” is marked as right.`);
      return;
    }
    // In a room the song is now without a source, and the room asks whoever
    // may answer to find one. Anywhere else the search opens here, and the
    // pick is played from where the song was.
    if (inRoom) return;
    findSourceDialog(track, {
      query: [track.title, (track.artists || [])[0]].filter(Boolean).join(" "),
      onDone: () => player.reloadCurrent?.(),
    });
  };

  card = h(
    "div",
    { class: "match-prompt", role: "alertdialog", "aria-label": "Is this the right song?" },
    h("span", { class: "match-prompt-icon" }, icon("warning", 18)),
    h("div", { class: "match-prompt-copy" },
      h("div", { class: "match-prompt-title", text: "Is this the right song?" }),
      h("div", { class: "subtitle", text: `We couldn’t match “${track.title || "this song"}” exactly, so this is our best guess.` })),
    h("div", { class: "match-prompt-actions" },
      h("button", { class: "btn small suggested", "data-action": "match-yes", text: "Yes", onclick: () => answer(true) }),
      h("button", { class: "btn small", "data-action": "match-no", text: "No", onclick: () => answer(false) }),
      h("button", {
        class: "btn small flat",
        "data-action": "match-check",
        text: "Listen to a clip",
        title: "Hear a bit of it from the middle",
        onclick: () => {
          closeCard();
          verifyDialog(track, { search: !inRoom, onDone: () => settle() });
        },
      }),
      h("button", { class: "btn small flat", "data-action": "match-later", text: "Later", onclick: () => closeCard() }))
  );
  document.body.appendChild(card);
}

if (typeof document !== "undefined") {
  player.on?.("track-changed", () => {
    // The card is about the song it was put up for.
    if (card && String(player.current?.()?.id || "") !== askedFor) closeCard();
    askAboutMatch();
  });
}
