// tests/views/agent-globe.test.js
// @ts-check
// The agent's canvas globe and backdrop: geometry, drawing against a mock 2D
// context, devicePixelRatio sizing, and the animation loop pausing when the
// chat is off screen (IntersectionObserver), the tab is hidden, the surface is
// closed or motion is reduced.
import { describe, it, expect, vi, afterEach } from "vitest";
import {
  createGlobeAnimator,
  drawGlobe,
  drawSky,
  fitCanvas,
  makeGlobe,
  makeSky,
  seeded,
} from "../../src/views/agent-globe.js";

/** A 2D context that records calls. */
function mockCtx() {
  const calls = { arc: 0, stroke: 0, fill: 0, setTransform: /** @type {number[][]} */ ([]) };
  const ctx = {
    clearRect: () => {},
    beginPath: () => {},
    moveTo: () => {},
    lineTo: () => {},
    arc: () => {
      calls.arc += 1;
    },
    stroke: () => {
      calls.stroke += 1;
    },
    fill: () => {
      calls.fill += 1;
    },
    setTransform: (/** @type {number[]} */ ...a) => {
      calls.setTransform.push(a);
    },
    strokeStyle: "",
    fillStyle: "",
    lineWidth: 1,
    lineCap: "butt",
  };
  return { ctx, calls };
}

/** IntersectionObserver double that lets a test say when the target leaves the screen. */
function stubIO() {
  /** @type {Array<{ cb: (e: Array<{ isIntersecting: boolean }>) => void }>} */
  const made = [];
  class IO {
    /** @param {(e: Array<{ isIntersecting: boolean }>) => void} cb */
    constructor(cb) {
      this.cb = cb;
      made.push(this);
    }
    observe() {}
    unobserve() {}
    disconnect() {}
    takeRecords() {
      return [];
    }
  }
  vi.stubGlobal("IntersectionObserver", IO);
  return made;
}

