// src/views/agent-chat.js
// @ts-check
// Client Knowledge Agent: the "Agent" chat page (route "knowledge").
//
// ADMINS ONLY for now (src/auth/knowledge-gate.js agentPageVisible: role
// "admin" and VITE_KNOWLEDGE_ADMIN=1). The server is the real control: it
// answers staff about any client and refuses clients anything but their own
// org.
//
// The chat itself is agent-chat-core.js, shared with the floating widget
// (agent-widget.js). There is ONE staff conversation, in the shared store
// (agent-store.js), kept in memory for the life of the page: no client
// picker, pillar filter or format switch. The admin names a client (or
// several, or none for all clients) in plain words and the server works out
// which (docs/client-knowledge-agent/CONVERSATIONAL-CONTRACT.md). A
// conversation started in the widget carries on here and the other way
// round. main.js creates this element once and calls update() on each
// render, so an ask in flight survives re-renders.
import { STAFF_HELP_DOCS } from "./knowledge-admin.js";
import { createChatCore } from "./agent-chat-core.js";
import { sharedAgentStore } from "./agent-store.js";

export {
  MAX_QUESTION,
  HISTORY_TURNS,
  HISTORY_ANSWER_CHARS,
  STAFF,
  historyFor,
} from "./agent-store.js";
export { STARTERS_STAFF, STARTERS_CLIENT } from "./agent-chat-core.js";

/**
 * @typedef {import("./agent-store.js").AgentAskInput} AgentAskInput
 * @typedef {import("./agent-store.js").AgentStore} AgentStore
 * @typedef {{
 *   ask: (input: AgentAskInput) => Promise<import("../cloud/knowledge.js").AskResult>,
 *   store?: AgentStore,
 *   clipboard?: { writeText: (text: string) => Promise<void> } | null,
 *   reducedMotion?: boolean,
 *   raf?: (cb: (t: number) => void) => number,
 *   cancelRaf?: (id: number) => void,
 *   h?: typeof import("../ui/dom.js").h,
 * }} AgentChatDeps
 * @typedef {import("./agent-chat-core.js").ChatCore} AgentChat
 */

/**
 * @param {AgentChatDeps} deps
 * @returns {AgentChat}
 */
export function createAgentChat(deps) {
  return createChatCore({
    mode: "staff",
    store: deps.store ?? sharedAgentStore,
    ask: deps.ask,
    idPrefix: "agent",
    helpDocs: STAFF_HELP_DOCS,
    helpLabel: "Help: client knowledge agent",
    clipboard: deps.clipboard,
    reducedMotion: deps.reducedMotion,
    raf: deps.raf,
    cancelRaf: deps.cancelRaf,
    h: deps.h,
  });
}
