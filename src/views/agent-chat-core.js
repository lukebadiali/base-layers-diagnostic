// src/views/agent-chat-core.js
// @ts-check
// Client Knowledge Agent: the chat component shared by the Agent page
// (agent-chat.js, full size) and the floating widget (agent-widget-panel.js,
// compact). Conversations live in a shared store (agent-store.js), so both
// surfaces show the same conversation and an ask in flight lands in it
// wherever it was asked from.
//
// Conversational (docs/client-knowledge-agent/CONVERSATIONAL-CONTRACT.md): no
// client picker, pillar filter or answer format switch. You just ask.
// - "staff": one conversation. Each ask sends { question, history,
//   scope: "auto", contextOrgIds }; the server works out which client(s) the
//   question is about and says so in `resolved`, shown as a quiet line above
//   the answer ("Looked at: ..."). Sources stay collapsed under each answer.
// - "client": asks { question, history } (the server takes the org from the
//   login); no sources and no resolved line; NOT_ON_YET when client access is
//   not switched on. Not shown to anyone until VITE_KNOWLEDGE_CLIENT=1.
//
// Look and motion: concept "A: Layers" (docs/client-knowledge-agent/
// design-layers-concept.html), in BeDeveloped colours. The mark is three
// stacked isometric layers (agent-icons.js layersMark). The empty state shows
// it large, gently breathing, with example prompts. While the agent searches,
// the pending answer's avatar lifts its top two layers and two shimmering
// lines hold the answer's place; the answer then settles into a card, its
// parts rising in one after another. Every animation is CSS (classes only);
// nothing loops in script. Under prefers-reduced-motion the classes that
// move things are never added (and the CSS turns animation off anyway), so
// everything is static. Screen readers hear each answer once, in full, from
// a separate live region.
//
// Imports nothing staff-only (no knowledge-admin.js and no staff guides): the
// callers pass help docs in, so a client chunk carries none of it. Answers
// are always rendered as text, never HTML. No inline style attributes (CSP
// style-src 'self'): motion is CSS classes and SVG attributes only.
import { h as defaultH } from "../ui/dom.js";
import { helpButton } from "./knowledge-help.js";
import { answerBlocks, resolvedLabel, sourceLabel } from "./knowledge-text.js";
import { agentMark, icon } from "./agent-icons.js";
import { MAX_QUESTION, SELF, STAFF } from "./agent-store.js";

const COUNTER_FROM = 50;
const MAX_ROWS = 6;
/** Answer parts rise in one after another: at most this many stagger steps. */
const RISE_STEPS = 6;
export const NOT_ON_YET = "The knowledge assistant isn't switched on for your account yet.";

/** Example prompts: natural questions, no pickers needed. */
export const STARTERS_STAFF = [
  "What did Octopus agree on their ideal customer?",
  "Which clients still have decisions pending?",
  "Compare Fosway and Inspiros on pricing",
  "What does our delivery framework say about discovery?",
];
export const STARTERS_CLIENT = [
  "What action points did we agree?",
  "What is still waiting on a decision?",
  "Who did we agree is our ideal customer?",
  "Where are we on each pillar?",
];

/**
 * @typedef {import("../cloud/knowledge.js").AskResult} AskResult
 * @typedef {import("./agent-store.js").AgentStore} AgentStore
 * @typedef {import("./agent-store.js").AgentAskInput} AgentAskInput
 * @typedef {import("./agent-store.js").Turn} Turn
 * @typedef {{ orgName?: string, [k: string]: unknown }} CoreUpdate
 * @typedef {{
 *   mode: "staff" | "client",
 *   compact?: boolean,
 *   store: AgentStore,
 *   ask: (input: AgentAskInput) => Promise<AskResult>,
 *   idPrefix?: string,
 *   orgName?: string,
 *   helpDocs?: import("./knowledge-help.js").HelpDoc[],
 *   helpLabel?: string,
 *   headerActions?: HTMLElement[],
 *   clipboard?: { writeText: (text: string) => Promise<void> } | null,
 *   reducedMotion?: boolean,
 *   allLengths?: boolean,
 *   h?: typeof defaultH,
 * }} ChatCoreOptions
 * @typedef {HTMLElement & {
 *   update: (next: CoreUpdate) => void,
 *   restoreFocus: () => void,
 *   focusInput: () => void,
 *   destroy: () => void,
 * }} ChatCore
 */

