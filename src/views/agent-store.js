// src/views/agent-store.js
// @ts-check
// Client Knowledge Agent: the conversation store shared by the Agent page
// (agent-chat.js) and the floating widget (agent-widget.js).
//
// No DOM. Conversational contract (docs/client-knowledge-agent/
// CONVERSATIONAL-CONTRACT.md): staff have ONE conversation (key STAFF), not
// one per client, because the server works out which client(s) a question is
// about; a client asking about their own org uses SELF. Both surfaces render
// from the same threads, so a conversation started in the widget carries on
// in the Agent page and the other way round, asks in flight included. Kept in
// memory for the life of the page (not a reload). Listeners hear about every
// change.
//
// Follow-ups: each ask sends `history` (the last HISTORY_TURNS completed
// turns). A staff ask (scope "auto") also sends `contextOrgIds`: the org ids
// the server resolved for the latest answer, so "and who owns that?" stays on
// the same client(s).

export const MAX_QUESTION = 500;
export const HISTORY_TURNS = 6;
export const HISTORY_ANSWER_CHARS = 2000;
/** The server accepts at most this many contextOrgIds. */
export const MAX_CONTEXT_ORGS = 5;
/** Thread key for the one staff conversation. */
export const STAFF = "staff";
/** Thread key for a client asking about their own org (client mode). */
export const SELF = "__self__";

/**
 * @typedef {import("../cloud/knowledge.js").AskResult} AskResult
 * @typedef {import("../cloud/knowledge.js").AskResolved} AskResolved
 * @typedef {{ question: string, answer: string }} HistoryTurn
 * @typedef {"small" | "medium" | "large"} AnswerLength
 * @typedef {{ question: string, scope?: "auto", history?: HistoryTurn[],
 *   contextOrgIds?: string[], length?: AnswerLength }} AgentAskInput
 * @typedef {{ status: "pending" | "done" | "error", result?: AskResult, error?: string }} LengthView
 * @typedef {{ question: string, status: "pending" | "done" | "error",
 *   result?: AskResult, error?: string, errorCode?: string, askedAt?: number,
 *   answeredAt?: number, revealed?: boolean, request?: AgentAskInput,
 *   view?: AnswerLength, lengths?: Partial<Record<AnswerLength, LengthView>>,
 *   rev?: number }} Turn
 * @typedef {{ turns: Turn[], pending: boolean, contextOrgIds: string[] }} Thread
 * @typedef {{
 *   thread: (key: string) => Thread,
 *   ask: (key: string, req: AgentAskInput, ask: (input: AgentAskInput) => Promise<AskResult>,
 *     opts?: { allLengths?: boolean }) => Promise<void>,
 *   showLength: (turn: Turn, length: AnswerLength, ask: (input: AgentAskInput) => Promise<AskResult>) => Promise<void>,
 *   clear: (key: string) => void,
 *   subscribe: (fn: () => void) => () => void,
 *   reset: () => void,
 * }} AgentStore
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
 * The org ids to pass back as contextOrgIds after an answer: the resolved
 * orgs for one client, several clients or the internal workspace (at most
 * MAX_CONTEXT_ORGS). "Across all clients" keeps no context, so a follow-up
 * that names nobody goes back to all clients.
 * @param {AskResolved | undefined} resolved
 * @returns {string[] | null} null when the answer carried no resolution (keep the old context)
 */
export function contextFrom(resolved) {
  if (!resolved || typeof resolved !== "object") return null;
  if (resolved.mode === "all") return [];
  const ids = (Array.isArray(resolved.orgs) ? resolved.orgs : [])
    .map((o) => (o && typeof o.id === "string" ? o.id : ""))
    .filter(Boolean);
  return [...new Set(ids)].slice(0, MAX_CONTEXT_ORGS);
}

