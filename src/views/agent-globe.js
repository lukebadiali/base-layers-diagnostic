// src/views/agent-globe.js
// @ts-check
// Client Knowledge Agent: the animated dot-matrix globe and the network-line
// backdrop drawn on <canvas> for the Agent page and the floating widget
// (look and motion after Hugh's AIBA reference, in BeDeveloped colours:
// --brand dots and lines, --accent sparks, --brand-ink beam).
//
// Loaded only with the chat (agent-chat-core.js), never with the launcher.
// Canvas drawing only: nothing here sets a style attribute (CSP style-src
// 'self'). No Math.random (lint-fenced): a small seeded generator gives the
// layout and the sparks, which also keeps tests deterministic.
//
// Cost control: one requestAnimationFrame loop per chat, running only while
// the chat is on screen (IntersectionObserver), the tab is visible
// (document.hidden), the surface says it is shown (the widget when open) and
// motion is allowed. Under prefers-reduced-motion nothing loops: the globe
// and backdrop are drawn once, still, and redrawn only when resized or when
// the searching state changes.

/** rgb triples matching the CSS tokens (styles.css :root). */
export const COLORS = {
  brand: "87,158,192", // --brand #579ec0
  ink: "47,79,94", // --brand-ink #2f4f5e
  accent: "237,125,49", // --accent #ed7d31
};

/**
 * Seeded pseudo-random numbers in [0, 1) (mulberry32). Not for security.
 * @param {number} seed
 * @returns {() => number}
 */
export function seeded(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * @typedef {{ pts: number[][], edges: Array<[number, number]>, dots: number[][],
 *   sparks: Array<{ e: [number, number], k: number }>, ang: number, rand: () => number }} Globe
 * @typedef {{ x: number, y: number, vx: number, vy: number }} SkyPoint
 * @typedef {{ pts: SkyPoint[], sparks: Array<{ a: SkyPoint, b: SkyPoint, k: number }>,
 *   w: number, h: number, rand: () => number }} Sky
 * @typedef {{ x: CanvasRenderingContext2D, w: number, h: number }} Fitted
 */

/**
 * Points spread evenly over a sphere (Fibonacci lattice).
 * @param {number} m
 * @returns {number[][]}
 */
function lattice(m) {
  const out = [];
  const g = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < m; i++) {
    const y = 1 - (i / (m - 1)) * 2;
    const r = Math.sqrt(1 - y * y);
    const t = g * i;
    out.push([Math.cos(t) * r, y, Math.sin(t) * r, Math.atan2(Math.sin(t) * r, Math.cos(t) * r)]);
  }
  return out;
}

/**
 * The globe's geometry: n network nodes joined to their near neighbours, and
 * 3n dots for the dot matrix.
 * @param {number} [n]
 * @param {number} [seed]
 * @returns {Globe}
 */
export function makeGlobe(n = 150, seed = 7) {
  const pts = lattice(n);
  /** @type {Array<[number, number]>} */
  const edges = [];
  const lim = 3.6 / Math.sqrt(n);
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const d = Math.hypot(pts[i][0] - pts[j][0], pts[i][1] - pts[j][1], pts[i][2] - pts[j][2]);
      if (d < lim) edges.push([i, j]);
    }
  }
  return { pts, edges, dots: lattice(n * 3), sparks: [], ang: 0.6, rand: seeded(seed) };
}

/**
 * Draw one frame of the globe.
 * @param {Fitted} f
 * @param {Globe} G
 * @param {number} t milliseconds
 * @param {{ thinking: boolean, reduced: boolean }} o
 */
