// Going through what an import could not settle by itself.
//
// An import does not stop on a song it cannot find: it notes it and carries on,
// and so it does for a song it could only match loosely. At the end - or
// whenever somebody presses the card the import left behind - the notes are
// gone through here, one row a song: find the missing ones (with a clip of each
// result to listen to first), take a suggestion the server already had in the
// library, or say whether a loose match is the right song.

import { banner, currentClient, navigate, requireLogin } from "../app.js";
import { dialog, fmtDuration, h, mount, toast } from "../dom.js";
import { importJob, importReviewLeft, markReviewed, subscribeImports, dismissImport } from "../imports.js";
import { clipPlayer, findSourceDialog, verifyDialog } from "./sources.js";

function report(error) {
  if (error?.status === 401) {
    requireLogin();
    return;
  }
  banner(error?.message || String(error), "error");
}

/** The song a review row is about, in the shape the source dialogs take. */
function songOf(entry) {
  return {
    id: String(entry.trackId || ""),
    title: entry.title || "",
    artists: Array.isArray(entry.artists) ? entry.artists : [],
    durationMs: Number(entry.durationMs) || 0,
    unverified: entry.problem === "unsure",
  };
}

/**
 * Open the review of one import. Rows leave as they are settled; closing it
 * leaves the rest on the card above the queue button, and "Leave the rest"
 * forgets them.
 */
export function openImportReview(jobId) {
  const client = currentClient();
  const job = importJob(jobId);
  if (!client || !job) return null;
  const list = h("div", { class: "import-review-list" });
  const intro = h("p", { class: "dialog-intro" });
  let clip = null;
  const stopClip = () => {
    clip?.stop();
    clip?.slot.remove();
    clip = null;
  };

  const rowFor = (entry) => {
    const song = songOf(entry);
    const settle = () => {
      stopClip();
      markReviewed(job.id, song.id);
    };
    const meta = [song.artists.join(", "), song.durationMs ? fmtDuration(song.durationMs) : ""].filter(Boolean).join(" · ");
    const row = h("div", { class: `import-review-row ${entry.problem}`, "data-track": song.id });
    const head = h("div", { class: "import-review-head" },
      h("div", { class: "grow" },
        h("div", { class: "title", text: song.title || "A song" }),
        h("div", { class: "subtitle", text: meta })),
      h("span", {
        class: `import-review-problem ${entry.problem}`,
        text: entry.problem === "unsure" ? "Not an exact match" : "Not found",
      }));
    const actions = h("div", { class: "import-review-actions" });

    if (entry.problem === "unsure") {
      actions.append(h("button", {
        class: "btn small suggested",
        "data-action": "review-check",
        text: "Check it",
        title: "Listen to what we matched and say whether it is right",
        onclick: () => verifyDialog(song, {
          onDone: (answer) => {
            // A no opens the search; the row is settled once something is
            // picked there.
            if (answer !== "no") settle();
          },
        }),
      }));
    } else {
      const suggestion = entry.suggestion;
      if (suggestion?.variantId) {
        const name = [suggestion.title, (suggestion.artists || []).join(", ")].filter(Boolean).join(" — ");
        head.append(h("div", { class: "subtitle import-review-suggestion", text: `Maybe: ${name}` }));
        actions.append(
          h("button", {
            class: "btn small",
            "data-action": "review-listen",
            text: "Listen",
            onclick: () => {
              const mine = clip?.variantId === suggestion.variantId;
              stopClip();
              if (mine) return;
              const player = clipPlayer(client, suggestion.variantId, { durationMs: suggestion.durationMs });
              const slot = h("div", { class: "import-review-clip" }, player.node);
              row.append(slot);
              clip = { variantId: suggestion.variantId, stop: player.stop, slot };
            },
          }),
          h("button", {
            class: "btn small suggested",
            "data-action": "review-use",
            text: "Use it",
            onclick: async () => {
              try {
                await client.associateSource(song.id, suggestion);
              } catch (error) {
                report(error);
                return;
              }
              toast(`“${song.title}” can be played now.`);
              settle();
            },
          }));
      }
      actions.append(h("button", {
        class: `btn small${suggestion?.variantId ? "" : " suggested"}`,
        "data-action": "review-find",
        text: "Find it",
        title: "Search the platforms and pick the one it is",
        onclick: () => findSourceDialog(song, {
          query: [song.title, song.artists[0]].filter(Boolean).join(" "),
          onDone: () => settle(),
        }),
      }));
    }
    row.append(head, actions);
    return row;
  };

  const draw = () => {
    const live = importJob(job.id);
    const left = importReviewLeft(live);
    if (!left.length) {
      stopClip();
      mount(list, h("p", { class: "subtitle", text: "That’s all of them." }));
      intro.textContent = "Every song is settled.";
      return;
    }
    const missing = left.filter((entry) => entry.problem !== "unsure").length;
    const unsure = left.length - missing;
    const parts = [];
    if (missing) parts.push(`${missing} ${missing === 1 ? "song was" : "songs were"} not found`);
    if (unsure) parts.push(`${unsure} ${unsure === 1 ? "was" : "were"} only matched loosely`);
    intro.textContent = `${parts.join(", and ")}. Go through them here, or leave them for later: they wait on the card by the queue button.`;
    // Rows that are still there keep their place (and a clip that is playing);
    // settled ones go.
    const keep = new Set(left.map((entry) => String(entry.trackId)));
    for (const node of [...list.children]) {
      if (!keep.has(node.dataset?.track || "")) node.remove();
    }
    const shown = new Set([...list.children].map((node) => node.dataset?.track || ""));
    for (const entry of left) {
      if (!shown.has(String(entry.trackId))) list.append(rowFor(entry));
    }
  };

  const stop = subscribeImports((changed) => {
    if (changed.id === job.id && list.isConnected) draw();
  });
  const ref = dialog({
    title: job.title ? `Songs from “${job.title}”` : "Songs to look at",
    body: h("div", { class: "import-review" }, intro, list),
    actions: [
      {
        id: "review-leave",
        label: "Leave the rest",
        title: "Forget these: the songs stay in the playlist as they are",
        onClick: () => dismissImport(job.id),
      },
      job.playlistId
        ? { id: "review-open", label: "Open the playlist", onClick: () => navigate("playlist", { id: job.playlistId }) }
        : null,
      { id: "review-done", label: "Done", class: "suggested" },
    ].filter(Boolean),
    onClose: () => {
      stop();
      stopClip();
      const live = importJob(job.id);
      if (live && live.state !== "running" && !importReviewLeft(live).length) dismissImport(live.id);
    },
  });
  draw();
  return ref;
}
