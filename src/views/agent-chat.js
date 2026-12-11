// src/views/agent-chat.js
// @ts-check
// Client Knowledge Agent: the "Agent" chat page (route "knowledge").
//
// ADMINS ONLY for now (src/auth/knowledge-gate.js agentPageVisible: role
// "admin" and VITE_KNOWLEDGE_ADMIN=1). Clients get a version of it later,
// after approval. The server is the real control: it answers staff for any
// client and refuses clients anything but their own org.
//
// The chat itself is agent-chat-core.js, shared with the floating widget
// (agent-widget.js). Conversations live in the shared store
// (agent-store.js): one per client, one for "All clients" and one for the
// internal workspace, kept in memory for the life of the page. A
// conversation started in the widget carries on here and the other way
// round; "Open full page" in the widget lands on the widget's thread.
// main.js creates this element once and calls update() on each render, so an
// ask in flight lands in its own thread even if the admin has switched client.
//
// Follow-ups: each ask sends the last few completed turns of its thread as
// `history`, so "and who owns that?" can be resolved. Answers still come only
// from the client's uploaded Session Capture Forms and documents.
import { INTERNAL_ORG, STAFF_HELP_DOCS } from "./knowledge-admin.js";
import { createChatCore } from "./agent-chat-core.js";
import { sharedAgentStore } from "./agent-store.js";

export {
  MAX_QUESTION,
  HISTORY_TURNS,
  HISTORY_ANSWER_CHARS,
  ALL,
  historyFor,
} from "./agent-store.js";
export {
  STARTERS_CLIENT,
  STARTERS_ALL,
  STARTERS_INTERNAL,
  FORMAT_OPTIONS,
} from "./agent-chat-core.js";

/**
 * @typedef {import("./agent-store.js").AgentAskInput} AgentAskInput
 * @typedef {import("./agent-store.js").AgentStore} AgentStore
 * @typedef {{ id: string, name: string }} OrgOption
 * @typedef {{
 *   orgs: OrgOption[],
 *   activeOrgId?: string | null,
 *   ask: (input: AgentAskInput) => Promise<import("../cloud/knowledge.js").AskResult>,
 *   store?: AgentStore,
 *   clipboard?: { writeText: (text: string) => Promise<void> } | null,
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
    orgs: deps.orgs,
    activeOrgId: deps.activeOrgId,
    internalOrg: INTERNAL_ORG,
    helpDocs: STAFF_HELP_DOCS,
    helpLabel: "Help: client knowledge agent",
    followPreferred: true,
    clipboard: deps.clipboard,
    h: deps.h,
  });
}
