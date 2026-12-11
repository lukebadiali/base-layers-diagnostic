// src/views/agent-icons.js
// @ts-check
// Client Knowledge Agent: the small inline-SVG icons used by the Agent page
// and the floating widget. Built with createElementNS (no innerHTML, no style
// attributes, so the CSP's style-src 'self' is respected). Decorative: every
// icon is aria-hidden; the button around it carries the label.

const NS = "http://www.w3.org/2000/svg";

/** 24x24 stroke paths (Lucide-style, drawn for this app). */
const PATHS = {
  spark: [
    "M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z",
    "M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z",
  ],
  send: ["M12 19V5", "M5 12l7-7 7 7"],
  copy: ["M9 9h11v11H9z", "M5 15H4V4h11v1"],
  check: ["M5 12.5l4.5 4.5L19 7"],
  clear: ["M3 12a9 9 0 1 0 3-6.7", "M3 4v5h5"],
  expand: ["M14 4h6v6", "M20 4l-8 8", "M18 14v6H4V6h6"],
  close: ["M6 6l12 12", "M18 6L6 18"],
  chevron: ["M6 9l6 6 6-6"],
  list: ["M9 6h11", "M9 12h11", "M9 18h11", "M4 6l1 1 2-2", "M4 12l1 1 2-2", "M4 18l1 1 2-2"],
  clock: ["M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z", "M12 7v5l3 2"],
  layers: ["M12 3l9 5-9 5-9-5z", "M3 13l9 5 9-5"],
  target: [
    "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z",
    "M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8z",
    "M12 12h.01",
  ],
  book: ["M4 5a2 2 0 0 1 2-2h14v16H6a2 2 0 0 0-2 2z", "M4 19V5"],
};

/** @typedef {keyof typeof PATHS} IconName */

/**
 * @param {IconName} name
 * @param {string} [cls]
 * @returns {SVGSVGElement}
 */
export function icon(name, cls = "agent-icon") {
  const svg = /** @type {SVGSVGElement} */ (document.createElementNS(NS, "svg"));
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", "24");
  svg.setAttribute("height", "24");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "2");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  svg.setAttribute("class", cls);
  for (const d of PATHS[name]) {
    const p = document.createElementNS(NS, "path");
    p.setAttribute("d", d);
    svg.appendChild(p);
  }
  return svg;
}

/**
 * The agent mark: a --brand circle with the spark.
 * @param {string} [extra] extra class, e.g. "agent-mark-lg"
 * @returns {HTMLSpanElement}
 */
export function agentMark(extra = "") {
  const span = document.createElement("span");
  span.className = extra ? `agent-mark ${extra}` : "agent-mark";
  span.setAttribute("aria-hidden", "true");
  span.appendChild(icon("spark"));
  return span;
}

/**
 * The launcher's tiny globe: an outline, an equator and two meridians that
 * turn (CSS, still under prefers-reduced-motion), with an --accent spark on
 * an orbit. Pure SVG + classes: no script, no style attributes.
 * @param {string} [cls]
 * @returns {SVGSVGElement}
 */
export function launcherGlobe(cls = "agent-icon agent-launcher-globe") {
  const svg = /** @type {SVGSVGElement} */ (document.createElementNS(NS, "svg"));
  for (const [k, v] of [
    ["viewBox", "0 0 24 24"],
    ["width", "24"],
    ["height", "24"],
    ["fill", "none"],
    ["stroke", "currentColor"],
    ["stroke-width", "1.6"],
    ["aria-hidden", "true"],
    ["focusable", "false"],
    ["class", cls],
  ]) {
    svg.setAttribute(k, v);
  }
  /**
   * @param {string} tag
   * @param {Record<string, string>} attrs
   */
  const add = (tag, attrs) => {
    const el = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
    svg.appendChild(el);
    return el;
  };
  add("circle", { cx: "12", cy: "12", r: "8.5" });
  add("path", { d: "M3.5 12h17" });
  add("ellipse", { class: "agent-lg-meridian", cx: "12", cy: "12", rx: "4", ry: "8.5" });
  add("ellipse", {
    class: "agent-lg-meridian agent-lg-meridian-2",
    cx: "12",
    cy: "12",
    rx: "4",
    ry: "8.5",
  });
  add("circle", { class: "agent-lg-spark", cx: "12", cy: "2.2", r: "1.7", stroke: "none" });
  return svg;
}
