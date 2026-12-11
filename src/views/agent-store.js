// src/views/agent-store.js
// @ts-check
// Client Knowledge Agent: the conversation store shared by the Agent page
// (agent-chat.js) and the floating widget (agent-widget.js).
//
// No DOM. One thread per key (an org id, ALL for "All clients", or SELF for a
// client asking about their own org). Both surfaces render from the same
// threads, so a conversation started in the widget carries on in the Agent
// page and the other way round, asks in flight included: an answer always
// lands in the thread it was asked from. Kept in memory for the life of the
// page (not a reload). Listeners hear about every change.

export const MAX_QUESTION = 500;
export const HISTORY_TURNS = 6;
export const HISTORY_ANSWER_CHARS = 2000;
/** Thread key for the all-clients conversation (org ids are Firestore ids, never this). */
export const ALL = "all";
/** Thread key for a client asking about their own org (client mode). */
export const SELF = "__self__";

/**
 * @typedef {import("../cloud/knowledge.js").AskResult} AskResult
 * @typedef {{ question: string, answer: string }} HistoryTurn
 * @typedef {{ orgId?: string, scope?: "client" | "all", question: string, pillar?: string,
 *   format?: "bullets" | "short", history?: HistoryTurn[] }} AgentAskInput
 * @typedef {{ question: string, scope: "client" | "all", status: "pending" | "done" | "error",
 *   result?: AskResult, error?: string, errorCode?: string, askedAt?: number,
 *   answeredAt?: number }} Turn
 * @typedef {{ turns: Turn[], pending: boolean }} Thread
 * @typedef {"bullets" | "short"} AnswerFormat
 * @typedef {{
 *   thread: (key: string) => Thread,
 *   ask: (key: string, req: AgentAskInput, ask: (input: AgentAskInput) => Promise<AskResult>) => Promise<void>,
 *   clear: (key: string) => void,
 *   subscribe: (fn: () => void) => () => void,
 *   getFormat: () => AnswerFormat,
 *   setFormat: (f: AnswerFormat) => void,
 *   setPreferredKey: (key: string | null) => void,
 *   takePreferredKey: () => string | null,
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

/** @returns {AgentStore} */
export function createAgentStore() {
  /** @type {Map<string, Thread>} */
  let threads = new Map();
  /** @type {Set<() => void>} */
  const listeners = new Set();
  /** @type {AnswerFormat} */
  let format = "bullets";
  /** @type {string | null} */
  let preferred = null;

  const emit = () => listeners.forEach((fn) => fn());

  /** @param {string} key */
  function thread(key) {
    let t = threads.get(key);
    if (!t) {
      t = { turns: [], pending: false };
      threads.set(key, t);
    }
    return t;
  }

  return {
    thread,
    async ask(key, req, ask) {
      const t = thread(key);
      if (t.pending) return;
      const history = historyFor(t.turns);
      /** @type {AgentAskInput} */
      const full = { ...req };
      if (history.length) full.history = history;
      /** @type {Turn} */
      const turn = {
        question: req.question,
        scope: req.scope === "all" ? "all" : "client",
        status: "pending",
        askedAt: Date.now(),
      };
      t.turns.push(turn);
      t.pending = true;
      emit();
      try {
        turn.result = await ask(full);
        turn.status = "done";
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
    clear(key) {
      const t = thread(key);
      if (t.pending) return;
      t.turns = [];
      emit();
    },
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    getFormat: () => format,
    setFormat(f) {
      const next = f === "short" ? "short" : "bullets";
      if (next === format) return;
      format = next;
      emit();
    },
    setPreferredKey(key) {
      preferred = key;
    },
    takePreferredKey() {
      const k = preferred;
      preferred = null;
      return k;
    },
    reset() {
      threads = new Map();
      preferred = null;
      format = "bullets";
      emit();
    },
  };
}

/** The one store the Agent page and the widget share (module singleton). */
export const sharedAgentStore = createAgentStore();
