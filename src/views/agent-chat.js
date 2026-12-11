// src/views/agent-chat.js
// @ts-check
// Client Knowledge Agent: the "Agent" chat page (route "knowledge").
//
// ADMINS ONLY for now (src/auth/knowledge-gate.js agentPageVisible: role
// "admin" and VITE_KNOWLEDGE_ADMIN=1). Clients get a version of it later,
// after approval. The server is the real control: it answers staff for any
// client and refuses clients anything but their own org.
//
// One conversation per client (plus one for "All clients"), kept in memory
// for the life of the page: they survive moving around the app and the app's
// frequent re-renders, not a reload. main.js creates this element once and
// calls update() on each render, so an ask in flight lands in its own thread
// even if the admin has switched client meanwhile.
//
// Follow-ups: each ask sends the last few completed turns of its thread as
// `history`, so "and who owns that?" can be resolved. Answers still come only
// from the client's uploaded Session Capture Forms and documents.
//
// Scope gaps (Dec 2026): an answer format switch (Bullets / Short, sent as
// `format`), the internal BeDeveloped workspace as a picker option (staff
// only; the server leaves it out of "All clients"), and a "?" that opens the
// admin guide and the uploader cheat sheet.
import { h as defaultH } from "../ui/dom.js";
import { pendingButton } from "../ui/pending-button.js";
import { answerNodes, INTERNAL_ORG_ID, STAFF_HELP_DOCS, withInternal } from "./knowledge-admin.js";
import { helpButton } from "./knowledge-help.js";

export const MAX_QUESTION = 500;
export const HISTORY_TURNS = 6;
export const HISTORY_ANSWER_CHARS = 2000;
/** Thread key for the all-clients conversation (org ids are Firestore ids, never this). */
export const ALL = "all";
const ALL_OPTION = "__all__";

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
 * @typedef {{ question: string, answer: string }} HistoryTurn
 * @typedef {{ orgId?: string, scope?: "client" | "all", question: string, pillar?: string,
 *   format?: "bullets" | "short", history?: HistoryTurn[] }} AgentAskInput
 * @typedef {{ question: string, scope: "client" | "all", status: "pending" | "done" | "error",
 *   result?: AskResult, error?: string }} Turn
 * @typedef {{ turns: Turn[], pending: boolean }} Thread
 * @typedef {{ id: string, name: string }} OrgOption
 * @typedef {{
 *   orgs: OrgOption[],
 *   activeOrgId?: string | null,
 *   ask: (input: AgentAskInput) => Promise<AskResult>,
 *   h?: typeof defaultH,
 * }} AgentChatDeps
 * @typedef {HTMLElement & {
 *   update: (next: { orgs: OrgOption[], activeOrgId?: string | null }) => void,
 *   restoreFocus: () => void,
 * }} AgentChat
 */

/**
 * The last up to HISTORY_TURNS completed turns, oldest first, answers cut to
 * HISTORY_ANSWER_CHARS. Turns that failed or are still waiting are left out.
 * @param {Turn[]} turns
 * @returns {HistoryTurn[]}
 */
export function historyFor(turns) {
  return turns
    .filter((t) => t.status === "done" && t.result)
    .slice(-HISTORY_TURNS)
    .map((t) => ({
      question: t.question,
      answer: (t.result?.answer ?? "").slice(0, HISTORY_ANSWER_CHARS),
    }));
}

/**
 * @param {AgentChatDeps} deps
 * @returns {AgentChat}
 */
