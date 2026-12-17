// The DOM helpers every view builds with.
//
// Two rules hold everywhere in this app: text from the server is set as a text
// node (never innerHTML), and colours come from theme.css, never from code.

/**
 * h("div", {class: "row", onclick: fn}, "text", childNode)
 * Props: class, text, style (object), dataset, onclick…, everything else is an
 * attribute. `null`/`false`/`undefined` children are skipped.
 */
export function h(tag, props = null, ...children) {
  const node = document.createElement(tag);
  if (props) {
    for (const [key, value] of Object.entries(props)) {
      if (value === null || value === undefined || value === false) continue;
      if (key === "class") node.className = value;
      else if (key === "text") node.textContent = String(value);
      else if (key === "style" && typeof value === "object") Object.assign(node.style, value);
      else if (key === "dataset") Object.assign(node.dataset, value);
      else if (key.startsWith("on") && typeof value === "function") {
        node.addEventListener(key.slice(2), value);
      } else if (key === "value" || key === "checked" || key === "disabled") {
        node[key] = value;
      } else node.setAttribute(key, value === true ? "" : String(value));
    }
  }
  append(node, children);
  if (props && typeof props.onclick === "function") reachable(node);
  return node;
}

/**
 * A clickable row that a keyboard can reach and press.
 *
 * Song, album and playlist rows are `div.row.clickable` with a click handler,
 * which a mouse or a finger can use and a keyboard cannot: they were never in
 * the tab order, so the focus ring theme.css draws for them never showed. A row
 * that names its own tabindex or role keeps what it says. Enter and Space press
 * the row itself, not a button inside it, and are kept from the page's own
 * Space-to-pause.
 */
function reachable(node) {
  if (!node.classList?.contains?.("clickable") || typeof node.hasAttribute !== "function") return;
  if (node.tagName === "BUTTON" || node.tagName === "A") return;
  if (!node.hasAttribute("tabindex")) node.tabIndex = 0;
  if (!node.hasAttribute("role")) node.setAttribute("role", "button");
  node.addEventListener("keydown", (event) => {
    if (event.target !== node || (event.key !== "Enter" && event.key !== " ")) return;
    event.preventDefault();
    event.stopPropagation();
    node.click();
  });
}

function append(node, children) {
  for (const child of children) {
    if (child === null || child === undefined || child === false || child === "") continue;
    if (Array.isArray(child)) append(node, child);
    else if (child instanceof Node) node.appendChild(child);
    else node.appendChild(document.createTextNode(String(child)));
  }
}

/**
 * A pair of handlers that only lets a click through when the press did not move:
 * `{onpointerdown, onclick}`, the shape h() attaches.
 *
 * A list that scrolls under the finger still fires a click when the finger
 * lifts, so a scroll is read as a tap - and on a queue that means the song under
 * the thumb starts playing. Ten pixels is a thumb's tremor rather than a
 * gesture; anything past it was a scroll, and the click is dropped.
 *
 * The `on` is not decoration: h() attaches a listener only for a prop that names
 * an event that way, and a bare `click` is an attribute nothing ever calls. The
 * queue's rows were unclickable for as long as this returned the bare names.
 */
export function tapOnly(handler, { slop = 10 } = {}) {
  let start = null;
  return {
    onpointerdown: (event) => {
      start = { x: Number(event.clientX) || 0, y: Number(event.clientY) || 0 };
    },
    onclick: (event) => {
      const from = start;
      start = null;
      if (from) {
        const moved = Math.abs((Number(event.clientX) || 0) - from.x) + Math.abs((Number(event.clientY) || 0) - from.y);
        if (moved > slop) return;
      }
      handler(event);
    },
  };
}

/** A text node, for the rare case h() is not the right shape. */
export function text(value) {
  return document.createTextNode(value === null || value === undefined ? "" : String(value));
}

export function clear(node) {
  while (node.firstChild) node.removeChild(node.firstChild);
  return node;
}

export function mount(parent, ...children) {
  clear(parent);
  append(parent, children);
  return parent;
}

/** A stable loading block used by views before their first answer arrives. */
export function loadingState(label = "Loading…") {
  return h(
    "div",
    { class: "loading-state", role: "status", "aria-live": "polite" },
    h("span", { class: "loading-spinner", "aria-hidden": "true" }),
    h("span", { text: label })
  );
}

