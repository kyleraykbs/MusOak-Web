// The source picker: which file a song comes from.
//
// The playbar's pill opens this: every source the song has, the official ones
// on top, then the ones people uploaded, each beside its votes. Picking one
// saves it to your account, which is what decides what plays from then on, and
// the last entry hands the song to the Manage tab to upload a file of your own.

import { banner, currentClient, navigate, requireLogin } from "../app.js";
import { state } from "../state.js";
import { clear, h, icon, iconButton, mount, dialog, toast, loadingState, menuNotice, skeletonRows } from "../dom.js";
import { player } from "../player.js";
import { platformFilter, enabledPlatforms } from "../platforms.js";

/**
 * The way out of a song with no source.
 *
 * Some songs arrive as metadata that matched nothing anywhere: they sit in a
 * playlist with nothing to play. This searches the platforms - through the same
 * filter the search page has - and attaches whichever result is picked to that
 * song, so it becomes playable where it stands rather than having to be found
 * again by name.
 *
 * `query` prefills the box and runs it: a caller that already knows the song's
 * name - the room, when it reaches a song with no source - has nothing to gain
 * from making somebody type it. The handle comes back so the caller can take
 * the question down again when it stops being about anything.
 */
export function findSourceDialog(track, { onDone, onClose, query = "", intro = "" } = {}) {
  const client = currentClient();
  if (!client || !track?.id) return;

  const input = h("input", {
    class: "input",
    type: "search",
    placeholder: "Search the platforms\u2026",
    onkeydown: (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        run();
      }
    },
  });
  let filter = platformFilter({ providers: [] });
  const filterRow = h("div", { class: "search-filter" }, filter.node);
  const note = h("div", { class: "subtitle search-status", role: "status" });
  const results = h("div", { class: "find-source-results" });
  let searchGeneration = 0;

  // One clip at a time, under the row it belongs to.
  let preview = null;
  const stopPreview = () => {
    preview?.clip.stop();
    preview?.slot.remove();
    preview = null;
  };

  /** One result: a rendition a provider offers, ready to be attached, with a
   *  clip of it to listen to first. */
  const candidateRow = (group, variant) => {
    const title = variant.title || group.track?.title || "";
    const artists = (variant.artists || group.track?.artists || []).join(", ");
    const pick = h(
      "button",
      {
        class: "menu-item find-source-row",
        title: "Use this one",
        onclick: () => attach(variant, title, artists),
      },
      h("span", { class: "find-source-provider", text: variant.provider || "" }),
      h("span", { class: "find-source-copy" },
        h("span", { text: title }),
        artists ? h("span", { class: "subtitle", text: ` \u00b7 ${artists}` }) : null
      ),
      h("span", { class: "subtitle", text: fmtDuration(variant.durationMs || 0) })
    );
    const row = h("div", { class: "find-source-candidate" });
    const listen = variant.id
      ? iconButton("play", {
          class: "btn flat small find-source-listen",
          title: "Listen to a bit of it",
          onclick: () => {
            const mine = preview?.variantId === variant.id;
            stopPreview();
            if (mine) return;
            const clip = clipPlayer(client, variant.id, { durationMs: variant.durationMs });
            const slot = h("div", { class: "find-source-clip" }, clip.node);
            row.after(slot);
            preview = { variantId: variant.id, clip, slot };
          },
        })
      : null;
    if (listen) listen.dataset.action = "preview";
    row.append(listen || h("span"), pick);
    return row;
  };

  const attach = async (variant, title, artists) => {
    note.textContent = `Attaching ${title}\u2026`;
    try {
      await client.associateSource(track.id, {
        provider: variant.provider,
        providerTrackId: variant.providerTrackId,
        title: variant.title || title,
        artists: variant.artists || [],
        album: variant.album || "",
        durationMs: variant.durationMs || 0,
      });
      toast(`${title} is now a source of this song.`);
      stopPreview();
      close();
      onDone?.();
    } catch (error) {
      note.textContent = error?.message || String(error);
    }
  };

  const run = async () => {
    const query = input.value.trim();
    if (!query) return;
    const mine = ++searchGeneration;
    note.textContent = "Searching…";
    mount(results, loadingState("Searching…"));
    try {
      const answer = await client.search(query, 25, filter.selected());
      if (mine !== searchGeneration) return;
      const rows = [];
      for (const group of answer.groups || []) {
        if (group?.userUpload) continue;
        for (const variant of group.variants || []) {
          if (variant?.downloadable) rows.push(candidateRow(group, variant));
        }
      }
      if (!rows.length) {
        note.textContent = "Nothing playable matched. Try the other platforms, or a different spelling.";
        mount(results);
        return;
      }
      note.textContent = "";
      mount(results, rows);
    } catch (error) {
      if (mine !== searchGeneration) return;
      note.textContent = error?.message || String(error);
      mount(results);
    }
  };

  const { close } = dialog({
    title: "Find a source",
    body: h(
      "div",
      { class: "find-source" },
      h("p", {
        text: intro || `\u201c${track.title || "This song"}\u201d has no source that can be played. Search the platforms and pick the one it is.`,
      }),
      filterRow,
      h("div", { class: "find-source-toolbar" }, input, h("button", { class: "btn", text: "Search", onclick: run })),
      note,
      results
    ),
    actions: [{ label: "Close", onClick: () => close() }],
    onClose: () => {
      stopPreview();
      onClose?.();
    },
    onOpen: () => {
      input.focus();
      if (query) {
        input.value = query;
        run();
      }
    },
  });

  // The filter cannot offer platforms until the server has said which it has.
  client
    .providers()
    .then((answer) => {
      const list = enabledPlatforms(answer);
      if (!list.length) return;
      filter = platformFilter({ providers: list, preferred: state.user?.searchPlatforms });
      filterRow.replaceChildren(filter.node);
    })
    .catch(() => {});

  return { close };
}

