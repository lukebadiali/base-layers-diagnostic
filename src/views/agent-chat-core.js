// src/views/agent-chat-core.js
// @ts-check
// Client Knowledge Agent: the chat component shared by the Agent page
// (agent-chat.js, full size) and the floating widget (agent-widget-panel.js,
// compact). Conversations live in a shared store (agent-store.js), so both
// surfaces show the same threads and an ask in flight lands in its own thread
// wherever it was asked from.
//
// Two modes:
// - "staff": client picker (real orgs, the internal workspace, All clients),
//   pillar filter (full page, single client only), answer sources.
// - "client": no picker, no pillar, no sources; asks without orgId (the
//   server takes the org from the login) and shows NOT_ON_YET when client
//   access is not switched on. Not shown to anyone until VITE_KNOWLEDGE_CLIENT=1.
//
// Imports nothing staff-only (no knowledge-admin.js and no staff guides): the
// callers pass help docs and the internal workspace in, so a client chunk
// carries none of it. Answers are always rendered as text, never HTML.
import { h as defaultH } from "../ui/dom.js";
import { helpButton } from "./knowledge-help.js";
import { bulletItems, sourceLabel } from "./knowledge-text.js";
import { agentMark, icon } from "./agent-icons.js";
import { ALL, MAX_QUESTION, SELF } from "./agent-store.js";

const ALL_OPTION = "__all__";
const COUNTER_FROM = 50;
const MAX_ROWS = 6;
export const NOT_ON_YET = "The knowledge assistant isn't switched on for your account yet.";

export const STARTERS_CLIENT = [
  "What action points did we agree?",
  "What is still waiting on a decision?",
  "Summarise where we are on each pillar",
  "Who did we agree is our ideal customer?",
];
export const STARTERS_ALL = [
  "Which clients have pending decisions?",
  "What action points are open across clients?",
  "Summarise where each client is on the pillars",
  "Which clients have agreed their ideal customer?",
];
export const STARTERS_INTERNAL = [
  "What does our delivery framework say about discovery?",
  "Summarise our playbook for a first pillar session",
  "What guidance do we have on pricing conversations?",
];
/** @type {import("./agent-icons.js").IconName[]} */
const STARTER_ICONS = ["list", "clock", "layers", "target"];
/** @type {import("./agent-icons.js").IconName[]} */
const INTERNAL_ICONS = ["book", "layers", "target"];

/** @type {Array<["bullets" | "short", string]>} */
export const FORMAT_OPTIONS = [
  ["bullets", "Bullets"],
  ["short", "Short"],
];

const PILLAR_OPTIONS = [
  ["", "All pillars"],
  ...Array.from({ length: 10 }, (_, i) => [String(i + 1), `Pillar ${i + 1}`]),
  ["review", "Review"],
];

