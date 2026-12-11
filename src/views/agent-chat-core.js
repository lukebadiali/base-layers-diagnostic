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
// Look and motion (after Hugh's AIBA reference, in BeDeveloped colours): a
// hero with a dot-matrix globe and example prompts; asking flies the globe
// into a dock beside the pending answer, where it searches; the answer then
// writes itself in word by word with a blinking cursor and its chips pop in;
// New conversation sends the globe back to the hero. Under
// prefers-reduced-motion the globe is still, nothing flies and the answer
// appears at once. Screen readers hear each answer once, in full, from a
// separate live region (never word by word).
//
// Imports nothing staff-only (no knowledge-admin.js and no staff guides): the
// callers pass help docs in, so a client chunk carries none of it. Answers
// are always rendered as text, never HTML. No inline style attributes (CSP
// style-src 'self'): motion is CSS classes, canvas drawing and the Web
// Animations API.
import { h as defaultH } from "../ui/dom.js";
import { helpButton } from "./knowledge-help.js";
import { answerBlocks, resolvedLabel, sourceLabel } from "./knowledge-text.js";
import { agentMark, icon } from "./agent-icons.js";
import { MAX_QUESTION, SELF, STAFF } from "./agent-store.js";
import { createGlobeAnimator } from "./agent-globe.js";