/**
 * A clip of one rendition, to listen to before saying it is the song.
 *
 * It is the whole file in an audio element with its own controls, so it can be
 * scrubbed anywhere, started a third of the way in - past the intro, where a
 * song is most itself. The rendition may not be on the server yet: it is
 * fetched first, and the clip says so while it waits.
 *
 * The page's own player is quiet while the clip plays - paused outside a room,
 * muted in one (a room's song is not this page's to stop) - and is given back
 * as it was when the clip stops.
 */
export function clipPlayer(client, variantId, { durationMs = 0 } = {}) {
  const note = h("div", { class: "subtitle clip-note", role: "status", text: "Getting the song ready…" });
  const audio = h("audio", { class: "clip-audio", controls: true, preload: "auto" });
  const node = h("div", { class: "clip-player" }, note, audio);
  let stopped = false;
  let quieted = null;

  const quiet = () => {
    if (quieted) return;
    const inRoom = Boolean(player.inRoom?.());
    quieted = { inRoom, wasPlaying: !player.isPaused?.(), wasMuted: Boolean(player.muted?.()) };
    if (inRoom) {
      if (!quieted.wasMuted) player.setMuted?.(true, { remember: false });
    } else if (quieted.wasPlaying) {
      player.pause?.();
    }
  };
  const giveBack = () => {
    const was = quieted;
    quieted = null;
    if (!was) return;
    if (was.inRoom) {
      if (!was.wasMuted) player.setMuted?.(false);
    } else if (was.wasPlaying) {
      player.resume?.();
    }
  };
  audio.addEventListener("play", quiet);
  audio.addEventListener("pause", giveBack);
  audio.addEventListener("ended", giveBack);
  audio.addEventListener("loadedmetadata", () => {
    const length = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : Number(durationMs) / 1000;
    if (length > 20) audio.currentTime = Math.floor(length / 3);
  });

  Promise.resolve()
    .then(() => client.startDownload(variantId, true))
    .then(() => {
      if (stopped) return;
      note.textContent = "";
      audio.src = client.mediaUrl(variantId);
      return audio.play().catch(() => {
        note.textContent = "Press play to listen.";
      });
    })
    .catch((error) => {
      if (stopped) return;
      note.textContent = `This one could not be fetched: ${error?.message || error}`;
    });

  return {
    node,
    stop() {
      stopped = true;
      audio.pause();
      audio.removeAttribute("src");
      audio.load?.();
      giveBack();
    },
  };
}

/** Somebody has answered a loose match's question this session: it is not
 *  asked again when the song comes round. */
const answered = new Set();

export function verifyAnswered(trackId) {
  return answered.has(String(trackId || ""));
}

/**
 * Is this the right song? A loose match plays with a warning until somebody
 * says, and this is where they say: a clip of what was found beside what was
 * asked for, and yes or no. No takes that source away and opens the search, so
 * the right one can be picked - with clips of those too.
 *
 * `onDone(answer)` hears "yes", "no" (and the search was opened) or "picked"
 * (a source was attached from that search).
 */