/** A fixed-height skeleton list that reserves row geometry during slow reads. */
export function skeletonRows(count = 4, { artwork = true } = {}) {
  return h("div", { class: "skeleton-list", "aria-hidden": "true" },
    Array.from({ length: Math.max(1, count) }, () => h("div", { class: "skeleton-row" },
      artwork ? h("span", { class: "skeleton-art" }) : null,
      h("span", { class: "skeleton-copy" }, h("span", { class: "skeleton-line wide" }), h("span", { class: "skeleton-line" })),
      h("span", { class: "skeleton-time" })
    ))
  );
}

/** A consistent panel heading for views that mix title, count, and actions. */
export function panelHeading(title, subtitle = "", ...actions) {
  return h("div", { class: "panel-heading" },
    h("div", { class: "grow" }, h("div", { class: "section-title", text: title }), subtitle ? h("div", { class: "subtitle", text: subtitle }) : null),
    actions
  );
}

const artworkLoads = new Map();

/** How many times a cover that did not answer is asked for again, and how long
 *  the first wait is.
 *
 *  The server answers "not yet" (404, never kept) while it is fetching a cover
 *  from the provider, so a row drawn a moment too early used to show the
 *  fallback icon for the rest of the visit: the miss was remembered as a
 *  failure and nothing asked again. Three attempts over a few seconds is enough
 *  for a fetch that was already running, and a cover that truly has none ends on
 *  the fallback as before. */
const ART_ATTEMPTS = 3;
const ART_RETRY_MS = 1200;

/**
 * One consistent artwork element. Stable dimensions prevent layout jumps;
 * shared load state avoids repeating failure work when the same cover appears
 * in queue, search, profile, and playlist panels.
 */
export function artworkImage(src, { className = "art", alt = "", eager = false } = {}) {
  if (!src) return null;
  const loaded = artworkLoads.get(src);
  if (loaded === "failed") return artworkFallback(className, alt);
  const image = h("img", {
    class: className,
    src,
    alt,
    loading: eager ? "eager" : "lazy",
    decoding: eager ? "sync" : "async",
    fetchpriority: eager ? "high" : "low",
    onload: (event) => {
      if (!event.currentTarget.isConnected) return;
      artworkLoads.set(src, "loaded");
      delete event.currentTarget.dataset.loading;
      event.currentTarget.dataset.loaded = "true";
    },
    onerror: (event) => {
      const image = event.currentTarget;
      if (!image.isConnected) return;
      const attempt = Number(image.dataset.attempt || 0) + 1;
      if (attempt < ART_ATTEMPTS) {
        image.dataset.attempt = String(attempt);
        // The URL that failed is not kept by the browser (the server says
        // no-store), but assigning the same value again is a no-op, so the ask
        // after a wait carries one parameter that makes it a new request.
        setTimeout(() => {
          if (!image.isConnected) return;
          image.src = attemptedUrl(src, attempt);
        }, ART_RETRY_MS * attempt);
        return;
      }
      artworkLoads.set(src, "failed");
      image.replaceWith(artworkFallback(className, alt));
    },
  });
  if (loaded === "loaded") image.dataset.loaded = "true";
  // The picture is fetched after the row is drawn, so its slot says it is
  // coming: a list on a slow connection shows every song, not one song per
  // image timeout.
  else image.dataset.loading = "true";
  return image;
}

/** The same cover URL, asked for again: one parameter that makes it new. */
function attemptedUrl(src, attempt) {
  return `${src}${src.includes("?") ? "&" : "?"}r=${attempt}`;
}

export function artworkFallback(className, alt) {
  return h("span", { class: `${className} art-fallback`, role: alt ? "img" : null, "aria-label": alt || "Artwork unavailable" }, icon("note", 18));
}

/**
 * Append children in order, without waiting for their images.
 *
 * A row is what it says - title, artists, length - and its artwork arrives when
 * the connection lets it. Waiting for each picture before appending the next
 * row is what turned a slow network into a list that took six seconds a song:
 * the details were in hand and the list was held back for the illustration.
 *
 * Rows are appended in chunks with a breath between them so a long list paints
 * as it fills instead of blocking one frame for all of it.
 */
