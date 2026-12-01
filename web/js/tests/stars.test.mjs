// What a song's star says: gold for a favourite (deeper the higher it is
// rated), blue for a song only rated, nothing for one not rated.
import test from "node:test";
import assert from "node:assert/strict";

import { state } from "../state.js";
import { favouriteChoice, goldFor, isFavourite, starColor } from "../stars.js";

test("4 stars and up are favourites unless the song says otherwise", (t) => {
  const saved = { favorites: state.favorites, choices: state.favouriteChoices };
  t.after(() => { state.favorites = saved.favorites; state.favouriteChoices = saved.choices; });
  state.favorites = new Map([["low", 2.5], ["four", 4], ["five", 5], ["forced", 1], ["refused", 4.8]]);
  state.favouriteChoices = new Map([["forced", "yes"], ["refused", "no"]]);

  assert.equal(isFavourite("low"), false);
  assert.equal(isFavourite("four"), true);
  assert.equal(isFavourite("five"), true);
  assert.equal(isFavourite("forced"), true, "a low rating said to be a favourite is one");
  assert.equal(isFavourite("refused"), false, "a high rating said not to be is not");
  assert.equal(isFavourite("unknown"), false);
  assert.equal(favouriteChoice("unknown"), "auto");

  assert.equal(starColor("low"), "var(--blue)", "rated, not a favourite: blue");
  assert.equal(starColor("unknown"), "", "not rated: nothing");
  assert.match(starColor("four"), /color-mix/);
  assert.notEqual(goldFor(4), goldFor(5), "the gold deepens with the rating");
  assert.equal(starColor("refused"), "var(--blue)");
});