const COUNTER_FROM = 50;
const MAX_ROWS = 6;
/** Word reveal: this many words per tick, a tick every REVEAL_MS. */
const REVEAL_WORDS = 2;
const REVEAL_MS = 34;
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
 *   raf?: (cb: (t: number) => void) => number,
 *   cancelRaf?: (id: number) => void,
 *   h?: typeof defaultH,
 * }} ChatCoreOptions
 * @typedef {HTMLElement & {
 *   update: (next: CoreUpdate) => void,
 *   restoreFocus: () => void,
 *   focusInput: () => void,
 *   setVisible: (on: boolean) => void,
 *   isAnimating: () => boolean,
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

  // ---------- Canvases: backdrop and the globe that travels ----------
  const sky = /** @type {HTMLCanvasElement} */ (
    h("canvas", { class: "agent-sky", "aria-hidden": "true" })
  );
  const globe = /** @type {HTMLCanvasElement} */ (
    h("canvas", { class: "agent-globe", "aria-hidden": "true" })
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
  const home = h("div", { class: "agent-globe-home" }, [globe]);
  const heroText = h("p", { class: "agent-hero-text" });
  const hero = h("div", { class: "agent-hero" }, [
    home,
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
  // A log, but not live: words arrive one by one, so the answer is announced
  // once, whole, through `announcer` instead.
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
  root.append(sky, head, body, announcer);

  const anim = createGlobeAnimator({
    root,
    globe,
    sky,
    reduced: reduced(),
    raf: opts.raf,
    cancelRaf: opts.cancelRaf,
  });

  // ---------- State ----------
  /** @type {Turn[] | null} */
  let drawnTurns = null;
  let drawnLen = -1;
  let drawnStatus = "";
  /** @type {WeakMap<Turn, { status: string, el: HTMLElement, dock: HTMLElement, msg: HTMLElement }>} */
  const turnCache = new WeakMap();
  /** @type {WeakSet<Turn>} */
  const sourcesOpen = new WeakSet();
  /** Word reveals in progress, cancelled on New conversation / destroy. */
  /** @type {Set<{ cancel: () => void }>} */
  const reveals = new Set();

  // ---------- Rendering ----------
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
        await cb.writeText(turn.result?.answer ?? "");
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
    const r = /** @type {AskResult} */ (turn.result);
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
   * Fill an agent message with a finished answer, at once or word by word.
   * @param {Turn} turn
   * @param {HTMLElement} msg
   * @param {boolean} animate
   */
  function fillAnswer(turn, msg, animate) {
    const r = /** @type {AskResult} */ (turn.result);
    const label = staff ? resolvedLabel(r.resolved) : "";
    const resolvedEl = label
      ? h("p", { class: `agent-resolved${animate ? " agent-pop" : ""}` }, label)
      : null;
    const answer = h("div", { class: "agent-answer knowledge-answer-text" });
    const blocks = blocksFor(r);
    msg.replaceChildren(h("span", { class: "agent-sr" }, "Agent: "), resolvedEl ?? "", answer);
    if (!animate) {
      for (const b of blocks) {
        answer.append(
          b.kind === "p"
            ? h("p", {}, b.text)
            : h(
                "ul",
                { class: "agent-bullets" },
                b.items.map((t) => h("li", {}, t)),
              ),
        );
      }
      msg.append(...afterText(turn));
      return;
    }
    // Word by word. Each block is built in order; the cursor blinks at the
    // end of the one being written. The full text was already announced.
    /** @type {Array<{ el: HTMLElement, words: string[] }>} */
    const queue = [];
    for (const b of blocks) {
      if (b.kind === "p") {
        const p = h("p", {});
        queue.push({ el: p, words: b.text.split(/\s+/).filter(Boolean) });
        answer.append(p);
      } else {
        const ul = h("ul", { class: "agent-bullets" });
        answer.append(ul);
        for (const t of b.items) {
          const li = h("li", { class: "agent-pop-item" });
          queue.push({ el: li, words: t.split(/\s+/).filter(Boolean) });
          ul.append(li);
        }
      }
    }
    // Lines not yet reached stay out of view (and out of the reading order).
    queue.forEach((q, i) => {
      if (i > 0) q.el.hidden = true;
    });
    let qi = 0;
    let wi = 0;
    /** @type {ReturnType<typeof setTimeout> | undefined} */
    let timer;
    const job = {
      cancel() {
        clearTimeout(timer);
        reveals.delete(job);
      },
    };
    reveals.add(job);
    const finish = () => {
      job.cancel();
      queue.forEach((q) => q.el.classList.remove("agent-cursor"));
      const rest = afterText(turn);
      rest.forEach((el) => el.classList.add("agent-rise"));
      msg.append(...rest);
      stickToEnd();
    };
    const tick = () => {
      for (let n = 0; n < REVEAL_WORDS && qi < queue.length; n++) {
        const q = queue[qi];
        if (wi === 0) {
          q.el.hidden = false;
          q.el.classList.add("agent-cursor");
        }
        if (wi < q.words.length) {
          q.el.append(h("span", { class: "agent-w" }, (wi ? " " : "") + q.words[wi]));
          wi += 1;
        }
        if (wi >= q.words.length) {
          q.el.classList.remove("agent-cursor");
          qi += 1;
          wi = 0;
        }
      }
      stickToEnd();
      if (qi >= queue.length) finish();
      else timer = setTimeout(tick, REVEAL_MS);
    };
    tick();
  }

  /**
   * Draw (or redraw) a turn's agent message for its current status.
   * @param {Turn} turn
   * @param {HTMLElement} msg
   */
  function fillMessage(turn, msg) {
    if (turn.status === "pending") {
      msg.replaceChildren(
        h("span", { class: "agent-sr" }, "Agent: "),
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
    // Done. Only a chat on screen plays the reveal (and only once per turn,
    // whichever surface shows it first); a chat off screen draws it whole.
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

  /** @param {Turn} turn */
  function turnNode(turn) {
    const cached = turnCache.get(turn);
    if (cached) {
      if (cached.status !== turn.status) {
        cached.status = turn.status;
        fillMessage(turn, cached.msg);
      }
      return cached;
    }
    const dock = h("div", { class: "agent-dock", "aria-hidden": "true" });
    const msg = h("div", { class: "agent-msg agent-msg-agent" });
    const el = h("div", { class: "agent-turn" }, [
      h("div", { class: "agent-row agent-row-user" }, [
        h("div", { class: "agent-msg agent-msg-user" }, [
          h("span", { class: "agent-sr" }, "You: "),
          h("div", { class: "agent-msg-text" }, turn.question),
          h("div", { class: "agent-time" }, clockTime(turn.askedAt)),
        ]),
      ]),
      h("div", { class: "agent-row agent-row-agent" }, [dock, msg]),
    ]);
    const entry = { status: turn.status, el, dock, msg };
    turnCache.set(turn, entry);
    fillMessage(turn, msg);
    return entry;
  }

  /**
   * Move the globe into `target`; fly it there from where it was (FLIP, Web
   * Animations API: no style attributes) unless motion is reduced.
   * @param {HTMLElement} target
   * @param {DOMRect | null} from
   * @param {boolean} fly
   */
  function placeGlobe(target, from, fly) {
    if (globe.parentNode !== target) target.appendChild(globe);
    anim.resize();
    if (!fly || reduced() || !from || from.width < 2 || typeof globe.animate !== "function") return;
    const to = globe.getBoundingClientRect();
    if (to.width < 2) return;
    const s = from.width / to.width;
    globe.animate(
      [
        {
          transformOrigin: "0 0",
          transform: `translate(${from.left - to.left}px, ${from.top - to.top}px) scale(${s})`,
        },
        { transformOrigin: "0 0", transform: "none" },
      ],
      { duration: 700, easing: "cubic-bezier(.2,.8,.2,1)" },
    );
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

  /** Keep the newest words in view while they arrive, unless the reader scrolled up. */
  function stickToEnd() {
    const gap = threadBox.scrollHeight - threadBox.scrollTop - threadBox.clientHeight;
    if (gap < 120) threadBox.scrollTop = threadBox.scrollHeight;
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
    anim.setThinking(thread.pending);
    root.classList.toggle("is-reading", turns.length > 0);

    const last = turns[turns.length - 1];
    const status = last ? last.status : "";
    if (turns === drawnTurns && turns.length === drawnLen && status === drawnStatus) return;
    const added = turns === drawnTurns && turns.length > drawnLen;
    const from = globe.isConnected ? globe.getBoundingClientRect() : null;
    drawnTurns = turns;
    drawnLen = turns.length;
    drawnStatus = status;

    if (!turns.length) {
      reveals.forEach((r) => r.cancel());
      threadBox.replaceChildren(hero);
      placeGlobe(home, null, false);
      threadBox.scrollTop = 0;
      return;
    }
    const entries = turns.map(turnNode);
    threadBox.replaceChildren(...entries.map((e) => e.el));
    placeGlobe(entries[entries.length - 1].dock, from, added && status === "pending");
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
    await store.ask(key, req, opts.ask);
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
   * Called on every app render. Client mode follows the org name; both modes
   * re-check whether the globe should be moving (the page may just have been
   * put back on screen).
   * @param {CoreUpdate} next
   */
  root.update = (next) => {
    if (!staff && typeof next?.orgName === "string" && next.orgName !== orgName) {
      orgName = next.orgName;
      renderHeroText();
    }
    render();
    anim.refresh();
  };

  root.focusInput = () => input.focus({ preventScroll: true });
  root.setVisible = (on) => anim.setShown(on);
  root.isAnimating = () => anim.isRunning();
  root.destroy = () => {
    unsubscribe();
    reveals.forEach((r) => r.cancel());
    anim.destroy();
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
