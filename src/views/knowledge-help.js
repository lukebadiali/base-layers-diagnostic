// src/views/knowledge-help.js
// @ts-check
// Client Knowledge Agent: the "?" help button and its dialog.
//
// The guides live in docs/client-knowledge-agent/guides/*.md and are bundled
// as text (Vite ?raw) by the view that shows them, so each lazy chunk carries
// only the guides it needs: the Admin section and the Agent tab carry the
// admin guide and the uploader cheat sheet; the client widget carries only
// the client prompting guide. Rendered by src/ui/markdown.js, which builds
// DOM nodes from text and never uses innerHTML.
import { h as defaultH } from "../ui/dom.js";
import { modal as defaultModal } from "../ui/modal.js";
import { renderMarkdown } from "../ui/markdown.js";

/**
 * @typedef {{ title: string, markdown: string }} HelpDoc
 * @typedef {{
 *   label: string,
 *   docs: HelpDoc[],
 *   h?: typeof defaultH,
 *   modal?: (content: Array<HTMLElement | string | null | false>) => { close: () => void },
 * }} HelpButtonOptions
 */

/**
 * The dialog body: a tab per guide (when there is more than one), the guide
 * itself, and a Close button.
 * @param {HelpDoc[]} docs
 * @param {() => void} close
 * @param {typeof defaultH} [h]
 * @returns {HTMLElement[]}
 */
export function helpDialogContent(docs, close, h = defaultH) {
  const body = h("div", { class: "help-doc" });
  /** @type {HTMLButtonElement[]} */
  const tabs = [];
  /** @param {number} i */
  const show = (i) => {
    body.replaceChildren(...renderMarkdown(docs[i].markdown, h));
    body.scrollTop = 0;
    tabs.forEach((t, j) => {
      t.setAttribute("aria-selected", String(i === j));
      t.className = i === j ? "btn sm help-tab" : "btn ghost sm help-tab";
    });
  };
  docs.forEach((d, i) => {
    tabs.push(
      /** @type {HTMLButtonElement} */ (
        h("button", { type: "button", role: "tab", onclick: () => show(i) }, d.title)
      ),
    );
  });
  show(0);
  const closeBtn = h("button", { class: "btn secondary", type: "button", onclick: close }, "Close");
  return [
    docs.length > 1 ? h("div", { class: "help-tabs", role: "tablist" }, tabs) : null,
    body,
    h("div", { class: "row" }, [closeBtn]),
  ].filter((x) => x !== null);
}

/**
 * A small "?" button that opens the given guides in a dialog.
 * @param {HelpButtonOptions} opts
 * @returns {HTMLButtonElement}
 */
export function helpButton(opts) {
  const h = opts.h ?? defaultH;
  const open = opts.modal ?? defaultModal;
  const btn = /** @type {HTMLButtonElement} */ (
    h(
      "button",
      {
        type: "button",
        class: "btn ghost sm help-btn",
        "aria-label": opts.label,
        title: opts.label,
      },
      "?",
    )
  );
  btn.addEventListener("click", () => {
    /** @type {{ close: () => void } | null} */
    let m = null;
    const content = helpDialogContent(opts.docs, () => m?.close(), h);
    m = open([h("h3", {}, opts.label), ...content]);
    // The shared modal is narrow by default; guides read better wide.
    const box = content[content.length - 1]?.closest(".modal");
    box?.classList.add("modal-wide", "help-modal");
  });
  return btn;
}
