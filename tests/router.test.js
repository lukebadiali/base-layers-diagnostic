// tests/router.test.js
// @ts-check
// Phase 4 Wave 5 (D-02 / D-12): pin contract for src/router.js — setRoute()
// + render() + renderRoute() dispatcher extracted from app.js:625-696.
//
// Note: router.js is a Pattern D DI module — render()/renderRoute() take a
// `deps` object so the dispatcher is testable without booting the full IIFE.
// app.js:633-696's body keeps its closure-bound shape; router.js exposes
// the dispatcher SHAPE via DI for tests + Wave-5+ progressive extraction.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { setRoute, renderRoute } from "../src/router.js";
import { state } from "../src/state.js";

describe("src/router.js — setRoute + dispatcher shape", () => {
  beforeEach(() => {
    document.body.innerHTML = '<div id="app"></div>';
    state.route = "dashboard";
    state.chart = null;
  });

  it("setRoute(route) sets state.route and calls deps.render", () => {
    const renderSpy = vi.fn();
    setRoute("admin", { render: renderSpy });
    expect(state.route).toBe("admin");
    expect(renderSpy).toHaveBeenCalledTimes(1);
  });

  it("renderRoute dispatches to deps.renderDashboard for state.route='dashboard'", () => {
    state.route = "dashboard";
    const main = document.createElement("main");
    const renderDashboard = vi.fn(() => document.createElement("div"));
    const deps = {
      isClientView: () => false,
      renderDashboard,
      renderDiagnosticIndex: vi.fn(),
      renderPillar: vi.fn(),
      renderActions: vi.fn(),
      renderEngagement: vi.fn(),
      renderReport: vi.fn(),
      renderDocuments: vi.fn(),
      renderChat: vi.fn(),
      renderRoadmap: vi.fn(),
      renderFunnel: vi.fn(),
      renderAdmin: vi.fn(),
    };
    renderRoute(main, /** @type {*} */ ({ id: "u1" }), /** @type {*} */ ({ id: "o1" }), deps);
    expect(renderDashboard).toHaveBeenCalled();
  });

  it("renderRoute dispatches to deps.renderPillar for pillar:N route", () => {
    state.route = "pillar:3";
    const main = document.createElement("main");
    const renderPillar = vi.fn(() => document.createElement("div"));
    const deps = {
      isClientView: () => false,
      renderDashboard: vi.fn(),
      renderDiagnosticIndex: vi.fn(),
      renderPillar,
      renderActions: vi.fn(),
      renderEngagement: vi.fn(),
      renderReport: vi.fn(),
      renderDocuments: vi.fn(),
      renderChat: vi.fn(),
      renderRoadmap: vi.fn(),
      renderFunnel: vi.fn(),
      renderAdmin: vi.fn(),
    };
    renderRoute(main, /** @type {*} */ ({ id: "u1" }), /** @type {*} */ ({ id: "o1" }), deps);
    expect(renderPillar).toHaveBeenCalledWith(expect.anything(), expect.anything(), 3);
  });

  it("renderRoute falls back to dashboard for unknown route", () => {
    state.route = "nonsense";
    const main = document.createElement("main");
    const renderDashboard = vi.fn(() => document.createElement("div"));
    const deps = {
      isClientView: () => false,
      renderDashboard,
      renderDiagnosticIndex: vi.fn(),
      renderPillar: vi.fn(),
      renderActions: vi.fn(),
      renderEngagement: vi.fn(),
      renderReport: vi.fn(),
      renderDocuments: vi.fn(),
      renderChat: vi.fn(),
      renderRoadmap: vi.fn(),
      renderFunnel: vi.fn(),
      renderAdmin: vi.fn(),
    };
    renderRoute(main, /** @type {*} */ ({ id: "u1" }), /** @type {*} */ ({ id: "o1" }), deps);
    expect(state.route).toBe("dashboard");
    expect(renderDashboard).toHaveBeenCalled();
  });

  // Admin is role="admin" only, and the Internal/Client view switch does not
  // hide it (2026-12: an admin with the switch on Client lost the page).
  const mkAdminDeps = (/** @type {boolean} */ clientView) => {
    const renderAdmin = vi.fn(() => document.createElement("div"));
    const renderDashboard = vi.fn(() => document.createElement("div"));
    return {
      renderAdmin,
      renderDashboard,
      deps: {
        isClientView: () => clientView,
        renderDashboard,
        renderDiagnosticIndex: vi.fn(),
        renderPillar: vi.fn(),
        renderActions: vi.fn(),
        renderEngagement: vi.fn(),
        renderReport: vi.fn(),
        renderDocuments: vi.fn(),
        renderChat: vi.fn(),
        renderRoadmap: vi.fn(),
        renderFunnel: vi.fn(),
        renderAdmin,
      },
    };
  };

  it.each([
    ["admin", false, true],
    ["admin", true, true],
    ["internal", false, false],
    ["internal", true, false],
    ["client", true, false],
  ])(
    "renderRoute admin route: role=%s clientView=%s -> renders Admin: %s",
    (role, clientView, allowed) => {
      for (const route of ["admin", "knowledge"]) {
        state.route = route;
        const m = mkAdminDeps(clientView);
        renderRoute(
          document.createElement("main"),
          /** @type {*} */ ({ id: "u1", role }),
          /** @type {*} */ ({ id: "o1" }),
          m.deps,
        );
        expect(m.renderAdmin).toHaveBeenCalledTimes(allowed ? 1 : 0);
        expect(m.renderDashboard).toHaveBeenCalledTimes(allowed ? 0 : 1);
        expect(state.route).toBe(allowed ? "admin" : "dashboard");
      }
    },
  );
});