export async function appendProgressively(parent, rows, { isCurrent = () => true, chunk = 25 } = {}) {
  const list = rows || [];
  for (let at = 0; at < list.length; at += chunk) {
    if (!isCurrent()) return false;
    for (const row of list.slice(at, at + chunk)) parent.appendChild(row);
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  return true;
}

/**
 * A function that runs `fn` at most once per frame.
 *
 * Repainting a view is expensive and the events that ask for it arrive in
 * bursts - a phone returning to a tab is handed everything it missed at once.
 * A frame coalesces those into one repaint, and none are painted while the tab
 * is hidden, so coming back costs exactly one.
 *
 * requestAnimationFrame is also the one path that stops when a tab is frozen
 * or throttled, and a page whose frames never come would otherwise freeze at
 * the numbers from the moment it last painted - a room that queued three songs
 * would keep showing empty panels until some click happened to repaint it.
 * The timer fallback renders when no frame has, so correctness never depends
 * on the compositor being awake; the frame path stays first so a visible page
 * still coalesces a burst into one.
 */
const FRAME_FALLBACK_MS = 250;

export function scheduleFrame(fn) {
  let queued = false;
  const run = () => {
    queued = false;
    fn();
  };
  return () => {
    if (queued) return;
    queued = true;
    let timer = setTimeout(() => {
      timer = 0;
      if (!queued) return;
      run();
    }, FRAME_FALLBACK_MS);
    if (typeof requestAnimationFrame === "function") {
      requestAnimationFrame(() => {
        if (!timer) return;
        clearTimeout(timer);
        timer = 0;
        run();
      });
    }
  };
}

/** Replace everything in `parent` with what `build()` returns. */
export function render(parent, build) {
  clear(parent);
  const built = build();
  append(parent, [built]);
  return built;
}

/**
 * A modal. Actions are [{label, class?, onClick}]; onClick returning `false`
 * keeps the dialog open (an action that failed and wants to say so).
 * Escape and a backdrop click close it. Returns {close, node}.
 *
 * `onClose` is told once, however the dialog went: a button, Escape, the
 * backdrop, the close cross, or a caller's own `close()`. Anything waiting on
 * an answer settles there - a promise that only its buttons could resolve is a
 * promise a click beside the dialog leaves pending for ever.
 */
export function dialog({ title, body, actions = [], onOpen, onClose, closeButton = false }) {
  const backdrop = h("div", { class: "dialog-backdrop", role: "presentation" });
  const opener = document.activeElement;
  let closed = false;
  // The backdrop is mounted on body below; views cannot create a competing
  // stacking context around this modal.
  const close = () => {
    if (closed) return;
    closed = true;
    document.removeEventListener("keydown", onKey);
    backdrop.remove();
    if (!document.querySelector(".dialog-backdrop")) document.body.classList.remove("modal-open");
    if (opener?.isConnected && typeof opener.focus === "function") opener.focus();
    onClose?.();
  };
  const onKey = (event) => {
    if (event.key === "Escape") close();
  };
  const panel = h(
    "div",
    { class: "dialog", role: "dialog", "aria-modal": "true", "aria-labelledby": title ? "dialog-title" : null, tabindex: "-1" },
    closeButton
      ? iconButton("cross", { title: "Close", class: "btn flat round dialog-close", onclick: () => close() })
      : null,
    title ? h("h2", { text: title, id: "dialog-title" }) : null,
    body,
    h("div", { class: "actions" }, actions.map((action) => h("button", {
      type: "button",
      id: action.id || null,
      class: `btn ${action.class || ""}`.trim(),
      text: action.label,
      dataset: action.id ? { action: action.id } : null,
      onclick: async (event) => {
        event.preventDefault();
        event.stopPropagation();
        const keep = action.onClick ? await action.onClick(event) : undefined;
        if (keep !== false && action.keepOpen !== true) close();
      },
    })))
  );
  backdrop.addEventListener("mousedown", (event) => {
    if (event.target === backdrop) close();
  });
  document.addEventListener("keydown", onKey);
  document.body.classList.add("modal-open");
  backdrop.appendChild(panel);
  document.body.appendChild(backdrop);
  panel.focus?.();
  onOpen?.(panel, close);
  return { close, node: panel };
}
let menuAnchor = null;

export function popover(anchor, items) {
  const reopening = menuAnchor === anchor && document.querySelector(".popover");
  document.querySelectorAll(".popover").forEach((node) => node.remove());
  menuAnchor = null;
  if (reopening) return null;
  const main = (item) =>
    h("button", {
      class: "menu-item",
      role: "menuitem",
      disabled: item.disabled,
      title: item.title || "",
      onclick: async (event) => {
        event.stopPropagation();
        if (item.disabled) return;
        close();
        await item.onClick?.();
      },
    }, h("span", { style: { width: "18px", textAlign: "center" }, text: item.icon || (item.checked ? "*" : "") }), item.label);

  const menu = h(
    "div",
    { class: "popover", role: "menu" },
    items.map((item) => {
      if (item.separator) return h("div", { class: "menu-separator" });
      if (item.header) return menuNotice(item.header);
      if (!item.trailing) return main(item);
      const trailing = Array.isArray(item.trailing) ? item.trailing : [item.trailing];
      return h(
        "div",
        { class: "menu-row" },
        main(item),
        trailing.filter(Boolean).map((action) =>
          h("button", {
            class: "menu-item trailing",
            title: action.title || "",
            "aria-label": action.title || "Action",
            onclick: async (event) => {
              event.stopPropagation();
              close();
              await action.onClick?.();
            },
          }, icon(action.icon || "cross", 15))
        )
      );
    })
  );
  document.body.appendChild(menu);
  const box = anchor.getBoundingClientRect();
  const size = menu.getBoundingClientRect();
  // Below the button when it fits, above it when it does not: clamping a menu
  // that is opened from the player bar would drop it on top of the button that
  // opened it. The player bar is at the bottom of the window, so this is the
  // common case there.
  const below = box.bottom + 6;
  const above = box.top - size.height - 6;
  const top = below + size.height + 10 <= window.innerHeight ? below : above;
  const left = Math.max(8, Math.min(box.left, window.innerWidth - size.width - 10));
  menu.style.top = `${Math.max(8, top)}px`;
  menu.style.left = `${left}px`;
  menuAnchor = anchor;

  // The listeners are attached a turn late (see below), so the timer that does
  // it is held here: a menu closed before that turn must not leave it running.
  let listenerTimer = 0;
  const close = () => {
    if (menuAnchor === anchor) menuAnchor = null;
    // A second press on the button removes the node directly rather than
    // closing it, and a menu that is already gone must not have a timer still
    // about to attach window listeners the close above could never remove.
    clearTimeout(listenerTimer);
    listenerTimer = 0;
    menu.remove();
    document.removeEventListener("mousedown", onOutside, true);
    document.removeEventListener("keydown", onKey);
    window.removeEventListener("resize", close);
    window.removeEventListener("scroll", close, true);
  };
  const onOutside = (event) => {
    // The button's own press must not close the menu: it arrives as a click
    // just after, and popover() reads the open menu to tell a second press from
    // a first. A press lands on the glyph inside the button rather than on the
    // button itself, so its whole subtree counts as the anchor.
    if (!menu.contains(event.target) && !anchor.contains(event.target)) close();
  };
  const onKey = (event) => {
    if (event.key === "Escape") close();
  };
  listenerTimer = setTimeout(() => {
    listenerTimer = 0;
    // A second press on the button removes this menu without closing it, so
    // this may be about to attach listeners for a menu that is already gone -
    // and the close above could never take them off again.
    if (!menu.isConnected) return;
    document.addEventListener("mousedown", onOutside, true);
    document.addEventListener("keydown", onKey);
    window.addEventListener("resize", close);
    window.addEventListener("scroll", close, true);
  });
  return { close, node: menu };
}
/** A non-interactive menu row with the same muted treatment everywhere. */
export function menuNotice(message) {
  return h("div", { class: "menu-item menu-notice", role: "status", text: message });
}
/** The stack notices are shown in: one column above the player bar, oldest at
 *  the top, so two notices never land on top of each other. It is created when
 *  the first notice arrives and removed when the last one goes. */
let noticeStack = null;

function notices() {
  if (!noticeStack || !noticeStack.isConnected) {
    noticeStack = h("div", { class: "toasts" });
    document.body.appendChild(noticeStack);
  }
  return noticeStack;
}

/** Add a transient notice, above the sticky one when there is one. */
function addNotice(node) {
  const stack = notices();
  if (statusNode && statusNode.parentElement === stack) stack.insertBefore(node, statusNode);
  else stack.appendChild(node);
}

function dropNotice(node) {
  node.remove();
  if (noticeStack && noticeStack.childElementCount === 0) {
    noticeStack.remove();
    noticeStack = null;
  }
}

/** A short toast, for things that went right and need no answer. Several at
 *  once stack rather than cover one another. */
export function toast(message, ms = TOAST_MS) {
  const node = h("div", { class: "toast timed" }, h("span", { text: message }), timerBar(ms));
  addNotice(node);
  setTimeout(() => dropNotice(node), ms);
}

/** How long a toast stays. */
const TOAST_MS = 2600;

/** The golden line along the bottom edge of a notice that closes itself,
 *  filling as its time runs out. */
function timerBar(ms) {
  const bar = h("span", { class: "notice-timer", "aria-hidden": "true" });
  bar.style.setProperty("--timer-ms", `${Math.max(0, Number(ms) || 0)}ms`);
  return bar;
}

/**
 * A notice above the player bar that stays until it is closed: what a longer
 * job says while it runs (with a bar to fill), and what is worth saying until
 * the listener has seen it (with a Dismiss button). Answers the handles to
 * change its words, fill its bar and take it down.
 */
export function notice(message, { dismissable = false, progress = false, timeoutMs = 0 } = {}) {
  const text = h("span", { class: "grow", text: String(message || "") });
  const detail = h("div", { class: "notice-detail" });
  const fill = progress ? h("div", { class: "notice-progress-fill" }) : null;
  const close = () => dropNotice(node);
  const node = h(
    "div",
    { class: `toast notice${dismissable ? " dismissable" : ""}`, role: "status" },
    h("div", { class: "notice-row" },
      text,
      dismissable ? h("button", { class: "btn flat small", text: "Dismiss", onclick: close }) : null),
    detail,
    fill ? h("div", { class: "notice-progress" }, fill) : null,
    timeoutMs > 0 ? timerBar(timeoutMs) : null
  );
  if (timeoutMs > 0) {
    node.classList.add("timed");
    setTimeout(close, timeoutMs);
  }
  addNotice(node);
  return {
    set(words) { text.textContent = String(words || ""); },
    /** A second, quieter line under the words; "" hides it. */
    detail(words) { detail.textContent = String(words || ""); },
    progress(fraction) {
      if (fill) fill.style.width = `${Math.round(Math.min(1, Math.max(0, Number(fraction) || 0)) * 100)}%`;
    },
    close,
    node,
    get open() { return node.isConnected; },
  };
}

/** The app's one place for "this is happening while something takes a while".
 *
 *  The same box as `toast`, but it stays until it is changed, and there is only
 *  ever one of it: a room preparing a track can say so for as long as it takes
 *  without stacking notices. Passing "" clears it. */
let statusNode = null;

export function status(message) {
  const text = String(message || "");
  if (!text) {
    statusNode?.remove();
    statusNode = null;
    if (noticeStack && noticeStack.childElementCount === 0) {
      noticeStack.remove();
      noticeStack = null;
    }
    return;
  }
  if (!statusNode || !statusNode.isConnected) {
    statusNode = h("div", { class: "toast", role: "status" });
  }
  statusNode.textContent = text;
  // Last in the stack: with toasts coming and going above it, the line that
  // says what is happening stays where the eye already is.
  notices().appendChild(statusNode);
}

/** Ask for one line of text. Resolves with the string, or null if cancelled. */
export function prompt(title, label, initial = "", { type = "text", confirm = "Save" } = {}) {
  return new Promise((resolve) => {
    let settled = false;
    const input = h("input", { class: "input", type, value: initial });
    const finish = (value) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    const { close } = dialog({
      title,
      body: h("div", { class: "field" }, label ? h("label", { text: label }) : null, input),
      actions: [
        { label: "Cancel", onClick: () => finish(null) },
        { label: confirm, class: "suggested", onClick: () => finish(input.value.trim()) },
      ],
      // Escape and a click beside the dialog are a cancel too.
      onClose: () => finish(null),
      onOpen: (panel) => {
        panel.querySelector("input")?.focus();
        input.select?.();
        input.addEventListener("keydown", (event) => {
          if (event.key === "Enter") {
            finish(input.value.trim());
            close();
          }
        });
      },
    });
  });
}

/** Ask a yes/no question. Resolves true only on the confirming answer. */
export function confirm(title, message, { confirm: confirmLabel = "Confirm", destructive = false } = {}) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    dialog({
      title,
      body: message,
      actions: [
        { label: "Cancel", onClick: () => finish(false) },
        { label: confirmLabel, class: destructive ? "destructive" : "suggested", onClick: () => finish(true) },
      ],
      // Dismissed is "no": the answer nobody gave is not a yes.
      onClose: () => finish(false),
    });
  });
}