export function verifyDialog(track, { onDone, search = true } = {}) {
  const client = currentClient();
  if (!client || !track?.id) return null;
  const wanted = [track.title || "This song", (track.artists || []).join(", ")].filter(Boolean).join(" \u2014 ");
  let clip = null;
  let closed = false;
  const clipSlot = h("div", { class: "verify-clip" }, h("p", { class: "subtitle", text: "Finding what we matched…" }));
  const found = h("div", { class: "subtitle verify-found", text: "" });
  // A row that came from a room or an import knows the song is unverified but
  // not which source it is: the track says.
  Promise.resolve(track.unverifiedVariantId ? track : client.track(track.id))
    .then((full) => {
      const variantId = String(full?.unverifiedVariantId || "");
      if (closed) return;
      if (!variantId) {
        mount(clipSlot, h("p", { class: "subtitle", text: "This song has been settled already." }));
        return;
      }
      clip = clipPlayer(client, variantId, { durationMs: track.durationMs || full?.durationMs });
      mount(clipSlot, clip.node);
      return client.sources?.(track.id).then((payload) => {
        const source = (payload?.sources || []).find((entry) => String(entry.variantId || "") === variantId);
        if (!source) return;
        const name = [source.title, (source.artists || []).join(", ")].filter(Boolean).join(" \u2014 ");
        found.textContent = `Found: ${name}${source.provider ? ` (${source.provider})` : ""}${source.durationMs ? ` \u00b7 ${fmtDuration(source.durationMs)}` : ""}`;
      });
    })
    .catch(() => {
      if (!closed) mount(clipSlot, h("p", { class: "subtitle", text: "The match could not be read." }));
    });
  const answer = async (correct) => {
    answered.add(String(track.id));
    try {
      await client.verifyTrack(track.id, correct);
    } catch (error) {
      if (error?.status === 401) {
        requireLogin();
        return;
      }
      banner(error?.message || String(error), "error");
      return;
    }
    if (correct) {
      toast(`\u201c${track.title || "The song"}\u201d is marked as right.`);
      onDone?.("yes");
      return;
    }
    onDone?.("no");
    // In a room the song goes back to having no source, and the room asks
    // whoever may answer: a second search here would be the same question twice.
    if (!search) return;
    findSourceDialog(track, {
      query: [track.title, (track.artists || [])[0]].filter(Boolean).join(" "),
      onDone: () => onDone?.("picked"),
    });
  };
  const ref = dialog({
    title: "Is this the right song?",
    body: h(
      "div",
      { class: "verify-song" },
      h("p", { class: "dialog-intro", text: "We couldn\u2019t match this song exactly, so this is our best guess. Have a listen." }),
      h("div", { class: "verify-wanted" }, h("span", { class: "subtitle", text: "Looking for: " }), h("span", { text: `${wanted}${track.durationMs ? ` \u00b7 ${fmtDuration(track.durationMs)}` : ""}` })),
      found,
      clipSlot
    ),
    actions: [
      { label: "Not now" },
      { id: "verify-no", label: "No, find it", onClick: () => answer(false) },
      { id: "verify-yes", label: "Yes, that\u2019s it", class: "suggested", onClick: () => answer(true) },
    ],
    onClose: () => {
      closed = true;
      clip?.stop();
    },
  });
  return ref;
}

/**
 * The warning a loosely matched song carries in a list: a button that opens
 * the question. `mayAnswer: false` draws the mark alone - in a room the song is
 * whoever queued it's to settle, or the host's.
 */
export function unverifiedMark(track, { mayAnswer = true, onDone, search = true } = {}) {
  if (!track?.unverified) return null;
  const label = "We couldn\u2019t match this song exactly. Check it";
  if (!mayAnswer) {
    return h("span", { class: "unverified-mark", title: "We couldn\u2019t match this song exactly", "aria-label": "not matched exactly" }, icon("warning", 14));
  }
  const mark = iconButton("warning", {
    class: "btn flat small unverified-mark",
    title: label,
    onclick: (event) => {
      event.stopPropagation();
      verifyDialog(track, {
        search,
        onDone: (answer) => {
          // Answered: the row stops asking, whatever the list does next.
          track.unverified = false;
          mark.remove();
          onDone?.(answer);
        },
      });
    },
  });
  // iconButton takes no other attributes: the handle tests and styles use.
  mark.dataset.action = "verify";
  return mark;
}