export function createAgentChat(deps) {
  const h = deps.h ?? defaultH;
  const root = /** @type {AgentChat} */ (
    h("section", { class: "agent-chat", "aria-label": "Ask the agent" })
  );
  root.appendChild(
    h("p", { class: "muted-paragraph" }, [
      h("span", { class: "badge amber" }, "Admin only"),
      " Ask the agent about any client's delivered sessions. Answers come only from uploaded" +
        " Session Capture Forms and documents. You see which sessions each answer drew on; clients will not. ",
      helpButton({ label: "Help: client knowledge agent", docs: STAFF_HELP_DOCS, h }),
    ]),
  );
  const card = h("div", { class: "card agent-chat-card" });
  root.appendChild(card);

  /** @type {Map<string, Thread>} */
  const threads = new Map();
  /** @type {string | null | undefined} */
  let lastActive;

  const clientSelect = /** @type {HTMLSelectElement} */ (
    h("select", { id: "agent-client", class: "knowledge-select" })
  );
  const pillarSelect = /** @type {HTMLSelectElement} */ (
    h(
      "select",
      { id: "agent-pillar", class: "knowledge-select" },
      PILLAR_OPTIONS.map(([v, label]) => h("option", { value: v }, label)),
    )
  );
  const pillarField = h("div", { class: "knowledge-field agent-pillar-field" }, [
    h("label", { class: "settings-form-label", for: "agent-pillar" }, "Pillar"),
    pillarSelect,
  ]);
  // Answer format (requirement 8): Bullets (default) or Short, for every thread.
  const formatSelect = /** @type {HTMLSelectElement} */ (
    h(
      "select",
      { id: "agent-format", class: "knowledge-select" },
      FORMAT_OPTIONS.map(([v, label]) => h("option", { value: v }, label)),
    )
  );
  const formatField = h("div", { class: "knowledge-field agent-format-field" }, [
    h("label", { class: "settings-form-label", for: "agent-format" }, "Answer format"),
    formatSelect,
  ]);
  const clearBtn = /** @type {HTMLButtonElement} */ (
    h("button", { class: "btn ghost sm agent-clear", type: "button" }, "Clear conversation")
  );
  const threadBox = h("div", {
    class: "agent-thread",
    role: "log",
    "aria-live": "polite",
    "aria-label": "Conversation",
  });
  const input = /** @type {HTMLTextAreaElement} */ (
    h("textarea", {
      id: "agent-question",
      class: "knowledge-question agent-input",
      rows: "2",
      "aria-label": "Your question",
      maxlength: String(MAX_QUESTION),
      placeholder: "Ask a question (Enter to send, Shift+Enter for a new line)",
    })
  );
  const askBtn = /** @type {HTMLButtonElement} */ (
    h("button", { class: "btn agent-ask", type: "button" }, "Ask")
  );
  const pending = pendingButton(askBtn, "Thinking…");

  /** The selected thread's key: an org id, or ALL. */
  const currentKey = () => (clientSelect.value === ALL_OPTION ? ALL : clientSelect.value);

  /** @param {string} key */
  function threadFor(key) {
    let t = threads.get(key);
    if (!t) {
      t = { turns: [], pending: false };
      threads.set(key, t);
    }
    return t;
  }

  /** @param {Turn} turn */
  function turnNodes(turn) {
    const nodes = [
      h("div", { class: "agent-msg agent-msg-user" }, [
        h("div", { class: "agent-msg-who" }, "You"),
        h("div", { class: "agent-msg-text" }, turn.question),
      ]),
    ];
    /** @type {Array<HTMLElement | string>} */
    let body;
    if (turn.status === "pending") body = [h("div", { class: "agent-msg-wait" }, "Thinking…")];
    else if (turn.status === "error")
      body = [h("div", { class: "auth-error" }, turn.error || "The agent couldn't answer.")];
    else body = answerNodes(/** @type {AskResult} */ (turn.result), turn.scope, h);
    nodes.push(
      h("div", { class: "agent-msg agent-msg-agent" }, [
        h("div", { class: "agent-msg-who" }, "Agent"),
        ...body,
      ]),
    );
    return nodes;
  }

  function renderThread() {
    const key = currentKey();
    const thread = threadFor(key);
    const all = key === ALL;
    const internal = key === INTERNAL_ORG_ID;
    pillarField.hidden = all;
    clearBtn.disabled = thread.pending || !thread.turns.length;
    input.placeholder = all
      ? "Ask across all clients (Enter to send, Shift+Enter for a new line)"
      : internal
        ? "Ask about BeDeveloped's internal material (Enter to send, Shift+Enter for a new line)"
        : "Ask about this client (Enter to send, Shift+Enter for a new line)";
    if (thread.pending) pending.start();
    else pending.stop();

    if (!thread.turns.length) {
      threadBox.replaceChildren(
        h("div", { class: "agent-empty" }, [
          h(
            "p",
            { class: "muted-paragraph" },
            all
              ? "Ask a question across every client with live knowledge. Each point names its client. The internal workspace is not included."
              : internal
                ? "Ask about BeDeveloped's own delivery material. Staff only; clients never see this workspace."
                : "Ask a question about this client's delivered sessions. Try one of these:",
          ),
          h(
            "div",
            { class: "agent-starters" },
            (all ? STARTERS_ALL : internal ? STARTERS_INTERNAL : STARTERS_CLIENT).map((q) =>
              h(
                "button",
                {
                  class: "btn secondary sm agent-starter",
                  type: "button",
                  onclick: () => void send(q),
                },
                q,
              ),
            ),
          ),
        ]),
      );
    } else {
      threadBox.replaceChildren(...thread.turns.flatMap(turnNodes));
    }
    threadBox.scrollTop = threadBox.scrollHeight;
  }

  /** @param {string} raw */
  async function send(raw) {
    const question = raw.trim().slice(0, MAX_QUESTION);
    const key = currentKey();
    if (!question || !key) return;
    const thread = threadFor(key);
    if (thread.pending) return;
    const all = key === ALL;
    const history = historyFor(thread.turns);
    const pillar = all ? "" : pillarSelect.value;
    /** @type {AgentAskInput} */
    const req = all ? { scope: "all", question } : { orgId: key, question };
    if (pillar) req.pillar = pillar;
    req.format = formatSelect.value === "short" ? "short" : "bullets";
    if (history.length) req.history = history;

    /** @type {Turn} */
    const turn = { question, scope: all ? "all" : "client", status: "pending" };
    thread.turns.push(turn);
    thread.pending = true;
    if (raw === input.value) input.value = "";
    renderThread();
    try {
      turn.result = await deps.ask(req);
      turn.status = "done";
    } catch (err) {
      turn.status = "error";
      turn.error = (err && /** @type {*} */ (err).message) || "The agent couldn't answer just now.";
    } finally {
      thread.pending = false;
      // The thread may have been switched away from meanwhile: only redraw it if it's on screen.
      if (currentKey() === key) renderThread();
    }
  }

  askBtn.addEventListener("click", () => void send(input.value));
  input.addEventListener("keydown", (e) => {
    const k = /** @type {KeyboardEvent} */ (e);
    if (k.key === "Enter" && !k.shiftKey && !k.isComposing) {
      k.preventDefault();
      void send(input.value);
    }
  });
  clearBtn.addEventListener("click", () => {
    const thread = threadFor(currentKey());
    if (thread.pending) return;
    thread.turns = [];
    renderThread();
    input.focus({ preventScroll: true });
  });
  clientSelect.addEventListener("change", renderThread);

  const empty = h("p", { class: "muted-paragraph" }, "Create an organisation first.");
  const body = h("div", {}, [
    h("div", { class: "row agent-controls" }, [
      h("div", { class: "knowledge-field" }, [
        h("label", { class: "settings-form-label", for: "agent-client" }, "Client"),
        clientSelect,
      ]),
      pillarField,
      formatField,
      clearBtn,
    ]),
    threadBox,
    h("div", { class: "row agent-composer" }, [input, askBtn]),
  ]);

  /**
   * Refresh the client list and follow the org open in the top bar without
   * rebuilding: conversations and asks in flight are kept.
   * @param {{ orgs: OrgOption[], activeOrgId?: string | null }} next
   */
  root.update = (next) => {
    if (!next.orgs.length) {
      card.replaceChildren(empty);
      return;
    }
    if (!card.contains(body)) card.replaceChildren(body);

    const prev = clientSelect.value;
    const options = withInternal(next.orgs);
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
    if (activeChanged && next.activeOrgId && next.orgs.some((o) => o.id === next.activeOrgId)) {
      want = next.activeOrgId;
    }
    if (want !== ALL_OPTION && !options.some((o) => o.id === want)) want = next.orgs[0].id;
    clientSelect.value = want;
    if (want !== prev || !threadBox.childNodes.length) renderThread();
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

  root.update({ orgs: deps.orgs, activeOrgId: deps.activeOrgId });
  return root;
}
