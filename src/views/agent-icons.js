// src/views/agent-icons.js
// @ts-check
// Client Knowledge Agent: the small inline-SVG icons used by the Agent page
// and the floating widget. Built with createElementNS (no innerHTML, no style
// attributes, so the CSP's style-src 'self' is respected). Decorative: every
// icon is aria-hidden; the button around it carries the label.

const NS = "http://www.w3.org/2000/svg";

/** 24x24 stroke paths (Lucide-style, drawn for this app). */
const PATHS = {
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

/** Bottom first, so the top layer is drawn last (on top). */
const LAYERS = [
  ["bottom", "M20 36 L36 28 L20 20 L4 28 Z", "#a9cfe2", ""],
  ["mid", "M20 28 L36 20 L20 12 L4 20 Z", "#579ec0", ".85"],
  ["top", "M20 20 L36 12 L20 4 L4 12 Z", "#2f4f5e", ""],
];

/**
 * The Base Layers mark: three stacked isometric layers (top --brand-ink,
 * middle --brand, bottom light tint). Each layer is its own <g> with a class,
 * so CSS can lift, breathe or recolour it (no script, no style attributes).
 * The fills are SVG attributes; styles.css may override them (e.g. the
 * launcher's white-and-tint version). overflow is visible in CSS so a lifted
 * layer is never clipped.
 * @param {string} [cls]
 * @returns {SVGSVGElement}
 */
export function layersMark(cls = "agent-layers") {
  const svg = /** @type {SVGSVGElement} */ (document.createElementNS(NS, "svg"));
  for (const [k, v] of [
    ["viewBox", "0 0 40 40"],
    ["width", "40"],
    ["height", "40"],
    ["aria-hidden", "true"],
    ["focusable", "false"],
    ["class", cls],
  ]) {
    svg.setAttribute(k, v);
  }
  for (const [name, d, fill, opacity] of LAYERS) {
    const g = document.createElementNS(NS, "g");
    g.setAttribute("class", `agent-layer agent-layer-${name}`);
    const p = document.createElementNS(NS, "path");
    p.setAttribute("d", d);
    p.setAttribute("fill", fill);
    if (opacity) p.setAttribute("fill-opacity", opacity);
    g.appendChild(p);
    svg.appendChild(g);
  }
  return svg;
}

/**
 * The agent mark: the Layers mark in a span, sized by CSS.
 * @param {string} [extra] extra class, e.g. "agent-mark-hero"
 * @returns {HTMLSpanElement}
 */
export function agentMark(extra = "") {
  const span = document.createElement("span");
  span.className = extra ? `agent-mark ${extra}` : "agent-mark";
  span.setAttribute("aria-hidden", "true");
  span.appendChild(layersMark());
  return span;
}