export function drawGlobe(f, G, t, o) {
  const { x, w, h } = f;
  x.clearRect(0, 0, w, h);
  if (w < 4 || h < 4) return;
  const big = w >= 100;
  const think = o.thinking ? 1 : 0;
  const cx = w / 2;
  const cy = h / 2;
  const R = Math.min(w, h) * (big ? 0.42 : 0.36);
  if (!o.reduced) G.ang += 0.0035 + think * 0.02;
  const ay = G.ang;
  const ax = -0.35 + (o.reduced ? 0 : Math.sin(t * 0.0003) * 0.08);
  const c1 = Math.cos(ay);
  const s1 = Math.sin(ay);
  const c2 = Math.cos(ax);
  const s2 = Math.sin(ax);
  /** @param {number} px @param {number} py @param {number} pz */
  const proj = (px, py, pz) => {
    const X = px * c1 + pz * s1;
    const Z = -px * s1 + pz * c1;
    const Y2 = py * c2 - Z * s2;
    const Z2 = py * s2 + Z * c2;
    const s = 1.6 / (2.4 - Z2);
    return { sx: cx + X * R * s, sy: cy + Y2 * R * s, d: (Z2 + 1) / 2 };
  };

  // Network lines on the near side, faint.
  const P = G.pts.map((p) => proj(p[0], p[1], p[2]));
  x.lineWidth = big ? 0.7 : 0.5;
  for (const [i, j] of G.edges) {
    const a = P[i];
    const b = P[j];
    const d = (a.d + b.d) / 2;
    if (d < 0.35) continue;
    x.strokeStyle = `rgba(${COLORS.brand},${(d - 0.3) * (big ? 0.45 : 0.35)})`;
    x.beginPath();
    x.moveTo(a.sx, a.sy);
    x.lineTo(b.sx, b.sy);
    x.stroke();
  }

  // Dot matrix, with a beam sweeping round it (two beams, faster, while searching).
  const beams = think ? 2 : 1;
  const sweep = o.reduced ? 1 : t * (0.0006 + think * 0.0035);
  const width = big ? 0.3 : 0.35;
  const step = big ? 1 : 2;
  for (let i = 0; i < G.dots.length; i += step) {
    const [a, b, c, lon] = G.dots[i];
    const p = proj(a, b, c);
    if (p.d < 0.15) continue;
    let lit = false;
    for (let k = 0; k < beams; k++) {
      const dd = Math.abs(
        ((((lon - sweep - k * Math.PI) % (2 * Math.PI)) + 3 * Math.PI) % (2 * Math.PI)) - Math.PI,
      );
      if (dd < width) lit = true;
    }
    const r = (big ? 0.55 : 0.45) + p.d * p.d * (big ? 1.9 : 0.9);
    x.fillStyle = lit
      ? `rgba(${COLORS.ink},${0.45 + p.d * 0.55})`
      : `rgba(${COLORS.brand},${0.1 + p.d * p.d * 0.85})`;
    x.beginPath();
    x.arc(p.sx, p.sy, lit ? r * 1.35 : r, 0, Math.PI * 2);
    x.fill();
  }

  // Orange sparks travelling along the links.
  if (!o.reduced && G.edges.length && G.rand() < (big ? 0.06 : 0.04) + think * 0.3) {
    G.sparks.push({ e: G.edges[Math.floor(G.rand() * G.edges.length)], k: 0 });
  }
  for (let s = G.sparks.length - 1; s >= 0; s--) {
    const sp = G.sparks[s];
    sp.k += 0.025 + think * 0.04;
    if (sp.k >= 1 || o.reduced) {
      G.sparks.splice(s, 1);
      continue;
    }
    const a = P[sp.e[0]];
    const b = P[sp.e[1]];
    const d = (a.d + b.d) / 2;
    if (d < 0.3) continue;
    x.fillStyle = `rgba(${COLORS.accent},${0.35 + d * 0.65})`;
    x.beginPath();
    x.arc(
      a.sx + (b.sx - a.sx) * sp.k,
      a.sy + (b.sy - a.sy) * sp.k,
      big ? 2.2 : 1.4,
      0,
      Math.PI * 2,
    );
    x.fill();
  }

  // Searching: a scanning arc round the docked globe.
  if (think) {
    const a0 = o.reduced ? -Math.PI / 2 : t * 0.006;
    x.strokeStyle = `rgb(${COLORS.accent})`;
    x.lineWidth = big ? 2.4 : 1.8;
    x.lineCap = "round";
    x.beginPath();
    x.arc(cx, cy, R * (big ? 1.12 : 1.3), a0, a0 + 1.6);
    x.stroke();
    x.lineCap = "butt";
  }
}

