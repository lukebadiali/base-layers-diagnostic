// src/auth/knowledge-gate.js
// @ts-check
// Client Knowledge Agent: who sees which agent surface in the browser.
//
// Pure functions with no imports, so main.js, chrome.js and router.js can use
// them without pulling the agent views into the main chunk. Callers pass the
// build flags as literals (import.meta.env.VITE_KNOWLEDGE_*), which Vite
// replaces at build time. None of this is the security control: the server
// decides what anyone may ask (functions/src/knowledge/handlers.ts).

/**
 * The "Agent" chat page (top-nav tab, route "knowledge"): admins only, in
 * either position of the Internal/Client view switch, and only when the build
 * sets VITE_KNOWLEDGE_ADMIN=1. Clients get it later, after approval.
 * @param {{ role?: string } | null | undefined} user
 * @param {unknown} adminFlag import.meta.env.VITE_KNOWLEDGE_ADMIN
 * @returns {boolean}
 */
export function agentPageVisible(user, adminFlag) {
  return adminFlag === "1" && !!user && user.role === "admin";
}

/**
 * The dashboard "Ask about your sessions" box (client view only).
 * - Staff previewing the client view see it whenever VITE_KNOWLEDGE_ADMIN=1.
 * - Real clients see it only when VITE_KNOWLEDGE_CLIENT=1 (the client release).
 * Client release = set VITE_KNOWLEDGE_CLIENT to "1" in CI AND write
 * knowledgeConfig/access { clientAccess: true }.
 * @param {{ clientView: boolean, staff: boolean, adminFlag: unknown, clientFlag: unknown }} input
 * @returns {boolean}
 */
export function knowledgeWidgetVisible({ clientView, staff, adminFlag, clientFlag }) {
  if (!clientView) return false;
  return staff ? adminFlag === "1" : clientFlag === "1";
}

/**
 * The floating agent widget (src/views/agent-widget.js), on every route but
 * the Agent tab:
 * - "staff" for admins, exactly when the Agent tab is visible (agentPageVisible);
 * - "client" for real clients, only when the build sets VITE_KNOWLEDGE_CLIENT=1
 *   (the client release). Such a client then gets the widget instead of the
 *   dashboard "Ask about your sessions" box, never both.
 * - null otherwise (no widget).
 * @param {{ user: { role?: string } | null | undefined, adminFlag: unknown, clientFlag: unknown }} input
 * @returns {"staff" | "client" | null}
 */
export function agentWidgetMode({ user, adminFlag, clientFlag }) {
  if (!user) return null;
  if (agentPageVisible(user, adminFlag)) return "staff";
  if (user.role === "client" && clientFlag === "1") return "client";
  return null;
}