/** Pick one file from disk. Resolves with a File, or null. */
export function pickFile(accept = "") {
  return new Promise((resolve) => {
    const input = h("input", { type: "file", accept, style: { display: "none" } });
    document.body.appendChild(input);
    input.addEventListener("change", () => {
      const file = input.files?.[0] || null;
      input.remove();
      resolve(file);
    });
    // A picker that was closed without choosing fires nothing else, and a
    // promise that never settles is a caller stuck waiting for a file that is
    // never coming. The browser says `cancel` for exactly this.
    input.addEventListener("cancel", () => {
      input.remove();
      resolve(null);
    });
    input.click();
  });
}

export function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || "");
      resolve(result.slice(result.indexOf(",") + 1));
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

// Icons are drawn, not typed: a glyph the reader's font lacks shows as a box,
// and this app must look the same on every machine. Each is a 24x24 path drawn
// with currentColor.
const ICONS = {
  // A triangle with the exclamation cut out of it (the marks wind the other
  // way round, so they are holes rather than more triangle).
  warning: "M12 3 1.5 21h21L12 3Zm-1 6h2v6h-2V9Zm0 8h2v2h-2v-2Z",
  search: "M10 4a6 6 0 1 0 3.6 10.8l4.3 4.3 1.4-1.4-4.3-4.3A6 6 0 0 0 10 4Zm0 2a4 4 0 1 1 0 8 4 4 0 0 1 0-8Z",
  list: "M4 6h2v2H4V6Zm4 0h12v2H8V6ZM4 11h2v2H4v-2Zm4 0h12v2H8v-2ZM4 16h2v2H4v-2Zm4 0h12v2H8v-2Z",
  star: "M12 3.6l2.6 5.4 5.9.8-4.3 4.1 1.1 5.9-5.3-2.9-5.3 2.9 1.1-5.9L3.5 9.8l5.9-.8L12 3.6Z",
  note: "M9 4h9v2h-7v9.2A3.4 3.4 0 1 1 9 12.2V4Zm-2 8a2 2 0 1 0 2 2V12a2 2 0 0 0-2 0Z",
  upload: "M12 3l5 5h-3v6h-4V8H7l5-5ZM5 18h14v2H5v-2Z",
  download: "M11 3h2v9h3l-4 5-4-5h3V3ZM5 19h14v2H5v-2Z",
  // The mark a song carries once this device holds it: a diamond. It reads at
  // 14px as a shape in its own right, which the cloud-with-an-arrow it replaces
  // did not - that came out a smudge at row size.
  diamond: "M12 2.4 21.6 12 12 21.6 2.4 12Z",
  cloud: "M7.5 6.5A4 4 0 0 1 15 7.6a3.5 3.5 0 0 1-.4 7H8a4 4 0 0 1-.5-8.1ZM12 11v6h-2v-6H8l4-4 4 4h-2v6h-2v-6h-2v6h-2Z",
  people: "M9 5a3 3 0 1 1 0 6 3 3 0 0 1 0-6Zm0 8c3 0 6 1.5 6 3.5V19H3v-2.5C3 14.5 6 13 9 13Zm7-8a2.5 2.5 0 0 1 0 5 2.5 2.5 0 0 1 0-5Zm.6 7c2 .6 3.4 1.8 3.4 3.3V19h-4v-2.6c0-1.1-.5-2-1.4-2.7.7-.5 1.4-.8 2-.7Z",
  home: "M12 3l9 8h-3v9h-5v-6h-2v6H6v-9H3l9-8Z",
  gear: "M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8Zm0 2a2 2 0 1 1 0 4 2 2 0 0 1 0-4Zm-1-7h2l.4 2.3 1.8.8 2-1.2 1.4 1.4-1.2 2 .8 1.8L20.5 11v2l-2.3.4-.8 1.8 1.2 2-1.4 1.4-2-1.2-1.8.8L13 20.5h-2l-.4-2.3-1.8-.8-2 1.2-1.4-1.4 1.2-2-.8-1.8L3.5 13v-2l2.3-.4.8-1.8-1.2-2 1.4-1.4 2 1.2 1.8-.8L11 3Z",
  bell: "M12 3a6 6 0 0 0-6 6v3.6L4.2 16.4A1 1 0 0 0 5.1 18h13.8a1 1 0 0 0 .9-1.6L18 12.6V9a6 6 0 0 0-6-6ZM9 18h6a3 3 0 0 1-6 0Z",
  login: "M10 6H5v12h5v2H3V4h7v2Zm3 2 5 4-5 4v-3H8v-2h5V8Z",
  logout: "M14 6h7v12h-7v-2h5V8h-5V6ZM3 11h9V8l5 4-5 4v-3H3v-2Z",
  play: "M8 5v14l11-7L8 5Z",
  pause: "M6 5h4v14H6V5Zm8 0h4v14h-4V5Z",
  next: "M6 4l9 8-9 8V4Zm11 0h2v16h-2V4Z",
  prev: "M18 4v16l-9-8 9-8ZM5 4h2v16H5V4Z",
  shuffle: "M17 4h4v4h-2V7.4l-4.3 4.3-1.4-1.4L17.6 6H17V4ZM4 6h4l9 9v1.6l1.6-1.6H20v4h-4v-2h.6L7 7.4V6H4Zm0 11h4l2.3-2.3 1.4 1.4L8.5 18.4 9 19H4v-2Z",
  queue: "M4 5h2v2H4V5Zm4 0h12v2H8V5ZM4 11h2v2H4v-2Zm4 0h12v2H8v-2ZM4 17h2v2H4v-2Zm4 0h12v2H8v-2Z",
  plus: "M11 4h2v7h7v2h-7v7h-2v-7H4v-2h7V4Z",
  minus: "M4 11h16v2H4v-2Z",
  cross: "M6.4 5l5.6 5.6L17.6 5 19 6.4 13.4 12 19 17.6 17.6 19 12 13.4 6.4 19 5 17.6 10.6 12 5 6.4 6.4 5Z",
  arrowLeft: "M14.7 5.3 8 12l6.7 6.7 1.4-1.4L10.8 12l5.3-5.3-1.4-1.4Z",
  arrowRight: "M9.3 5.3 8 6.7 13.3 12 8 17.3l1.3 1.4L15.7 12 9.3 5.3Z",
  close: "M6.4 5l5.6 5.6L17.6 5 19 6.4 13.4 12 19 17.6 17.6 19 12 13.4 6.4 19 5 17.6 10.6 12 5 6.4 5Z",
  check: "M9.6 15.2 5.4 11l-1.4 1.4 5.6 5.6L20.4 7.2 19 5.8 9.6 15.2Z",
  dots: "M6 10h3v3H6v-3Zm5 0h3v3h-3v-3Zm5 0h3v3h-3v-3Z",
  up: "M12 6l6 7h-4v5h-4v-5H6l6-7Z",
  down: "M12 18l-6-7h4V6h4v5h4l-6 7Z",
  "chevron-left": "M14.7 5.3 8 12l6.7 6.7 1.4-1.4L10.8 12l5.3-5.3-1.4-1.4Z",
  "chevron-down": "M6.7 9.3 12 14.7l5.3-5.4-1.4-1.4L12 11.9 7.9 7.9 6.7 9.3Z",
  grip: "M10 6.2a2 2 0 1 1-4 0 2 2 0 0 1 4 0Zm0 5.8a2 2 0 1 1-4 0 2 2 0 0 1 4 0Zm0 5.8a2 2 0 1 1-4 0 2 2 0 0 1 4 0Zm8-11.6a2 2 0 1 1-4 0 2 2 0 0 1 4 0Zm0 5.8a2 2 0 1 1-4 0 2 2 0 0 1 4 0Zm0 5.8a2 2 0 1 1-4 0 2 2 0 0 1 4 0Z",
  "chevron-right": "M9.3 5.3 8 6.7 13.3 12 8 17.3l1.3 1.4L15.7 12 9.3 5.3Z",
  retry: "M12 5V2L7 6l5 4V7a5 5 0 1 1-5 5H5a7 7 0 1 0 7-7Z",
  pencil: "M4 20h4l10-10-4-4L4 16v4Zm2-3.4L14.6 8 16 9.4 7.4 18H6v-1.4ZM16.7 4.3l3 3-1.4 1.4-3-3 1.4-1.4Z",
  users: "M8 6a3 3 0 1 1 0 6 3 3 0 0 1 0-6Zm8 1a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5ZM2 19v-2c0-2 3-3.5 6-3.5s6 1.5 6 3.5v2H2Zm14.5 0v-2c0-1.2-.5-2.2-1.4-3 .6-.2 1.3-.3 1.9-.3 2.5 0 5 1.2 5 3.3v2h-5.5Z",
  folder: "M3 5h6l2 2h10v12H3V5Zm2 4v8h14V9H5Z",
  send: "M3 4l18 8-18 8 3-8-3-8Zm5.2 7L5.6 6.9 16.5 12 5.6 17.1 8.2 13H12v-2H8.2Z",
  heart: "M12 20s-8-4.6-8-9.5A4.5 4.5 0 0 1 12 7a4.5 4.5 0 0 1 8 3.5C20 15.4 12 20 12 20Z",
  room: "M4 4h16v12H4V4Zm2 2v8h12V6H6Zm3 11h6v2H9v-2Z",
  // A speaker with two waves, and the same speaker with an X where the waves
  // were: the old pair were a small speaker and a smudge at button size.
  speaker: "M3 9v6h4l5 5V4L7 9H3Zm13.5 3A4.5 4.5 0 0 0 14 7.97v8.05A4.5 4.5 0 0 0 16.5 12ZM14 3.23v2.06a7 7 0 0 1 0 13.42v2.06a9 9 0 0 0 0-17.54Z",
  mute: "M3 9v6h4l5 5V4L7 9H3Zm13.59 3L14 9.41 15.41 8 18 10.59 20.59 8 22 9.41 19.41 12 22 14.59 20.59 16 18 13.41 15.41 16 14 14.59 16.59 12Z",
};