/** A duration as m:ss, for a result row. */
function fmtDuration(ms) {
  const total = Math.max(0, Math.round((Number(ms) || 0) / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = String(total % 60).padStart(2, "0");
  return `${minutes}:${seconds}`;
}

/** A source's score: what orders the two groups. */
export function netVotes(source) {
  return (Number(source?.upvotes) || 0) - (Number(source?.downvotes) || 0);
}

/** What a source is called: the person who uploaded it, or the provider. */
export function sourceLabel(source) {
  if (!source) return "";
  let name = "";
  if (!source.official) {
    const uploader = source.uploader || {};
    name = uploader.displayName || uploader.username || "";
  }
  if (!name) name = String(source.provider || "source");
  // One song can have two copies from one place - two uploads by one person, or
  // two ytmusic renditions - and the name alone draws the same row twice. Their
  // lengths are what differ, so the length is what names them apart.
  const ms = Number(source.durationMs) || 0;
  return ms > 0 ? `${name} \u00b7 ${fmtDuration(ms)}` : name;
}

/**
 * The sources as the picker shows them: the official ones first, then the
 * uploaded ones, each group by net votes descending. The server's own order
 * decides ties, so a source never jumps around between two loads.
 */
export function groupSources(sources) {
  const list = Array.isArray(sources) ? sources : [];
  const ranked = list
    .map((source, index) => ({ source, index }))
    .sort((left, right) => {
      const official =
        Number(Boolean(right.source.official)) - Number(Boolean(left.source.official));
      if (official) return official;
      const votes = netVotes(right.source) - netVotes(left.source);
      if (votes) return votes;
      return left.index - right.index;
    })
    .map((entry) => entry.source);
  return {
    official: ranked.filter((source) => source.official),
    user: ranked.filter((source) => !source.official),
  };
}

/**
 * The source in use: the one saved to the account, else the default one, else
 * the first source there is.
 */
export function pickSource(sources, preferredVariantId = "") {
  const list = Array.isArray(sources) ? sources : [];
  if (preferredVariantId) {
    const preferred = list.find((source) => source.variantId === preferredVariantId);
    if (preferred) return preferred;
  }
  const flagged = list.find((source) => source.default);
  if (flagged) return flagged;
  return list[0] || null;
}

/**
 * The picker, anchored under the playbar's source pill.
 *
 * `onChange` is told when a source was picked, so the bar can say so at once.
 * Returns {close, node}.
 */
export function openSourcePicker(anchor, track, onChange = null, { playingVariantId = "" } = {}) {
  if (!anchor || !track?.id) return null;

  const panel = h("div", { class: "popover source-popover-pending", role: "menu", "aria-busy": "true" });
  const data = { sources: [], preferredVariantId: "", notice: "" };
  let loadGeneration = 0;
  let closed = false;

  const close = () => {
    if (closed) return;
    closed = true;
    document.removeEventListener("mousedown", onOutside, true);
    document.removeEventListener("keydown", onKey);
    window.removeEventListener("resize", close);
    window.removeEventListener("scroll", close, true);
    window.visualViewport?.removeEventListener("resize", place);
    window.visualViewport?.removeEventListener("scroll", place);
    panel.remove();
  };
  const onOutside = (event) => {
    if (!panel.contains(event.target) && event.target !== anchor) close();
  };
  const onKey = (event) => {
    if (event.key === "Escape") close();
  };

  // The part of the screen you can actually see. The app shell is measured the
  // same way, so the two agree on where the bar has ended up.
  const viewport = () => {
    const view = window.visualViewport;
    return view
      ? { top: view.offsetTop, left: view.offsetLeft, width: view.width, height: view.height }
      : { top: 0, left: 0, width: window.innerWidth, height: window.innerHeight };
  };

  const place = () => {
    panel.classList.remove("source-popover-pending");
    const view = viewport();
    const box = anchor.getBoundingClientRect();
    const size = panel.getBoundingClientRect();
    const top = Math.min(box.bottom + 6, view.top + view.height - size.height - 10);
    const left = Math.max(view.left + 8, Math.min(box.left, view.left + view.width - size.width - 10));
    panel.style.top = `${Math.max(view.top + 8, top)}px`;
    panel.style.left = `${left}px`;
  };

  const report = (error) => {
    if (error?.status === 401) requireLogin();
    else banner(error?.message || String(error), "error");
  };

  const load = async () => {
    const client = currentClient();
    const mine = ++loadGeneration;
    if (!client) {
      if (closed) return;
      data.notice = "no server selected";
      render();
      return;
    }
    try {
      const { sources, preferredVariantId } = await client.sources(track.id);
      if (closed || mine !== loadGeneration) return;
      data.sources = sources;
      data.preferredVariantId = preferredVariantId;
      data.notice = "";
    } catch (error) {
      if (closed || mine !== loadGeneration) return;
      report(error);
      data.notice = error?.message || "could not load the sources";
    }
    panel.removeAttribute("aria-busy");
    // What was just loaded is drawn: without this the panel sits on "Loading
    // sources" with the list in hand.
    render();
  };

  const pick = async (source) => {
    const variantId = String(source.variantId || "");
    if (!variantId) return;
    // The marker moves at once, so the pick is visible where it was made.
    data.preferredVariantId = variantId;
    render();
    try {
      await currentClient().preferVariant(track.id, variantId);
    } catch (error) {
      report(error);
    }
    // Tell the bar only once the server has it. The bar re-reads the sources
    // when it hears, and a read that beats the write reports the source that
    // was chosen before - which is what "it shows one behind" was.
    onChange?.(variantId);
    await load();
  };

  const vote = async (source, value) => {
    const variantId = String(source.variantId || "");
    if (!variantId) return;
    // Voting the same way again withdraws the vote, as on the playbar.
    const wanted = Number(source.myVote || 0) === value ? 0 : value;
    source.myVote = wanted;
    render();
    try {
      await currentClient().voteVariant(variantId, wanted);
    } catch (error) {
      report(error);
    }
    await load();
  };

  const voteButton = (source, value) => {
    const label = value > 0 ? "Upvote this source" : "Downvote this source";
    return h(
      "button",
      {
        class: "btn flat small",
        title: label,
        "aria-label": label,
        "aria-pressed": Number(source.myVote || 0) === value ? "true" : "false",
        onclick: () => vote(source, value),
      },
      icon(value > 0 ? "up" : "down", 14),
      h("span", { text: String(value > 0 ? Number(source.upvotes) || 0 : Number(source.downvotes) || 0) })
    );
  };

  const row = (source, current) => {
    const inUse = Boolean(current && current.variantId === source.variantId);
    return h(
      "div",
      { class: "source-row" },
      h(
        "button",
        {
          class: "btn flat small source-row-main",
          title: source.title || "",
          onclick: () => pick(source),
        },
        h("span", { class: "source-row-label", text: sourceLabel(source) }),
        inUse ? h("span", { class: "tag source-row-tag", text: "default" }) : null,
        // What is playing right now, which in a room is the room's rendition
        // and not necessarily this member's preference.
        String(source.variantId) === String(playingVariantId)
          ? h("span", { class: "tag source-row-tag", text: "playing" })
          : null,
        // A source this server cannot fetch is still worth preferring - it is
        // where the song is, if the app ever has it - but it will not play.
        source.downloadable === false
          ? h("span", { class: "subtitle source-row-unplayable", text: "not playable" })
          : null
      ),
      voteButton(source, 1),
      voteButton(source, -1)
    );
  };

  const render = () => {
    clear(panel);
    const { official, user } = groupSources(data.sources);
    const current = pickSource(data.sources, data.preferredVariantId);

    if (!data.sources.length) {
      panel.appendChild(
        data.notice
          ? menuNotice(data.notice)
          : h("div", { class: "source-loading" }, skeletonRows(3, { artwork: false }), h("span", { class: "loading-caption", text: "Loading sources…" }))
      );
    }
    for (const source of official) panel.appendChild(row(source, current));
    if (official.length && user.length) panel.appendChild(h("div", { class: "menu-separator" }));
    for (const source of user) panel.appendChild(row(source, current));
    if (data.sources.length) panel.appendChild(h("div", { class: "menu-separator" }));

    panel.appendChild(
      h(
        "button",
        {
          class: "menu-item",
          onclick: () => {
            close();
            // The song has a source now: the picker reloads, and the bar is
            // told so it can retry a track that failed for want of one.
            findSourceDialog(track, {
              onDone: () => {
                load();
                onChange?.();
              },
            });
          },
        },
        h("span", { class: "source-action-icon" }, icon("search", 14)),
        "Find a source\u2026"
      )
    );
    panel.appendChild(
      h(
        "button",
        {
          class: "menu-item",
          onclick: () => {
            close();
            navigate("manage", { associateTrackId: track.id });
          },
        },
        h("span", { class: "source-action-icon" }, icon("upload", 14)),
        "Upload a source\u2026"
      )
    );
    if (!closed) place();
  };

  document.body.appendChild(panel);
  render();
  setTimeout(() => {
    if (closed) return;
    document.addEventListener("mousedown", onOutside, true);
    document.addEventListener("keydown", onKey);
    window.addEventListener("resize", close);
    window.addEventListener("scroll", close, true);
    // A phone's chrome sliding away, or the keyboard, changes the visible area
    // without a window resize: follow it, so the panel stays above the bar.
    window.visualViewport?.addEventListener("resize", place);
    window.visualViewport?.addEventListener("scroll", place);
  });
  load();

  return { close, node: panel };
}
