// src/ui/markdown.js
// @ts-check
// A small Markdown-to-DOM renderer for the in-app help guides
// (docs/client-knowledge-agent/guides/*.md, bundled as text via Vite ?raw).
//
// SAFE BY CONSTRUCTION: it never parses HTML. Every piece of text becomes a
// text node through h(), so markup in the source shows as literal text
// (OWASP ASVS V5.3, same rule as src/ui/dom.js). That is why DOMPurify is not
// needed here: there is no HTML string to sanitise. Links are kept only for
// https: and mailto: targets and open in a new tab without an opener.
//
// Supported: # to #### headings, paragraphs, "- " / "* " lists, "1. " lists,
// "> " notes, "---" rules, **bold**, `code` and [text](url). Anything else
// renders as plain text.
import { h as defaultH } from "./dom.js";

/**
 * Inline spans: **bold**, `code`, [text](url). Unclosed markers stay as text.
 * @param {string} text
 * @param {typeof defaultH} h
 * @returns {Array<HTMLElement | string>}
 */
export function inlineNodes(text, h = defaultH) {
  /** @type {Array<HTMLElement | string>} */
  const out = [];
  const re = /\*\*([^*]+)\*\*|`([^`]+)`|\[([^\]]+)\]\(([^)\s]+)\)/g;
  let last = 0;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    if (m.index > last) out.push(text.slice(last, m.index));
    if (m[1] !== undefined) out.push(h("strong", {}, m[1]));
    else if (m[2] !== undefined) out.push(h("code", {}, m[2]));
    else {
      const href = m[4];
      out.push(
        /^(https:|mailto:)/i.test(href)
          ? h("a", { href, target: "_blank", rel: "noopener noreferrer" }, m[3])
          : m[3],
      );
    }
    last = re.lastIndex;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

/**
 * Render Markdown source as DOM nodes (never via innerHTML).
 * @param {string} src
 * @param {typeof defaultH} [h]
 * @returns {HTMLElement[]}
 */
export function renderMarkdown(src, h = defaultH) {
  const lines = src.replace(/\r\n?/g, "\n").split("\n");
  /** @type {HTMLElement[]} */
  const out = [];
  /** @type {string[]} */
  let para = [];
  /** @type {{ el: HTMLElement, ordered: boolean } | null} */
  let list = null;

  const flushPara = () => {
    if (para.length) out.push(h("p", {}, inlineNodes(para.join(" "), h)));
    para = [];
  };
  const endList = () => {
    list = null;
  };

  for (const raw of lines) {
    const line = raw.trimEnd();
    const t = line.trim();
    if (!t) {
      flushPara();
      endList();
      continue;
    }
    const heading = /^(#{1,4})\s+(.*)$/.exec(t);
    if (heading) {
      flushPara();
      endList();
      // Guides sit inside a dialog: their # is the dialog's h3, and so on down.
      const level = Math.min(6, heading[1].length + 2);
      out.push(h(`h${level}`, {}, inlineNodes(heading[2], h)));
      continue;
    }
    if (/^(-{3,}|\*{3,})$/.test(t)) {
      flushPara();
      endList();
      out.push(h("hr", {}));
      continue;
    }
    const bullet = /^[-*]\s+(.*)$/.exec(t);
    const numbered = /^\d+[.)]\s+(.*)$/.exec(t);
    if (bullet || numbered) {
      flushPara();
      const ordered = !!numbered;
      if (!list || list.ordered !== ordered) {
        list = { el: h(ordered ? "ol" : "ul", {}), ordered };
        out.push(list.el);
      }
      const item = /** @type {RegExpExecArray} */ (bullet ?? numbered)[1];
      list.el.appendChild(h("li", {}, inlineNodes(item, h)));
      continue;
    }
    if (t.startsWith(">")) {
      flushPara();
      endList();
      out.push(h("blockquote", {}, inlineNodes(t.replace(/^>\s?/, ""), h)));
      continue;
    }
    // A line indented under a list item continues it.
    if (list && /^\s+/.test(line)) {
      const li = list.el.lastElementChild;
      if (li) {
        li.append(" ", ...inlineNodes(t, h));
        continue;
      }
    }
    endList();
    para.push(t);
  }
  flushPara();
  return out;
}