/** @param {Record<string, any>} [over] */
function setup(over = {}) {
  const root = document.createElement("section");
  const globe = document.createElement("canvas");
  const sky = document.createElement("canvas");
  root.append(sky, globe);
  document.body.replaceChildren(root);
  let next = 0;
  const raf = vi.fn(() => ++next);
  const cancelRaf = vi.fn();
  const anim = createGlobeAnimator({ root, globe, sky, reduced: false, raf, cancelRaf, ...over });
  return { root, globe, sky, anim, raf, cancelRaf };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("agent globe: geometry and drawing", () => {
  it("seeded numbers are repeatable and in [0, 1)", () => {
    const a = seeded(3);
    const b = seeded(3);
    const xs = Array.from({ length: 50 }, () => a());
    expect(xs).toEqual(Array.from({ length: 50 }, () => b()));
    xs.forEach((x) => expect(x >= 0 && x < 1).toBe(true));
  });

  it("makeGlobe: nodes on the unit sphere joined to near neighbours, 3x dots", () => {
    const G = makeGlobe(60);
    expect(G.pts).toHaveLength(60);
    expect(G.dots).toHaveLength(180);
    expect(G.edges.length).toBeGreaterThan(60);
    G.pts.forEach((p) => expect(Math.hypot(p[0], p[1], p[2])).toBeCloseTo(1, 5));
  });

  it("drawGlobe draws dots and lines; turns only when motion is allowed", () => {
    const { ctx, calls } = mockCtx();
    const G = makeGlobe(60);
    const ang = G.ang;
    drawGlobe({ x: /** @type {*} */ (ctx), w: 200, h: 200 }, G, 0, {
      thinking: false,
      reduced: true,
    });
    expect(G.ang).toBe(ang);
    expect(G.sparks).toHaveLength(0);
    expect(calls.arc).toBeGreaterThan(50);
    expect(calls.stroke).toBeGreaterThan(10);
    drawGlobe({ x: /** @type {*} */ (ctx), w: 200, h: 200 }, G, 16, {
      thinking: true,
      reduced: false,
    });
    expect(G.ang).toBeGreaterThan(ang);
  });

  it("drawSky drifts only when motion is allowed", () => {
    const { ctx } = mockCtx();
    const S = makeSky(400, 300);
    expect(S.pts.length).toBeGreaterThanOrEqual(10);
    const before = S.pts.map((p) => [p.x, p.y]);
    drawSky({ x: /** @type {*} */ (ctx), w: 400, h: 300 }, S, { thinking: false, reduced: true });
    expect(S.pts.map((p) => [p.x, p.y])).toEqual(before);
    drawSky({ x: /** @type {*} */ (ctx), w: 400, h: 300 }, S, { thinking: false, reduced: false });
    expect(S.pts.map((p) => [p.x, p.y])).not.toEqual(before);
  });

  it("fitCanvas sizes the bitmap to the box at devicePixelRatio, capped at 2", () => {
    const c = document.createElement("canvas");
    const { ctx, calls } = mockCtx();
    vi.spyOn(c, "getBoundingClientRect").mockReturnValue(
      /** @type {DOMRect} */ ({ width: 100, height: 50, left: 0, top: 0 }),
    );
    vi.spyOn(c, "getContext").mockReturnValue(/** @type {*} */ (ctx));
    vi.stubGlobal("devicePixelRatio", 3);
    const f = fitCanvas(c);
    expect(c.width).toBe(200);
    expect(c.height).toBe(100);
    expect(f?.w).toBe(100);
    expect(calls.setTransform[0]).toEqual([2, 0, 0, 2, 0, 0]);
    vi.stubGlobal("devicePixelRatio", 1.5);
    fitCanvas(c);
    expect(c.width).toBe(150);
  });

  it("fitCanvas copes with no 2D context", () => {
    const c = document.createElement("canvas");
    vi.spyOn(c, "getContext").mockReturnValue(null);
    expect(fitCanvas(c)).toBeNull();
  });
});

describe("agent globe: the loop pauses when it cannot be seen", () => {
  it("runs while on screen; stops when the chat scrolls out of view or is detached", () => {
    const made = stubIO();
    const { anim, root, cancelRaf } = setup();
    expect(anim.isRunning()).toBe(true);
    made[0].cb([{ isIntersecting: false }]);
    expect(anim.isRunning()).toBe(false);
    expect(cancelRaf).toHaveBeenCalled();
    made[0].cb([{ isIntersecting: true }]);
    expect(anim.isRunning()).toBe(true);
    root.remove();
    anim.refresh();
    expect(anim.isRunning()).toBe(false);
  });

  it("stops while the tab is hidden and starts again when it is back", () => {
    stubIO();
    const { anim } = setup();
    let hidden = true;
    const d = vi.spyOn(document, "hidden", "get").mockImplementation(() => hidden);
    document.dispatchEvent(new Event("visibilitychange"));
    expect(anim.isRunning()).toBe(false);
    hidden = false;
    document.dispatchEvent(new Event("visibilitychange"));
    expect(anim.isRunning()).toBe(true);
    d.mockRestore();
  });

  it("stops when the surface says it is closed (the widget)", () => {
    stubIO();
    const { anim } = setup();
    anim.setShown(false);
    expect(anim.isRunning()).toBe(false);
    anim.setShown(true);
    expect(anim.isRunning()).toBe(true);
  });

  it("a frame off screen does not schedule another", () => {
    stubIO();
    const { anim, raf, root } = setup();
    const frame = /** @type {*} */ (raf.mock.calls[0])[0];
    root.remove();
    frame(16);
    expect(raf).toHaveBeenCalledTimes(1);
    expect(anim.isRunning()).toBe(false);
  });

  it("frames keep coming while visible", () => {
    stubIO();
    const { raf } = setup();
    /** @type {*} */ (raf.mock.calls[0])[0](16);
    /** @type {*} */ (raf.mock.calls[1])[0](32);
    expect(raf).toHaveBeenCalledTimes(3);
  });

  it("reduced motion: never loops, draws still frames on demand", () => {
    stubIO();
    const { anim, raf } = setup({ reduced: true });
    anim.setThinking(true);
    anim.refresh();
    expect(raf).not.toHaveBeenCalled();
    expect(anim.isRunning()).toBe(false);
  });

  it("destroy stops the loop and the observers", () => {
    const made = stubIO();
    const { anim } = setup();
    const disconnect = vi.spyOn(/** @type {*} */ (made[0]), "disconnect");
    anim.destroy();
    expect(anim.isRunning()).toBe(false);
    expect(disconnect).toHaveBeenCalled();
    anim.setShown(true);
    expect(anim.isRunning()).toBe(false);
  });
});