describe("renderRoute — Agent chat page (route knowledge)", () => {
  afterEach(() => vi.unstubAllEnvs());

  const mk = () => {
    const renderAgent = vi.fn(() => document.createElement("div"));
    const renderAdmin = vi.fn(() => document.createElement("div"));
    const renderDashboard = vi.fn(() => document.createElement("div"));
    const deps = {
      isClientView: () => false,
      renderDashboard,
      renderDiagnosticIndex: vi.fn(),
      renderPillar: vi.fn(),
      renderActions: vi.fn(),
      renderEngagement: vi.fn(),
      renderReport: vi.fn(),
      renderDocuments: vi.fn(),
      renderChat: vi.fn(),
      renderRoadmap: vi.fn(),
      renderFunnel: vi.fn(),
      renderAdmin,
      renderAgent,
    };
    return { deps, renderAgent, renderAdmin, renderDashboard };
  };

  it.each([
    ["admin", "agent"],
    ["internal", "dashboard"],
    ["client", "dashboard"],
  ])("flag on, role=%s -> %s", (role, want) => {
    vi.stubEnv("VITE_KNOWLEDGE_ADMIN", "1");
    state.route = "knowledge";
    const m = mk();
    renderRoute(
      document.createElement("main"),
      /** @type {*} */ ({ id: "u1", role }),
      /** @type {*} */ ({ id: "o1" }),
      m.deps,
    );
    expect(m.renderAgent).toHaveBeenCalledTimes(want === "agent" ? 1 : 0);
    expect(m.renderDashboard).toHaveBeenCalledTimes(want === "dashboard" ? 1 : 0);
    expect(m.renderAdmin).not.toHaveBeenCalled();
    expect(state.route).toBe(want === "agent" ? "knowledge" : "dashboard");
  });

  it("flag off: an admin is sent to Admin, not the agent page", () => {
    vi.stubEnv("VITE_KNOWLEDGE_ADMIN", "0");
    state.route = "knowledge";
    const m = mk();
    renderRoute(
      document.createElement("main"),
      /** @type {*} */ ({ id: "u1", role: "admin" }),
      /** @type {*} */ ({ id: "o1" }),
      m.deps,
    );
    expect(m.renderAgent).not.toHaveBeenCalled();
    expect(m.renderAdmin).toHaveBeenCalledTimes(1);
  });
});
