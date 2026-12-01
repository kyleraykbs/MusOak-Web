// What a song's star says, everywhere it is drawn.
//
// A rating and being a favourite are two things. Rating a song says how much
// you like it; a favourite is one you would put on - by default the songs
// rated 4 stars and up, unless you said otherwise for that song. The star says
// which: gold for a favourite, deeper the higher it is rated; blue for a song
// you rated that is not one; nothing for a song you have not rated.
//
// Every star carries `data-star-track`, and every one is repainted the moment
// any rating changes, so a star drawn before the change is never left saying
// the old thing - which is how they came to disagree with each other.

import { state } from "./state.js";

/** The rating at or above which a song is a favourite unless its person said. */
export const FAVOURITE_FROM = 4;

const PALE_GOLD = "#f6dc8c";
const DEEP_GOLD = "#f0a500";

export function ratingOf(trackId) {
  return state.favorites instanceof Map ? state.favorites.get(String(trackId)) ?? null : null;
}

/** "auto", "yes" or "no". */
export function favouriteChoice(trackId) {
  const choice = state.favouriteChoices instanceof Map ? state.favouriteChoices.get(String(trackId)) : "";
  return choice === "yes" || choice === "no" ? choice : "auto";
}

export function isFavourite(trackId) {
  const choice = favouriteChoice(trackId);
  if (choice === "yes") return true;
  if (choice === "no") return false;
  const rating = ratingOf(trackId);
  return rating != null && rating >= FAVOURITE_FROM;
}

/** Gold, from pale at 4 stars to deep at 5. */
export function goldFor(rating) {
  const depth = rating != null && rating >= FAVOURITE_FROM ? Math.min(1, (rating - FAVOURITE_FROM) / (5 - FAVOURITE_FROM)) : 0.5;
  return `color-mix(in srgb, ${DEEP_GOLD} ${Math.round(depth * 100)}%, ${PALE_GOLD})`;
}

/** The star's colour for a song, or "" for a song with nothing to say. */
export function starColor(trackId) {
  if (isFavourite(trackId)) return goldFor(ratingOf(trackId));
  if (ratingOf(trackId) != null) return "var(--blue)";
  return "";
}

/** What the star's tooltip says. */
export function starLabel(trackId) {
  const rating = ratingOf(trackId);
  const rated = rating != null ? `Rated ${Number(rating).toFixed(1)}/5.0` : "Not rated";
  return isFavourite(trackId) ? `${rated} · a favourite` : rated;
}

/** Mark an element as a song's star and colour it now. `off` is its colour
 *  when the song has nothing to say. */
export function markStar(element, trackId, off = "") {
  if (!element) return element;
  element.dataset.starTrack = String(trackId || "");
  if (off) element.dataset.starOff = off;
  paintStar(element);
  return element;
}

function paintStar(element) {
  const id = element.dataset.starTrack;
  const color = starColor(id);
  element.style.color = color || element.dataset.starOff || "";
  if (element.classList.contains("mini-rating")) element.hidden = !color;
  if (element.tagName === "BUTTON") element.title = starLabel(id);
}

/** Repaint every star on the page. */
export function paintStars(root = typeof document === "undefined" ? null : document) {
  if (!root?.querySelectorAll) return;
  for (const element of root.querySelectorAll("[data-star-track]")) paintStar(element);
}
