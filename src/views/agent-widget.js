// src/views/agent-widget.js
// @ts-check
// Client Knowledge Agent: the floating chat widget (launcher + panel).
//
// ADMINS ONLY for now: main.js mounts it only when
// src/auth/knowledge-gate.js agentWidgetMode() says so (role "admin" in a
// VITE_KNOWLEDGE_ADMIN=1 build, as the Agent tab). The same widget has a
// "client" mode for the client release (no sources or resolved line; asks
// without orgId), shown to real clients only when the build sets
// VITE_KNOWLEDGE_CLIENT=1. The server decides what anyone may ask.
//
// Mounted ONCE on document.body, outside the #app area main.js re-renders,
// so it survives every re-render; open/closed state and the thread's scroll
// position persist across route changes. Hidden on the Agent tab itself.
//
// This module is the small part: the launcher (a tiny CSS-animated SVG
// globe) and the empty panel shell. The chat and its canvas globe
// (agent-widget-panel.js -> agent-chat-core.js -> agent-globe.js) are loaded
// through loadPanel() on first open, so none of it is fetched until it is
// used. The panel's animation runs only while the panel is open and shown.
import { h as defaultH } from "../ui/dom.js";
import { icon, launcherGlobe } from "./agent-icons.js";

const FOCUSABLE =
  'button:not([disabled]), select:not([disabled]), textarea:not([disabled]), input:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])';

/**
 * @typedef {"staff" | "client"} WidgetMode
 * @typedef {{ mode: WidgetMode | null, hidden?: boolean, orgName?: string }} WidgetState
 * @typedef {HTMLElement & {
 *   update: (next: { orgName?: string }) => void,
 *   focusInput: () => void,
 *   setVisible?: (on: boolean) => void,
 *   destroy: () => void,
 * }} WidgetPanel
 * @typedef {(mode: WidgetMode, ctx: { close: () => void, state: WidgetState }) => Promise<WidgetPanel>} LoadPanel
 * @typedef {HTMLElement & {
 *   update: (next: WidgetState) => void,
 *   open: () => Promise<void>,
 *   close: (opts?: { focusLauncher?: boolean }) => void,
 *   isOpen: () => boolean,
 * }} AgentWidget
 */

/**
 * @param {{ loadPanel: LoadPanel, h?: typeof defaultH }} deps
 * @returns {AgentWidget}
 */
export function createAgentWidget(deps) {
  const h = deps.h ?? defaultH;
  const launcher = /** @type {HTMLButtonElement} */ (
    h(
      "button",
      {
        class: "agent-launcher",
        type: "button",
        "aria-label": "Open Base Layers agent",
        "aria-expanded": "false",
        "aria-controls": "agent-widget-panel",
      },
      [
        launcherGlobe("agent-icon agent-launcher-open agent-launcher-globe"),
        icon("chevron", "agent-icon agent-launcher-close"),
      ],
    )
  );
  const panel = h("div", {
    id: "agent-widget-panel",
    class: "agent-panel",
    role: "dialog",
    "aria-modal": "false",
    "aria-label": "Base Layers agent",
  });
  panel.hidden = true;
  const root = /** @type {AgentWidget} */ (h("div", { class: "agent-widget" }, [panel, launcher]));
  root.hidden = true;

  /** @type {WidgetState} */
  let state = { mode: null };
  let isOpen = false;
  /** @type {Promise<WidgetPanel> | null} */
  let panelPromise = null;
  /** @type {WidgetPanel | null} */
  let core = null;
  let savedScroll = 0;
  let savedHeight = -1;

  const thread = () => /** @type {HTMLElement | null} */ (panel.querySelector(".agent-thread"));
  const shown = () => !!state.mode && !state.hidden;

  /** @param {boolean} open */
  function setOpen(open) {
    isOpen = open;
    core?.setVisible?.(open && shown());
    panel.hidden = !open;
    root.classList.toggle("is-open", open);
    launcher.setAttribute("aria-expanded", String(open));
    launcher.setAttribute(
      "aria-label",
      open ? "Close Base Layers agent" : "Open Base Layers agent",
    );
  }

  function dropPanel() {
    core?.destroy();
    core = null;
    panelPromise = null;
    panel.replaceChildren();
  }

  /** @param {{ focusLauncher?: boolean }} [opts] */
  function close(opts = {}) {
    if (!isOpen) return;
    setOpen(false);
    if (opts.focusLauncher !== false) launcher.focus({ preventScroll: true });
  }

  async function open() {
    const mode = state.mode;
    if (!mode) return;
    setOpen(true);
    if (!panelPromise) {
      panel.replaceChildren(h("div", { class: "agent-panel-loading", role: "status" }, "Loading…"));
      const p = deps.loadPanel(mode, { close: () => close(), state });
      panelPromise = p;
      try {
        const c = await p;
        // Signed out or switched mode while loading: throw the stale panel away.
        if (panelPromise !== p) {
          c.destroy();
          return;
        }
        core = c;
        panel.replaceChildren(c);
        c.setVisible?.(isOpen && shown());
        c.update(state);
      } catch {
        if (panelPromise === p) panelPromise = null;
        panel.replaceChildren(
          h("p", { class: "agent-panel-error auth-error" }, "The agent couldn't load. Try again."),
        );
        return;
      }
    }
    await panelPromise;
    if (isOpen && panel.contains(document.activeElement) === false) core?.focusInput();
  }

  launcher.addEventListener("click", () => {
    if (isOpen) close();
    else void open();
  });

  // Esc closes; Tab stays inside the panel while it is open.
  panel.addEventListener("keydown", (e) => {
    const k = /** @type {KeyboardEvent} */ (e);
    if (k.key === "Escape") {
      k.preventDefault();
      close();
      return;
    }
    if (k.key !== "Tab") return;
    const items = /** @type {HTMLElement[]} */ ([...panel.querySelectorAll(FOCUSABLE)]).filter(
      (el) => !el.closest("[hidden]"),
    );
    if (!items.length) return;
    const first = items[0];
    const last = items[items.length - 1];
    const active = document.activeElement;
    if (k.shiftKey && (active === first || !panel.contains(active))) {
      k.preventDefault();
      last.focus();
    } else if (!k.shiftKey && (active === last || !panel.contains(active))) {
      k.preventDefault();
      first.focus();
    }
  });

  /** @param {WidgetState} next */
  root.update = (next) => {
    const wasShown = shown();
    if (next.mode !== state.mode) {
      // Signed out or another kind of user: nothing of the old panel survives.
      if (state.mode) {
        setOpen(false);
        dropPanel();
      }
    }
    if (wasShown && isOpen) {
      const t = thread();
      if (t) {
        savedScroll = t.scrollTop;
        savedHeight = t.scrollHeight;
      }
    }
    state = { ...next };
    root.hidden = !shown();
    core?.setVisible?.(isOpen && shown());
    if (core && state.mode) core.update(state);
    if (!wasShown && shown() && isOpen) {
      const t = thread();
      if (t) t.scrollTop = t.scrollHeight === savedHeight ? savedScroll : t.scrollHeight;
    }
  };

  root.open = open;
  root.close = close;
  root.isOpen = () => isOpen;
  return root;
}