/**
 * HH:MM (24-hour) for a message timestamp.
 * @param {number | undefined} ms
 * @returns {string}
 */
export function clockTime(ms) {
  if (!ms) return "";
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

/** @returns {boolean} */
export function prefersReducedMotion() {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    !!window.matchMedia("(prefers-reduced-motion: reduce)")?.matches
  );
}

/**
 * @param {ChatCoreOptions} opts
 * @returns {ChatCore}
 */
export function createChatCore(opts) {
  const h = opts.h ?? defaultH;
  const staff = opts.mode === "staff";
  const compact = !!opts.compact;
  const store = opts.store;
  const key = staff ? STAFF : SELF;
  const id = opts.idPrefix ?? "agent";
  const reduced = () => opts.reducedMotion ?? prefersReducedMotion();
  const clipboard =
    opts.clipboard !== undefined
      ? opts.clipboard
      : typeof navigator !== "undefined" && typeof navigator.clipboard?.writeText === "function"
        ? navigator.clipboard
        : null;
  let orgName = opts.orgName ?? "";

  const root = /** @type {ChatCore} */ (
    h("section", {
      class: `agent-chat${compact ? " agent-chat--compact" : ""}`,
      "aria-label": "Ask the agent",
    })
  );

  // ---------- Header ----------
  const chip = h("span", { class: "agent-chip" });
  const clearBtn = /** @type {HTMLButtonElement} */ (
    h("button", { class: "agent-clear agent-tool", type: "button" }, [
      icon("clear"),
      h("span", {}, "New conversation"),
    ])
  );
  clearBtn.setAttribute("aria-label", "New conversation");
  const help = opts.helpDocs?.length
    ? helpButton({ label: opts.helpLabel ?? "Help", docs: opts.helpDocs, h })
    : null;
  help?.classList.add("agent-help");
  const head = h("header", { class: "agent-head" }, [
    agentMark(),
    h("div", { class: "agent-head-text" }, [
      h("h2", { class: "agent-title" }, "Base Layers agent"),
      h("div", { class: "agent-subtitle" }, [
        chip,
        staff && !compact ? h("span", { class: "badge amber agent-badge" }, "Admin only") : null,
      ]),
    ]),
    h("div", { class: "agent-head-actions" }, [help, clearBtn, ...(opts.headerActions ?? [])]),
  ]);

  // ---------- Hero ----------
  const heroMark = agentMark("agent-mark-hero");
  const heroText = h("p", { class: "agent-hero-text" });
  const hero = h("div", { class: "agent-hero" }, [
    heroMark,
    h("p", { class: "agent-hero-title" }, "How can I help?"),
    heroText,
    h(
      "div",
      { class: "agent-starters", role: "group", "aria-label": "Example questions" },
      (staff ? STARTERS_STAFF : STARTERS_CLIENT).map((q) =>
        h("button", { class: "agent-starter", type: "button", onclick: () => void send(q) }, q),
      ),
    ),
  ]);

  // ---------- Thread ----------
  // A log, but not live: the answer's parts arrive one after another, so it
  // is announced once, whole, through `announcer` instead.
  const threadBox = h("div", {
    class: "agent-thread",
    role: "log",
    "aria-live": "off",
    "aria-label": "Conversation",
  });
  const announcer = h("div", {
    class: "agent-sr agent-announcer",
    role: "status",
    "aria-live": "polite",
    "aria-atomic": "true",
  });

  // ---------- Composer ----------
  const input = /** @type {HTMLTextAreaElement} */ (
    h("textarea", {
      id: `${id}-question`,
      class: "agent-input",
      rows: "1",
      "aria-label": "Your question",
      maxlength: String(MAX_QUESTION),
    })
  );
  input.placeholder = staff
    ? "Ask about any client, or across clients…"
    : "Ask about your sessions…";
  const counter = h("span", { class: "agent-counter", "aria-live": "polite" });
  counter.hidden = true;
  const askBtn = /** @type {HTMLButtonElement} */ (
    h("button", { class: "agent-ask", type: "button", "aria-label": "Send" }, [icon("send")])
  );
  const composer = h("div", { class: "agent-composer" }, [input, counter, askBtn]);
  const footnote = compact
    ? null
    : h(
        "p",
        { class: "agent-footnote" },
        staff
          ? "Name a client in plain words, or ask across clients. Answers come only from uploaded Session Capture Forms and documents. You see the sources; clients will not."
          : "Answers come only from the sessions BeDeveloped has delivered.",
      );

  const body = h("div", { class: "agent-body" }, [threadBox, composer, footnote]);
  root.append(head, body, announcer);

  // ---------- State ----------
  /** @type {Turn[] | null} */
  let drawnTurns = null;
  let drawnLen = -1;
  let drawnStatus = "";
  let drawnRev = -1;
  /** The length tab last clicked, so focus can return to it after a redraw. */
  /** @type {string | null} */
  let focusLength = null;
  /** @type {WeakMap<Turn, { status: string, rev: number, el: HTMLElement, avatar: HTMLElement, msg: HTMLElement }>} */
  const turnCache = new WeakMap();
  /** @type {WeakSet<Turn>} */
  const sourcesOpen = new WeakSet();

  // ---------- Rendering ----------
  /**
   * The answer length on screen for a turn, and what is held for it.
   * @param {Turn} turn
   */
  function shown(turn) {
    const view = turn.view ?? "small";
    /** @type {import("./agent-store.js").LengthView | undefined} */
    const lv = view === "small" ? { status: "done", result: turn.result } : turn.lengths?.[view];
    return { view, lv };
  }

  /**
   * @param {Turn} turn
   * @returns {HTMLElement}
   */
  function copyButton(turn) {
    const label = h("span", { class: "agent-copy-label" }, "");
    const btn = /** @type {HTMLButtonElement} */ (
      h(
        "button",
        { class: "agent-copy", type: "button", "aria-label": "Copy answer", title: "Copy answer" },
        [icon("copy"), label],
      )
    );
    /** @type {ReturnType<typeof setTimeout> | undefined} */
    let timer;
    btn.addEventListener("click", async () => {
      const cb = clipboard;
      if (!cb) return;
      let ok = true;
      try {
        await cb.writeText(shown(turn).lv?.result?.answer ?? turn.result?.answer ?? "");
      } catch {
        ok = false;
      }
      btn.replaceChildren(icon(ok ? "check" : "copy"), label);
      label.textContent = ok ? "Copied" : "Couldn't copy";
      btn.setAttribute("aria-label", ok ? "Copied" : "Couldn't copy");
      btn.classList.toggle("is-copied", ok);
      clearTimeout(timer);
      timer = setTimeout(() => {
        btn.replaceChildren(icon("copy"), label);
        label.textContent = "";
        btn.setAttribute("aria-label", "Copy answer");
        btn.classList.remove("is-copied");
      }, 2000);
    });
    return btn;
  }

  /**
   * Staff sources: a "Sources (n)" pill, collapsed by default, that opens to chips.
   * @param {Turn} turn
   * @param {import("../cloud/knowledge.js").AskSource[]} sources
   */
  function sourcesNode(turn, sources) {
    const list = h(
      "ul",
      { class: "agent-sources-list" },
      sources.map((s) => h("li", { class: "agent-source-chip" }, sourceLabel(s))),
    );
    const open = sourcesOpen.has(turn);
    list.hidden = !open;
    const toggle = /** @type {HTMLButtonElement} */ (
      h(
        "button",
        { class: "agent-sources-toggle", type: "button", "aria-expanded": String(open) },
        [h("span", {}, `Sources (${sources.length})`), icon("chevron", "agent-icon agent-chevron")],
      )
    );
    toggle.addEventListener("click", () => {
      const now = list.hidden;
      list.hidden = !now;
      toggle.setAttribute("aria-expanded", String(now));
      if (now) sourcesOpen.add(turn);
      else sourcesOpen.delete(turn);
    });
    return h("div", { class: "agent-sources" }, [toggle, list]);
  }

  /** @param {Turn} turn */
  function errorNode(turn) {
    const notOn =
      !staff &&
      (turn.errorCode === "functions/failed-precondition" ||
        turn.errorCode === "failed-precondition");
    return h(
      "div",
      { class: notOn ? "agent-hint knowledge-hint" : "agent-error auth-error" },
      notOn ? NOT_ON_YET : turn.error || "The agent couldn't answer.",
    );
  }

  /**
   * The answer's text blocks: lead sentence(s) and up to a few bullets. An
   * unanswered reply is shown exactly as sent.
   * @param {AskResult} r
   * @returns {import("./knowledge-text.js").AnswerBlock[]}
   */
  function blocksFor(r) {
    if (!r.answered) return [{ kind: "p", text: r.answer }];
    const b = answerBlocks(r.answer);
    return b.length ? b : [{ kind: "p", text: r.answer }];
  }

  /**
   * Everything after the text: Not covered, sources, time, copy.
   * @param {Turn} turn
   * @returns {HTMLElement[]}
   */
  function afterText(turn) {
    const r = /** @type {AskResult} */ (shown(turn).lv?.result ?? turn.result);
    /** @type {HTMLElement[]} */
    const out = [];
    if (!r.answered && staff) {
      out.push(
        h(
          "div",
          { class: "agent-not-covered" },
          r.resolved?.mode === "all"
            ? "Not covered by any client's delivered material. Logged as unanswered."
            : "Not covered by the delivered material. Logged as unanswered.",
        ),
      );
    }
    const sources = staff && r.answered ? (r.sources ?? []) : [];
    out.push(
      h("div", { class: "agent-msg-foot" }, [
        sources.length ? sourcesNode(turn, sources) : null,
        h("span", { class: "agent-time" }, clockTime(turn.answeredAt)),
        clipboard ? copyButton(turn) : null,
      ]),
    );
    return out;
  }

  /**
   * Small / Medium / Large switch above an answer. Small is the answer as
   * first given; the others are asked for on first click and kept.
   * @param {Turn} turn
   * @returns {HTMLElement}
   */
  function lengthTabs(turn) {
    const current = turn.view ?? "small";
    /** @type {Array<["small" | "medium" | "large", string]>} */
    const options = [
      ["small", "Small"],
      ["medium", "Medium"],
      ["large", "Large"],
    ];
    return h(
      "div",
      { class: "agent-lengths", role: "group", "aria-label": "Answer length" },
      options.map(([value, text]) => {
        const st = value === "small" ? "done" : turn.lengths?.[value]?.status;
        const cls =
          `agent-length${value === current ? " is-active" : ""}` +
          (st === "pending" ? " is-loading" : st === "error" ? " is-failed" : "");
        return h(
          "button",
          {
            type: "button",
            class: cls,
            title:
              st === "pending"
                ? "Still writing"
                : st === "error"
                  ? "Failed: select to try again"
                  : "",
            "aria-pressed": String(value === current),
            onclick: () => {
              if ((turn.view ?? "small") === value) return;
              focusLength = value;
              void store.showLength(turn, value, async (input) => {
                const res = await opts.ask(input);
                if (turn.view === value && root.isConnected) say(res.answer);
                return res;
              });
            },
          },
          text,
        );
      }),
    );
  }

  /**
   * Fill an agent message with a finished answer: a card with the resolved
   * pill on top, the lead sentence, bullets and a small footer. On its first
   * showing (and unless motion is reduced) the parts rise in one after
   * another, by CSS classes alone.
   * @param {Turn} turn
   * @param {HTMLElement} msg
   * @param {boolean} animate
   */
  function fillAnswer(turn, msg, animate) {
    const r = /** @type {AskResult} */ (turn.result);
    const label = staff ? resolvedLabel(r.resolved) : "";
    const resolvedEl = label ? h("p", { class: "agent-resolved" }, label) : null;
    // Small, medium or large (17 Dec call): only for an answered question.
    // Admin side only while BeDeveloped compares the three lengths.
    const lengthsEl = staff && r.answered ? lengthTabs(turn) : null;
    const { view, lv } = shown(turn);
    /** @type {HTMLElement} */
    let answer;
    /** @type {HTMLElement[]} */
    let rest = [];
    if (lv?.status === "pending") {
      const bar = (/** @type {string} */ w) =>
        h("span", { class: `agent-bar agent-bar-${w}${reduced() ? "" : " is-moving"}` });
      answer = h("div", { class: "agent-answer" }, [
        h("div", { class: "agent-bars", "aria-hidden": "true" }, [bar("long"), bar("short")]),
        h("p", { class: "agent-stage" }, `Writing the ${view} answer…`),
      ]);
    } else if (lv?.status === "error" || !lv?.result) {
      answer = h("div", { class: "agent-answer" }, [
        h("div", { class: "agent-error auth-error" }, lv?.error || "The agent couldn't answer."),
      ]);
    } else {
      answer = h(
        "div",
        { class: `agent-answer knowledge-answer-text agent-answer--${view}` },
        blocksFor(lv.result).map((b) =>
          b.kind === "p"
            ? h("p", {}, b.text)
            : b.kind === "h"
              ? h("h4", { class: "agent-answer-heading" }, b.text)
              : h(
                  "ul",
                  { class: "agent-bullets" },
                  b.items.map((t) => h("li", {}, t)),
                ),
        ),
      );
      rest = afterText(turn);
    }
    msg.replaceChildren(
      h("span", { class: "agent-sr" }, "Agent: "),
      resolvedEl ?? "",
      lengthsEl ?? "",
      answer,
      ...rest,
    );
    // Redrawing replaced the clicked tab: put focus back on it.
    if (focusLength && lengthsEl) {
      const btn = lengthsEl.querySelector(`.agent-length.is-active`);
      if (btn instanceof HTMLElement && focusLength === (turn.view ?? "small")) {
        btn.focus({ preventScroll: true });
      }
    }
    if (!animate) return;
    /** @type {Element[]} */
    const parts = [
      ...(resolvedEl ? [resolvedEl] : []),
      ...(lengthsEl ? [lengthsEl] : []),
      ...answer.children,
      ...rest,
    ];
    parts.forEach((el, i) => {
      el.classList.add("agent-rise", `agent-rise-${Math.min(i, RISE_STEPS - 1)}`);
    });
  }

  /**
   * Draw (or redraw) a turn's agent message for its current status.
   * @param {Turn} turn
   * @param {HTMLElement} msg
   */
  function fillMessage(turn, msg) {
    msg.classList.toggle("is-pending", turn.status === "pending");
    if (turn.status === "pending") {
      // Two shimmering lines hold the answer's place while the avatar lifts.
      const bar = (/** @type {string} */ w) =>
        h("span", { class: `agent-bar agent-bar-${w}${reduced() ? "" : " is-moving"}` });
      msg.replaceChildren(
        h("span", { class: "agent-sr" }, "Agent: "),
        h("div", { class: "agent-bars", "aria-hidden": "true" }, [bar("long"), bar("short")]),
        h(
          "p",
          { class: "agent-stage" },
          staff ? "Searching the delivered material…" : "Searching your sessions…",
        ),
      );
      return;
    }
    if (turn.status === "error") {
      msg.replaceChildren(h("span", { class: "agent-sr" }, "Agent: "), errorNode(turn));
      if (root.isConnected) say(errorNode(turn).textContent || "");
      return;
    }
    // Done. Only a chat on screen plays the rise (and only once per turn,
    // whichever surface shows it first); a chat off screen draws it still.
    const live = root.isConnected;
    const animate = live && !turn.revealed && !reduced();
    if (live && !turn.revealed) {
      const r = /** @type {AskResult} */ (turn.result);
      const label = staff ? resolvedLabel(r.resolved) : "";
      say(`${label ? `${label}. ` : ""}${r.answer}`);
    }
    if (live) turn.revealed = true;
    fillAnswer(turn, msg, animate);
  }

  /** @param {string} text */
  function say(text) {
    announcer.textContent = text;
  }

  /**
   * The avatar beside a pending answer lifts its layers (CSS), unless motion
   * is reduced.
   * @param {HTMLElement} avatar
   * @param {Turn} turn
   */
  function syncAvatar(avatar, turn) {
    avatar.classList.toggle("is-thinking", turn.status === "pending" && !reduced());
  }

  /** @param {Turn} turn */
  function turnNode(turn) {
    const cached = turnCache.get(turn);
    if (cached) {
      if (cached.status !== turn.status || cached.rev !== (turn.rev ?? 0)) {
        cached.status = turn.status;
        cached.rev = turn.rev ?? 0;
        syncAvatar(cached.avatar, turn);
        fillMessage(turn, cached.msg);
      }
      return cached;
    }
    const avatar = agentMark("agent-avatar");
    const msg = h("div", { class: "agent-msg agent-msg-agent" });
    const el = h("div", { class: "agent-turn" }, [
      h("div", { class: "agent-row agent-row-user" }, [
        h("div", { class: "agent-msg agent-msg-user" }, [
          h("span", { class: "agent-sr" }, "You: "),
          h("div", { class: "agent-msg-text" }, turn.question),
          h("div", { class: "agent-time" }, clockTime(turn.askedAt)),
        ]),
      ]),
      h("div", { class: "agent-row agent-row-agent" }, [avatar, msg]),
    ]);
    const entry = { status: turn.status, rev: turn.rev ?? 0, el, avatar, msg };
    turnCache.set(turn, entry);
    syncAvatar(avatar, turn);
    fillMessage(turn, msg);
    return entry;
  }

  /** @param {boolean} smooth */
  function scrollToEnd(smooth) {
    const top = threadBox.scrollHeight;
    if (smooth && !reduced() && typeof threadBox.scrollTo === "function") {
      threadBox.scrollTo({ top, behavior: "smooth" });
    } else {
      threadBox.scrollTop = top;
    }
  }

  function syncComposer() {
    const thread = store.thread(key);
    const len = input.value.length;
    askBtn.disabled = thread.pending || !input.value.trim();
    askBtn.classList.toggle("is-loading", thread.pending);
    askBtn.setAttribute("aria-label", thread.pending ? "Searching…" : "Send");
    const left = MAX_QUESTION - len;
    counter.hidden = left > COUNTER_FROM;
    counter.textContent = counter.hidden ? "" : `${left} left`;
    counter.classList.toggle("is-low", left <= 10);
  }

  /** Grow the textarea with its content, up to MAX_ROWS lines (rows, not inline styles: CSP). */
  function grow() {
    let rows = 1;
    input.rows = rows;
    while (rows < MAX_ROWS && input.scrollHeight > input.clientHeight) {
      rows += 1;
      input.rows = rows;
    }
  }

  function renderHeroText() {
    heroText.textContent = staff
      ? "Ask about any client in plain words, compare a few, or ask across all of them."
      : `Ask about the sessions BeDeveloped has delivered to ${orgName || "you"}.`;
    chip.textContent = staff ? "" : orgName;
    chip.hidden = !chip.textContent;
  }

  function render() {
    const thread = store.thread(key);
    const turns = thread.turns;
    clearBtn.disabled = thread.pending || !turns.length;
    syncComposer();
    const still = reduced();
    root.classList.toggle("is-still", still);
    heroMark.classList.toggle("is-breathing", !still);
    root.classList.toggle("is-reading", turns.length > 0);

    const last = turns[turns.length - 1];
    const status = last ? last.status : "";
    const rev = turns.reduce((n, t) => n + (t.rev ?? 0), 0);
    if (
      turns === drawnTurns &&
      turns.length === drawnLen &&
      status === drawnStatus &&
      rev === drawnRev
    )
      return;
    // Only a length switch changed: redraw those turns in place, keep the scroll.
    const lengthOnly = turns === drawnTurns && turns.length === drawnLen && status === drawnStatus;
    const added = turns === drawnTurns && turns.length > drawnLen;
    drawnTurns = turns;
    drawnLen = turns.length;
    drawnStatus = status;
    drawnRev = rev;
    if (lengthOnly) {
      turns.forEach(turnNode);
      return;
    }

    if (!turns.length) {
      threadBox.replaceChildren(hero);
      threadBox.scrollTop = 0;
      return;
    }
    const entries = turns.map(turnNode);
    threadBox.replaceChildren(...entries.map((e) => e.el));
    scrollToEnd(added);
  }

  /** @param {string} raw */
  async function send(raw) {
    const question = raw.trim().slice(0, MAX_QUESTION);
    if (!question) return;
    if (store.thread(key).pending) return;
    /** @type {AgentAskInput} */
    const req = staff ? { question, scope: "auto" } : { question };
    if (raw === input.value) {
      input.value = "";
      grow();
    }
    // Staff (admin test, 18 Dec): every question gets small, medium and large at once.
    await store.ask(key, req, opts.ask, { allLengths: opts.allLengths ?? staff });
  }

  // ---------- Events ----------
  askBtn.addEventListener("click", () => void send(input.value));
  input.addEventListener("input", () => {
    grow();
    syncComposer();
  });
  input.addEventListener("keydown", (e) => {
    const k = /** @type {KeyboardEvent} */ (e);
    if (k.key === "Enter" && !k.shiftKey && !k.isComposing) {
      k.preventDefault();
      void send(input.value);
    }
  });
  clearBtn.addEventListener("click", () => {
    store.clear(key);
    say("");
    input.focus({ preventScroll: true });
  });
  const unsubscribe = store.subscribe(render);

  /**
   * Called on every app render. Client mode follows the org name.
   * @param {CoreUpdate} next
   */
  root.update = (next) => {
    if (!staff && typeof next?.orgName === "string" && next.orgName !== orgName) {
      orgName = next.orgName;
      renderHeroText();
    }
    render();
  };

  root.focusInput = () => input.focus({ preventScroll: true });
  root.destroy = () => {
    unsubscribe();
  };

  // Focus survives a re-render (re-attaching drops focus to <body>): remember
  // the last control focused here, forget it when focus moves elsewhere.
  /** @type {HTMLElement | null} */
  let lastFocus = null;
  root.addEventListener("focusin", (e) => {
    lastFocus = /** @type {HTMLElement} */ (e.target);
  });
  root.addEventListener("focusout", (e) => {
    const to = /** @type {FocusEvent} */ (e).relatedTarget;
    if (to && !root.contains(/** @type {Node} */ (to))) lastFocus = null;
  });
  root.restoreFocus = () => {
    const active = document.activeElement;
    if (lastFocus && root.contains(lastFocus) && (!active || active === document.body)) {
      lastFocus.focus({ preventScroll: true });
    }
  };

  renderHeroText();
  render();
  return root;
}