/**
 * @typedef {import("../cloud/knowledge.js").AskResult} AskResult
 * @typedef {import("./agent-store.js").AgentStore} AgentStore
 * @typedef {import("./agent-store.js").AgentAskInput} AgentAskInput
 * @typedef {import("./agent-store.js").Turn} Turn
 * @typedef {{ id: string, name: string }} OrgOption
 * @typedef {{ orgs?: OrgOption[], activeOrgId?: string | null, orgName?: string }} CoreUpdate
 * @typedef {{
 *   mode: "staff" | "client",
 *   compact?: boolean,
 *   store: AgentStore,
 *   ask: (input: AgentAskInput) => Promise<AskResult>,
 *   idPrefix?: string,
 *   orgs?: OrgOption[],
 *   activeOrgId?: string | null,
 *   orgName?: string,
 *   internalOrg?: OrgOption,
 *   helpDocs?: import("./knowledge-help.js").HelpDoc[],
 *   helpLabel?: string,
 *   headerActions?: HTMLElement[],
 *   followPreferred?: boolean,
 *   stickyPick?: boolean,
 *   clipboard?: { writeText: (text: string) => Promise<void> } | null,
 *   now?: () => Date,
 *   h?: typeof defaultH,
 * }} ChatCoreOptions
 * @typedef {HTMLElement & {
 *   update: (next: CoreUpdate) => void,
 *   restoreFocus: () => void,
 *   focusInput: () => void,
 *   currentKey: () => string,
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
function reducedMotion() {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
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
  const id = opts.idPrefix ?? "agent";
  const internalId = opts.internalOrg?.id ?? "";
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
      h("span", {}, "Clear"),
    ])
  );
  clearBtn.setAttribute("aria-label", "Clear conversation");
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

  // ---------- Controls ----------
  /**
   * @param {string} forId
   * @param {string} text
   * @param {HTMLElement} control
   * @param {string} [cls]
   */
  const field = (forId, text, control, cls = "") =>
    h("div", { class: `agent-field ${cls}`.trim() }, [
      h("label", { class: "agent-label", for: forId }, text),
      control,
    ]);

  const clientSelect = /** @type {HTMLSelectElement} */ (
    h("select", { id: `${id}-client`, class: "agent-select" })
  );
  const pillarSelect = /** @type {HTMLSelectElement} */ (
    h(
      "select",
      { id: `${id}-pillar`, class: "agent-select" },
      PILLAR_OPTIONS.map(([v, label]) => h("option", { value: v }, label)),
    )
  );
  // Answer format (requirement 8): Bullets (default) or Short, shared by every thread.
  const formatSelect = /** @type {HTMLSelectElement} */ (
    h(
      "select",
      { id: `${id}-format`, class: "agent-select" },
      FORMAT_OPTIONS.map(([v, label]) => h("option", { value: v }, label)),
    )
  );
  formatSelect.value = store.getFormat();
  const pillarField = field(`${id}-pillar`, "Pillar", pillarSelect, "agent-pillar-field");
  const showPillar = staff && !compact;
  const controls = h("div", { class: "agent-controls" }, [
    staff ? field(`${id}-client`, "Client", clientSelect, "agent-client-field") : null,
    showPillar ? pillarField : null,
    field(`${id}-format`, "Answer format", formatSelect, "agent-format-field"),
  ]);

  // ---------- Thread ----------
  const threadBox = h("div", {
    class: "agent-thread",
    role: "log",
    "aria-live": "polite",
    "aria-label": "Conversation",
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
          ? "Answers come only from uploaded Session Capture Forms and documents. You see which sessions each answer drew on; clients will not."
          : "Answers come only from the sessions BeDeveloped has delivered.",
      );

  const body = h("div", { class: "agent-body" }, [controls, threadBox, composer, footnote]);
  const noOrgs = h("p", { class: "agent-no-orgs" }, "Create an organisation first.");
  root.append(head, body);

  // ---------- State ----------
  /** @type {string | null | undefined} */
  let lastActive;
  let userPicked = false;
  /** Signature of what was last drawn, to decide when to scroll to the latest. */
  let drawn = "";
  /** @type {WeakMap<Turn, { status: string, el: HTMLElement }>} */
  const turnCache = new WeakMap();
  /** @type {WeakSet<Turn>} */
  const sourcesOpen = new WeakSet();

  /** The selected thread's key: an org id, ALL, or SELF in client mode. */
  const currentKey = () =>
    !staff ? SELF : clientSelect.value === ALL_OPTION ? ALL : clientSelect.value;

  function chipText() {
    if (!staff) return orgName;
    const opt = clientSelect.selectedOptions?.[0];
    return opt ? opt.textContent || "" : "";
  }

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
        {
          class: "agent-sources-toggle",
          type: "button",
          "aria-expanded": String(open),
        },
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
  function agentBody(turn) {
    if (turn.status === "pending") {
      return [
        h("div", { class: "agent-typing", role: "status" }, [
          h("span", { class: "agent-dot" }),
          h("span", { class: "agent-dot" }),
          h("span", { class: "agent-dot" }),
          h("span", { class: "agent-sr" }, "Thinking…"),
        ]),
      ];
    }
    if (turn.status === "error") {
      const notOn =
        !staff &&
        (turn.errorCode === "functions/failed-precondition" ||
          turn.errorCode === "failed-precondition");
      return [
        h(
          "div",
          { class: notOn ? "agent-hint knowledge-hint" : "agent-error auth-error" },
          notOn ? NOT_ON_YET : turn.error || "The agent couldn't answer.",
        ),
      ];
    }
    const r = /** @type {AskResult} */ (turn.result);
    const items = r.answered ? bulletItems(r.answer) : null;
    /** @type {Array<HTMLElement | null>} */
    const out = [
      items
        ? h(
            "ul",
            { class: "agent-answer agent-bullets knowledge-answer-text" },
            items.map((t) => h("li", {}, t)),
          )
        : h("div", { class: "agent-answer knowledge-answer-text" }, r.answer),
    ];
    if (!r.answered && staff) {
      out.push(
        h(
          "div",
          { class: "agent-not-covered" },
          turn.scope === "all"
            ? "Not covered by any client's delivered material. Logged as unanswered."
            : "Not covered by this client's delivered material. Logged as unanswered.",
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

  /** @param {Turn} turn */
  function turnNode(turn) {
    const cached = turnCache.get(turn);
    if (cached && cached.status === turn.status) return cached.el;
    const el = h("div", { class: "agent-turn" }, [
      h("div", { class: "agent-row agent-row-user" }, [
        h("div", { class: "agent-msg agent-msg-user" }, [
          h("span", { class: "agent-sr" }, "You: "),
          h("div", { class: "agent-msg-text" }, turn.question),
          h("div", { class: "agent-time" }, clockTime(turn.askedAt)),
        ]),
      ]),
      h("div", { class: "agent-row agent-row-agent" }, [
        agentMark("agent-avatar"),
        h("div", { class: "agent-msg agent-msg-agent" }, [
          h("span", { class: "agent-sr" }, "Agent: "),
          ...agentBody(turn),
        ]),
      ]),
    ]);
    if (cached) cached.el.replaceWith(el);
    turnCache.set(turn, { status: turn.status, el });
    return el;
  }

  /** @param {string} key */
  function emptyState(key) {
    const all = key === ALL;
    const internal = !!internalId && key === internalId;
    const text = !staff
      ? `Ask about the sessions BeDeveloped has delivered to ${orgName || "you"}. Answers come only from that material.`
      : all
        ? "Ask a question across every client with live knowledge. Each point names its client. The internal workspace is not included."
        : internal
          ? "Ask about BeDeveloped's own delivery material. Staff only; clients never see this workspace."
          : "Ask a question about this client's delivered sessions. Answers come only from uploaded Session Capture Forms and documents.";
    const starters = all ? STARTERS_ALL : internal ? STARTERS_INTERNAL : STARTERS_CLIENT;
    const icons = internal ? INTERNAL_ICONS : STARTER_ICONS;
    return h("div", { class: "agent-empty" }, [
      agentMark("agent-mark-lg"),
      h("p", { class: "agent-empty-title" }, "How can I help?"),
      h("p", { class: "agent-empty-text" }, text),
      h(
        "div",
        { class: "agent-starters" },
        starters.map((q, i) =>
          h("button", { class: "agent-starter", type: "button", onclick: () => void send(q) }, [
            icon(icons[i % icons.length], "agent-icon agent-starter-icon"),
            h("span", {}, q),
          ]),
        ),
      ),
    ]);
  }

  /** @param {boolean} smooth */
  function scrollToEnd(smooth) {
    const top = threadBox.scrollHeight;
    if (smooth && !reducedMotion() && typeof threadBox.scrollTo === "function") {
      threadBox.scrollTo({ top, behavior: "smooth" });
    } else {
      threadBox.scrollTop = top;
    }
  }

  function syncComposer() {
    const thread = store.thread(currentKey());
    const len = input.value.length;
    askBtn.disabled = thread.pending || !input.value.trim();
    askBtn.classList.toggle("is-loading", thread.pending);
    askBtn.setAttribute("aria-label", thread.pending ? "Thinking…" : "Send");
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

  function render() {
    if (!body.isConnected && !root.contains(body)) return;
    const key = currentKey();
    const thread = store.thread(key);
    const all = key === ALL;
    const internal = !!internalId && key === internalId;
    pillarField.hidden = all;
    clearBtn.disabled = thread.pending || !thread.turns.length;
    chip.textContent = chipText();
    chip.hidden = !chip.textContent;
    input.placeholder = !staff
      ? "Ask about your sessions…"
      : all
        ? "Ask across all clients…"
        : internal
          ? "Ask about BeDeveloped's internal material…"
          : "Ask about this client…";
    if (formatSelect.value !== store.getFormat()) formatSelect.value = store.getFormat();
    syncComposer();

    const last = thread.turns[thread.turns.length - 1];
    const sig = `${key}|${thread.turns.length}|${last ? last.status : ""}`;
    if (sig === drawn) return;
    const sameKey = drawn.split("|")[0] === key;
    drawn = sig;
    if (!thread.turns.length) threadBox.replaceChildren(emptyState(key));
    else threadBox.replaceChildren(...thread.turns.map(turnNode));
    scrollToEnd(sameKey);
  }

  /** @param {string} raw */
  async function send(raw) {
    const question = raw.trim().slice(0, MAX_QUESTION);
    const key = currentKey();
    if (!question || !key) return;
    const thread = store.thread(key);
    if (thread.pending) return;
    store.setFormat(formatSelect.value === "short" ? "short" : "bullets");
    const all = key === ALL;
    /** @type {AgentAskInput} */
    let req;
    if (!staff) req = { question };
    else if (all) req = { scope: "all", question };
    else {
      req = { orgId: key, question };
      const pillar = showPillar ? pillarSelect.value : "";
      if (pillar) req.pillar = pillar;
    }
    req.format = store.getFormat();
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
    store.clear(currentKey());
    input.focus({ preventScroll: true });
  });
  clientSelect.addEventListener("change", () => {
    userPicked = true;
    render();
  });
  formatSelect.addEventListener("change", () =>
    store.setFormat(formatSelect.value === "short" ? "short" : "bullets"),
  );
  const unsubscribe = store.subscribe(render);

  /**
   * Refresh the client list and follow the org open in the top bar without
   * rebuilding: conversations and asks in flight are kept.
   * @param {CoreUpdate} next
   */
  root.update = (next) => {
    if (!staff) {
      if (next.orgName !== undefined && next.orgName !== orgName) {
        orgName = next.orgName;
        drawn = "";
      }
      render();
      return;
    }
    const orgs = next.orgs ?? [];
    if (!orgs.length) {
      if (root.contains(body)) body.replaceWith(noOrgs);
      return;
    }
    if (!root.contains(body)) noOrgs.replaceWith(body);

    const prev = clientSelect.value;
    const options = opts.internalOrg
      ? [...orgs.filter((o) => o.id !== internalId), opts.internalOrg]
      : orgs;
    const wanted = [...options.map((o) => o.id), ALL_OPTION];
    if (wanted.join("|") !== [...clientSelect.options].map((o) => o.value).join("|")) {
      clientSelect.replaceChildren(
        ...options.map((o) => h("option", { value: o.id }, o.name)),
        h("option", { value: ALL_OPTION }, "All clients"),
      );
    } else {
      options.forEach((o, i) => {
        if (clientSelect.options[i].textContent !== o.name)
          clientSelect.options[i].textContent = o.name;
      });
    }

    const activeChanged = next.activeOrgId !== lastActive;
    lastActive = next.activeOrgId;
    let want = prev;
    const preferred = opts.followPreferred ? store.takePreferredKey() : null;
    if (preferred) {
      want = preferred === ALL ? ALL_OPTION : preferred;
    } else if (
      activeChanged &&
      !(opts.stickyPick && userPicked) &&
      next.activeOrgId &&
      orgs.some((o) => o.id === next.activeOrgId)
    ) {
      want = next.activeOrgId;
    }
    if (want !== ALL_OPTION && !options.some((o) => o.id === want)) want = orgs[0].id;
    clientSelect.value = want;
    render();
  };

  root.currentKey = currentKey;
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

  root.update({ orgs: opts.orgs ?? [], activeOrgId: opts.activeOrgId, orgName });
  return root;
}