/**
 * A field of drifting nodes for the backdrop, sized to the area.
 * @param {number} w
 * @param {number} h
 * @param {number} [seed]
 * @returns {Sky}
 */
export function makeSky(w, h, seed = 11) {
  const rand = seeded(seed);
  const count = Math.max(10, Math.min(64, Math.round((w * h) / 11000)));
  const pts = Array.from({ length: count }, () => ({
    x: rand() * w,
    y: rand() * h,
    vx: (rand() - 0.5) * 0.12,
    vy: (rand() - 0.5) * 0.12,
  }));
  return { pts, sparks: [], w, h, rand };
}

/**
 * Draw one frame of the network-line backdrop.
 * @param {Fitted} f
 * @param {Sky} S
 * @param {{ thinking: boolean, reduced: boolean }} o
 */
export function drawSky(f, S, o) {
  const { x, w, h } = f;
  x.clearRect(0, 0, w, h);
  const think = o.thinking ? 1 : 0;
  const max = 120;
  /** @type {Array<[SkyPoint, SkyPoint]>} */
  const near = [];
  for (const p of S.pts) {
    if (!o.reduced) {
      p.x += p.vx * (1 + think * 2);
      p.y += p.vy * (1 + think * 2);
    }
    if (p.x < -20) p.x = w + 20;
    if (p.x > w + 20) p.x = -20;
    if (p.y < -20) p.y = h + 20;
    if (p.y > h + 20) p.y = -20;
  }
  x.lineWidth = 0.8;
  for (let i = 0; i < S.pts.length; i++) {
    for (let j = i + 1; j < S.pts.length; j++) {
      const a = S.pts[i];
      const b = S.pts[j];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      if (d >= max) continue;
      x.strokeStyle = `rgba(${COLORS.brand},${(1 - d / max) * 0.32})`;
      x.beginPath();
      x.moveTo(a.x, a.y);
      x.lineTo(b.x, b.y);
      x.stroke();
      near.push([a, b]);
    }
  }
  x.fillStyle = `rgba(${COLORS.brand},0.45)`;
  for (const p of S.pts) {
    x.beginPath();
    x.arc(p.x, p.y, 1.6, 0, Math.PI * 2);
    x.fill();
  }
  if (!o.reduced && near.length && S.rand() < 0.015 + think * 0.08) {
    const [a, b] = near[Math.floor(S.rand() * near.length)];
    S.sparks.push({ a, b, k: 0 });
  }
  for (let i = S.sparks.length - 1; i >= 0; i--) {
    const s = S.sparks[i];
    s.k += 0.012 + think * 0.025;
    if (s.k >= 1 || o.reduced) {
      S.sparks.splice(i, 1);
      continue;
    }
    x.fillStyle = `rgba(${COLORS.accent},0.9)`;
    x.beginPath();
    x.arc(s.a.x + (s.b.x - s.a.x) * s.k, s.a.y + (s.b.y - s.a.y) * s.k, 2.2, 0, Math.PI * 2);
    x.fill();
  }
}

/**
 * @param {HTMLCanvasElement} c
 * @returns {CanvasRenderingContext2D | null}
 */
function context2d(c) {
  try {
    return c.getContext("2d");
  } catch {
    return null;
  }
}

/**
 * Size a canvas to its box at the device pixel ratio (capped at 2).
 * @param {HTMLCanvasElement} c
 * @returns {Fitted | null} null when there is no 2D context (tests) or no size yet
 */
export function fitCanvas(c) {
  const r = c.getBoundingClientRect();
  const dpr = Math.min((typeof window !== "undefined" && window.devicePixelRatio) || 1, 2);
  const w = r.width;
  const h = r.height;
  const W = Math.max(1, Math.round(w * dpr));
  const H = Math.max(1, Math.round(h * dpr));
  if (c.width !== W) c.width = W;
  if (c.height !== H) c.height = H;
  const x = context2d(c);
  if (!x) return null;
  x.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { x, w, h };
}