/** Names a view may use, in the order they fit the app. */
export const iconNames = Object.keys(ICONS);

/** An icon by name, or null when there is no such icon (callers fall back). */
export function icon(name, size = 16) {
  const path = ICONS[name];
  if (!path) return null;
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  svg.setAttribute("fill", "currentColor");
  svg.setAttribute("aria-hidden", "true");
  svg.style.flex = "none";
  svg.style.verticalAlign = "-3px";
  const shape = document.createElementNS("http://www.w3.org/2000/svg", "path");
  shape.setAttribute("d", path);
  svg.appendChild(shape);
  return svg;
}

/** An icon when one exists, otherwise the text a view asked for. */
export function iconOr(glyph, size = 16) {
  return icon(glyph, size) || h("span", { class: "icon", text: glyph || "" });
}

/** A button whose label is an icon. */
export function iconButton(name, { title = "", onclick, class: className = "btn flat round", size = 16 } = {}) {
  return h("button", { class: className, title, "aria-label": title, onclick }, icon(name, size) || h("span", { text: name }));
}

/** "3:07" */
export function fmtDuration(ms) {
  const total = Math.max(0, Math.round((Number(ms) || 0) / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  if (minutes >= 60) {
    const hours = Math.floor(minutes / 60);
    return `${hours}:${String(minutes % 60).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
  }
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

/** "1.4 GB" */
export function fmtBytes(bytes) {
  const value = Number(bytes) || 0;
  if (value < 1024) return `${value} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let scaled = value / 1024;
  let index = 0;
  while (scaled >= 1024 && index < units.length - 1) {
    scaled /= 1024;
    index += 1;
  }
  return `${scaled < 10 ? scaled.toFixed(1) : Math.round(scaled)} ${units[index]}`;
}

/** "just now", "4m ago", "3d ago" */
export function fmtAgo(when) {
  const then = when instanceof Date ? when : new Date(when);
  const seconds = Math.max(0, (Date.now() - then.getTime()) / 1000);
  if (!Number.isFinite(seconds)) return "";
  if (seconds < 60) return "just now";
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
  if (seconds < 604800) return `${Math.floor(seconds / 86400)}d ago`;
  return then.toLocaleDateString();
}

/** The piece of an artwork URL that survives a reload (nothing secret). */
export function hostOf(url) {
  try {
    return new URL(url).host;
  } catch {
    return String(url || "");
  }
}

export function debounce(fn, delay = 250) {
  let timer = 0;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), delay);
  };
}
