// src/views/agent-widget-panel.js
// @ts-check
// Client Knowledge Agent: the chat inside the floating widget, loaded on the
// widget's first open (agent-widget.js loadPanel). The shared chat core in
// compact mode, with the widget's own header buttons: "Open full page"
// (staff: goes to the Agent tab on the same thread) and Close.
//
// Staff mode loads the staff extras (internal workspace, admin guides) from
// knowledge-admin.js; client mode loads only the client prompting guide, so
// a client never downloads staff code or guides.
import { h as defaultH } from "../ui/dom.js";
import { createChatCore } from "./agent-chat-core.js";
import { icon } from "./agent-icons.js";
import { sharedAgentStore } from "./agent-store.js";

/**
 * @typedef {import("./agent-widget.js").WidgetMode} WidgetMode
 * @typedef {import("./agent-widget.js").WidgetPanel} WidgetPanel
 * @typedef {import("./agent-store.js").AgentStore} AgentStore
 * @typedef {{
 *   mode: WidgetMode,
 *   ask: (input: import("./agent-store.js").AgentAskInput) => Promise<import("../cloud/knowledge.js").AskResult>,
 *   onClose: () => void,
 *   onOpenFullPage?: () => void,
 *   orgs?: Array<{ id: string, name: string }>,
 *   activeOrgId?: string | null,
 *   orgName?: string,
 *   store?: AgentStore,
 *   clipboard?: { writeText: (text: string) => Promise<void> } | null,
 *   h?: typeof defaultH,
 * }} WidgetPanelDeps
 */

/**
 * @param {WidgetPanelDeps} deps
 * @returns {Promise<WidgetPanel>}
 */
export async function createWidgetPanel(deps) {
  const h = deps.h ?? defaultH;
  const store = deps.store ?? sharedAgentStore;
  const staff = deps.mode === "staff";
  /** @type {{ INTERNAL_ORG?: { id: string, name: string }, docs: import("./knowledge-help.js").HelpDoc[] }} */
  const extras = staff
    ? await import("./knowledge-admin.js").then((m) => ({
        INTERNAL_ORG: m.INTERNAL_ORG,
        docs: m.STAFF_HELP_DOCS,
      }))
    : await import("./knowledge-widget.js").then((m) => ({ docs: m.CLIENT_HELP_DOCS }));

  /** @type {HTMLElement[]} */
  const actions = [];
  /** @type {import("./agent-chat-core.js").ChatCore | null} */
  let core = null;
  if (staff && deps.onOpenFullPage) {
    const full = h("button", { class: "agent-tool agent-open-full", type: "button" }, [
      icon("expand"),
      h("span", {}, "Open full page"),
    ]);
    full.setAttribute("aria-label", "Open full page");
    full.addEventListener("click", () => {
      if (core) store.setPreferredKey(core.currentKey());
      deps.onOpenFullPage?.();
    });
    actions.push(full);
  }
  const closeBtn = h("button", { class: "agent-tool agent-close", type: "button" }, [
    icon("close"),
  ]);
  closeBtn.setAttribute("aria-label", "Close agent");
  closeBtn.addEventListener("click", () => deps.onClose());
  actions.push(closeBtn);

  core = createChatCore({
    mode: deps.mode,
    compact: true,
    store,
    ask: deps.ask,
    idPrefix: "agentw",
    orgs: deps.orgs,
    activeOrgId: deps.activeOrgId,
    orgName: deps.orgName,
    internalOrg: extras.INTERNAL_ORG,
    helpDocs: extras.docs,
    helpLabel: staff ? "Help: client knowledge agent" : "How to ask the assistant",
    headerActions: actions,
    stickyPick: true,
    clipboard: deps.clipboard,
    h,
  });
  const destroyCore = core.destroy;
  // Dropping the panel means sign-out or a different kind of user: forget the conversations.
  core.destroy = () => {
    destroyCore();
    store.reset();
  };
  return core;
}