/** @returns {AgentStore} */
export function createAgentStore() {
  /** @type {Map<string, Thread>} */
  let threads = new Map();
  /** @type {Set<() => void>} */
  const listeners = new Set();

  const emit = () => listeners.forEach((fn) => fn());

  /** @param {string} key */
  function thread(key) {
    let t = threads.get(key);
    if (!t) {
      t = { turns: [], pending: false, contextOrgIds: [] };
      threads.set(key, t);
    }
    return t;
  }

  /**
   * Ask one turn's question again at another length and keep the answer.
   * @param {Turn} turn
   * @param {AnswerLength} length
   * @param {(input: AgentAskInput) => Promise<AskResult>} ask
   */
  async function fetchLength(turn, length, ask) {
    if (!turn.request) return;
    turn.lengths ??= {};
    /** @type {LengthView} */
    const view = { status: "pending" };
    turn.lengths[length] = view;
    turn.rev = (turn.rev ?? 0) + 1;
    emit();
    try {
      view.result = await ask({ ...turn.request, length });
      view.status = "done";
    } catch (err) {
      view.status = "error";
      view.error = /** @type {*} */ (err)?.message || "The agent couldn't answer just now.";
    } finally {
      turn.rev = (turn.rev ?? 0) + 1;
      emit();
    }
  }

  return {
    thread,
    /**
     * allLengths (staff test, 18 Dec): ask for the medium and large answers at
     * the same time as the small one, so all three are ready to compare. The
     * small answer still decides when the turn is done.
     */
    async ask(key, req, ask, opts = {}) {
      const t = thread(key);
      if (t.pending) return;
      const history = historyFor(t.turns);
      /** @type {AgentAskInput} */
      const full = { question: req.question };
      if (history.length) full.history = history;
      if (req.scope === "auto") {
        full.scope = "auto";
        if (t.contextOrgIds.length) full.contextOrgIds = [...t.contextOrgIds];
      }
      /** @type {Turn} */
      const turn = {
        question: req.question,
        status: "pending",
        askedAt: Date.now(),
        request: { ...full },
        view: "small",
        rev: 0,
      };
      t.turns.push(turn);
      t.pending = true;
      if (opts.allLengths) {
        turn.lengths = {};
        for (const length of /** @type {AnswerLength[]} */ (["medium", "large"])) {
          void fetchLength(turn, length, ask);
        }
      }
      emit();
      try {
        turn.result = await ask(full);
        turn.status = "done";
        turn.lengths = { ...turn.lengths, small: { status: "done", result: turn.result } };
        const ctx = contextFrom(turn.result?.resolved);
        if (ctx && threads.get(key) === t) t.contextOrgIds = ctx;
      } catch (err) {
        const e = /** @type {*} */ (err);
        turn.status = "error";
        turn.error = (e && e.message) || "The agent couldn't answer just now.";
        if (e && typeof e.code === "string") turn.errorCode = e.code;
      } finally {
        turn.answeredAt = Date.now();
        // The thread may have been cleared by reset() meanwhile: only touch a live one.
        if (threads.get(key) === t) t.pending = false;
        emit();
      }
    },
    /**
     * Show one answered turn at another length (17 Dec call: small, medium,
     * large to compare). The same question, history and context are asked
     * again with `length`; each length is fetched once and kept. The turn's
     * own result (and so the history sent with later questions) stays the
     * small answer.
     */
    async showLength(turn, length, ask) {
      if (turn.status !== "done" || !turn.request) return;
      turn.lengths ??= {};
      turn.view = length;
      turn.rev = (turn.rev ?? 0) + 1;
      const have = turn.lengths[length];
      if (have && have.status !== "error") {
        emit();
        return;
      }
      await fetchLength(turn, length, ask);
    },
    clear(key) {
      const t = thread(key);
      if (t.pending) return;
      t.turns = [];
      t.contextOrgIds = [];
      emit();
    },
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    reset() {
      threads = new Map();
      emit();
    },
  };
}

/** The one store the Agent page and the widget share (module singleton). */
export const sharedAgentStore = createAgentStore();