/**
 * @typedef {{
 *   setThinking: (on: boolean) => void,
 *   setShown: (on: boolean) => void,
 *   refresh: () => void,
 *   resize: () => void,
 *   isRunning: () => boolean,
 *   destroy: () => void,
 * }} GlobeAnimator
 */

/**
 * One animation loop for a chat's globe and backdrop.
 * @param {{
 *   root: HTMLElement,
 *   globe: HTMLCanvasElement,
 *   sky?: HTMLCanvasElement | null,
 *   reduced: boolean,
 *   nodes?: number,
 *   raf?: (cb: (t: number) => void) => number,
 *   cancelRaf?: (id: number) => void,
 * }} opts
 * @returns {GlobeAnimator}
 */
export function createGlobeAnimator(opts) {
  const { root, globe: globeCanvas, reduced } = opts;
  const skyCanvas = opts.sky ?? null;
  const raf =
    opts.raf ??
    (typeof requestAnimationFrame === "function"
      ? (/** @type {(t: number) => void} */ cb) => requestAnimationFrame(cb)
      : null);
  const cancelRaf =
    opts.cancelRaf ??
    (typeof cancelAnimationFrame === "function"
      ? (/** @type {number} */ id) => cancelAnimationFrame(id)
      : () => {});
  const G = makeGlobe(opts.nodes ?? 150);
  /** @type {Sky | null} */
  let S = null;
  /** @type {Fitted | null} */
  let gf = null;
  /** @type {Fitted | null} */
  let sf = null;
  let thinking = false;
  let shown = true;
  let inView = true;
  let destroyed = false;
  let id = 0;
  let lastT = 0;
  let frameNo = 0;

  const docHidden = () => typeof document !== "undefined" && document.hidden === true;
  const wanted = () =>
    !destroyed && !reduced && !!raf && shown && inView && !docHidden() && root.isConnected;

  function drawAll(/** @type {number} */ t) {
    if (gf) drawGlobe(gf, G, t, { thinking, reduced });
    // The backdrop moves slowly: every other frame is enough.
    if (sf && S && (reduced || (frameNo++ & 1) === 0)) drawSky(sf, S, { thinking, reduced });
  }

  /** @param {number} t */
  function frame(t) {
    id = 0;
    if (!wanted()) return;
    lastT = t;
    drawAll(t);
    if (wanted() && raf) id = raf(frame);
  }

  function sync() {
    if (wanted()) {
      if (!id && raf) id = raf(frame);
    } else if (id) {
      cancelRaf(id);
      id = 0;
    }
  }

  function resize() {
    if (destroyed) return;
    gf = fitCanvas(globeCanvas);
    if (skyCanvas) {
      sf = fitCanvas(skyCanvas);
      if (sf && (!S || Math.abs(S.w - sf.w) > 40 || Math.abs(S.h - sf.h) > 40)) {
        S = makeSky(sf.w, sf.h);
      }
    }
    if (!id) drawAll(lastT);
  }

  /** @type {IntersectionObserver | null} */
  let io = null;
  const IO = globalThis.IntersectionObserver;
  if (typeof IO === "function") {
    io = new IO((entries) => {
      const e = entries[entries.length - 1];
      if (e) inView = e.isIntersecting;
      sync();
    });
    io.observe(root);
  }
  /** @type {ResizeObserver | null} */
  let ro = null;
  const RO = globalThis.ResizeObserver;
  if (typeof RO === "function") {
    ro = new RO(() => resize());
    ro.observe(globeCanvas);
    if (skyCanvas) ro.observe(skyCanvas);
  }
  const onVisibility = () => sync();
  document.addEventListener("visibilitychange", onVisibility);
  sync();

  return {
    setThinking(on) {
      if (thinking === on) return;
      thinking = on;
      if (!id) drawAll(lastT);
      sync();
    },
    setShown(on) {
      shown = on;
      sync();
    },
    refresh() {
      if (!id) drawAll(lastT);
      sync();
    },
    resize,
    isRunning: () => id !== 0,
    destroy() {
      destroyed = true;
      if (id) cancelRaf(id);
      id = 0;
      io?.disconnect();
      ro?.disconnect();
      document.removeEventListener("visibilitychange", onVisibility);
    },
  };
}
