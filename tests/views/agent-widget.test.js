// tests/views/agent-widget.test.js
// @ts-check
// Floating agent widget and the shared chat core: one store shared with the
// Agent page (one staff conversation, asks in flight), launcher/panel
// behaviour (lazy load, Esc, focus in and back, focus trap, hidden on the
// Agent route, survives app re-renders, Layers launcher, no canvas), client
// mode (no sources, no resolved line), composer, copy, timestamps.
import { describe, it, expect, vi } from "vitest";
import { createAgentChat } from "../../src/views/agent-chat.js";
import { createAgentStore, SELF, STAFF } from "../../src/views/agent-store.js";
import { createChatCore, clockTime, NOT_ON_YET } from "../../src/views/agent-chat-core.js";
import { createAgentWidget } from "../../src/views/agent-widget.js";
import { createWidgetPanel } from "../../src/views/agent-widget-panel.js";
// Warm the module cache for the panel's lazy imports.
import "../../src/views/knowledge-admin.js";
import "../../src/views/knowledge-widget.js";

const flush = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};
/** Lets the panel's (already cached, see below) dynamic imports settle. Timers are fake (tests/setup.js). */
const settle = async () => {
  for (let i = 0; i < 5; i++) {
    await flush();
    await vi.advanceTimersByTimeAsync(0);
  }
};
/** Motion on (as for most people): the rise and lift classes are exercised. */
// allLengths off: these tests count one ask per question (the length switch has its own tests).
const NO_FRAMES = { reducedMotion: false, allLengths: false };

/** @param {string} answer @param {Record<string, any>} [over] */
const reply = (answer, over = {}) =>
  /** @type {any} */ ({
    answer,
    answered: true,
    hitCount: 4,
    model: "m",
    provider: "p",
    sources: [{ pillar: "1", sessionName: "ICP refresh", sessionDate: "2026-11-11" }],
    resolved: { mode: "client", orgs: [{ id: "org-nw", name: "Northwind Analytics" }] },
    ...over,
  });

/**
 * @param {HTMLElement} el
 * @param {string} q
 */
async function type(el, q) {
  const input = /** @type {HTMLTextAreaElement} */ (el.querySelector("textarea"));
  input.value = q;
  input.dispatchEvent(new Event("input"));
  /** @type {HTMLButtonElement} */ (el.querySelector(".agent-ask")).click();
  await flush();
  await vi.advanceTimersByTimeAsync(10_000);
}

/**
 * A widget wired like main.js does, with the real panel module.
 * @param {Record<string, any>} [over]
 */
function mountWidget(over = {}) {
  const store = over.store ?? createAgentStore();
  const ask = over.ask ?? vi.fn(async () => reply("From the widget."));
  const onOpenFullPage = over.onOpenFullPage ?? vi.fn();
  const loadPanel = vi.fn((/** @type {*} */ mode, /** @type {*} */ ctx) =>
    createWidgetPanel({
      mode,
      ask,
      store,
      onClose: ctx.close,
      onOpenFullPage,
      orgName: ctx.state.orgName,
      clipboard: over.clipboard ?? null,
      ...NO_FRAMES,
      ...(over.panel ?? {}),
    }),
  );
  const w = createAgentWidget({ loadPanel });
  document.body.appendChild(w);
  const launcher = /** @type {HTMLButtonElement} */ (w.querySelector(".agent-launcher"));
  const panel = /** @type {HTMLElement} */ (w.querySelector(".agent-panel"));
  return { w, store, ask, loadPanel, launcher, panel, onOpenFullPage };
}

const STAFF_STATE = { mode: /** @type {const} */ ("staff") };

describe("shared agent store", () => {
  it("one staff conversation: started in the widget, continued on the Agent page, and back", async () => {
    document.body.replaceChildren();
    const { w, store, ask, launcher, panel } = mountWidget();
    w.update(STAFF_STATE);
    launcher.click();
    await settle();
    await type(panel, "Asked in the widget");
    const page = createAgentChat({ ask, store, clipboard: null, ...NO_FRAMES });
    document.body.appendChild(page);
    expect(page.querySelector(".agent-msg-user .agent-msg-text")?.textContent).toBe(
      "Asked in the widget",
    );
    await type(page, "Asked on the page");
    expect(
      [...panel.querySelectorAll(".agent-msg-user .agent-msg-text")].map((n) => n.textContent),
    ).toEqual(["Asked in the widget", "Asked on the page"]);
    // The page's follow-up carried the widget's turn as history and its resolved org.
    expect(/** @type {*} */ (ask).mock.calls[1][0]).toEqual({
      question: "Asked on the page",
      scope: "auto",
      history: [{ question: "Asked in the widget", answer: "From the widget." }],
      contextOrgIds: ["org-nw"],
    });
    expect(store.thread(STAFF).turns).toHaveLength(2);
  });

  it("an ask in flight shows on both surfaces; the answer reveals once", async () => {
    document.body.replaceChildren();
    /** @type {(v: *) => void} */
    let finish = () => {};
    const ask = vi.fn(() => new Promise((r) => (finish = r)));
    const { w, store, launcher, panel } = mountWidget({ ask });
    w.update(STAFF_STATE);
    launcher.click();
    await settle();
    await type(panel, "slow");
    const page = createAgentChat({ ask, store, clipboard: null, ...NO_FRAMES });
    // Off screen (not attached): it draws answers whole and does not claim the reveal.
    expect(page.querySelector(".agent-stage")).toBeTruthy();
    expect(/** @type {HTMLButtonElement} */ (page.querySelector(".agent-ask")).disabled).toBe(true);
    finish(reply("Late answer here."));
    await flush();
    expect(page.querySelector(".agent-rise")).toBeNull();
    expect(page.querySelector(".agent-answer")?.textContent).toBe("Late answer here.");
    expect(panel.querySelector(".agent-rise")).toBeTruthy();
    expect(store.thread(STAFF).turns[0].revealed).toBe(true);
    expect(store.thread(STAFF).pending).toBe(false);
  });

  it("clear is shared; reset forgets everything", async () => {
    const store = createAgentStore();
    const ask = vi.fn(async () => reply("A"));
    const listener = vi.fn();
    const off = store.subscribe(listener);
    await store.ask(STAFF, { question: "q", scope: "auto" }, ask);
    expect(listener).toHaveBeenCalled();
    expect(store.thread(STAFF).contextOrgIds).toEqual(["org-nw"]);
    store.clear(STAFF);
    expect(store.thread(STAFF).turns).toEqual([]);
    expect(store.thread(STAFF).contextOrgIds).toEqual([]);
    await store.ask(STAFF, { question: "q", scope: "auto" }, ask);
    store.reset();
    expect(store.thread(STAFF).turns).toEqual([]);
    expect(store.thread(STAFF).contextOrgIds).toEqual([]);
    off();
  });

  it("client asks never carry scope or contextOrgIds", async () => {
    const store = createAgentStore();
    const ask = vi.fn(async () => reply("A"));
    await store.ask(SELF, { question: "one" }, ask);
    await store.ask(SELF, { question: "two" }, ask);
    expect(ask.mock.calls[1]).toEqual([
      { question: "two", history: [{ question: "one", answer: "A" }] },
    ]);
  });

  it("records the error code so client mode can say it is not on yet", async () => {
    const store = createAgentStore();
    await store.ask(SELF, { question: "q" }, async () => {
      throw Object.assign(new Error("nope"), { code: "functions/failed-precondition" });
    });
    expect(store.thread(SELF).turns[0]).toMatchObject({
      status: "error",
      error: "nope",
      errorCode: "functions/failed-precondition",
    });
  });
});

describe("floating widget", () => {
  it("starts hidden; shows for a mode; hidden on the Agent route", () => {
    document.body.replaceChildren();
    const { w } = mountWidget();
    expect(w.hidden).toBe(true);
    w.update(STAFF_STATE);
    expect(w.hidden).toBe(false);
    w.update({ ...STAFF_STATE, hidden: true });
    expect(w.hidden).toBe(true);
    w.update({ mode: null });
    expect(w.hidden).toBe(true);
  });

  it("launcher: labelled Layers mark, lazy-loads the chat on first open only", async () => {
    document.body.replaceChildren();
    const { w, launcher, panel, loadPanel } = mountWidget();
    w.update(STAFF_STATE);
    expect(launcher.getAttribute("aria-label")).toBe("Open Base Layers agent");
    expect(launcher.getAttribute("aria-expanded")).toBe("false");
    // The launcher's mark is SVG + CSS (it lifts once on hover); no canvas anywhere.
    const mark = /** @type {SVGElement} */ (launcher.querySelector("svg.agent-launcher-mark"));
    expect(mark.getAttribute("aria-hidden")).toBe("true");
    expect(mark.querySelectorAll("g.agent-layer")).toHaveLength(3);
    expect(w.querySelector("canvas")).toBeNull();
    expect(loadPanel).not.toHaveBeenCalled();
    expect(panel.hidden).toBe(true);
    launcher.click();
    await settle();
    expect(loadPanel).toHaveBeenCalledTimes(1);
    expect(panel.hidden).toBe(false);
    expect(panel.getAttribute("role")).toBe("dialog");
    expect(panel.getAttribute("aria-modal")).toBe("false");
    expect(panel.getAttribute("aria-label")).toBe("Base Layers agent");
    expect(launcher.getAttribute("aria-expanded")).toBe("true");
    expect(
      panel.querySelector(".agent-chat--compact .agent-mark-hero svg.agent-layers"),
    ).toBeTruthy();
    expect(panel.querySelector("canvas")).toBeNull();
    // Focus moves into the panel, onto the question box.
    expect(document.activeElement).toBe(panel.querySelector("textarea"));
    launcher.click();
    expect(panel.hidden).toBe(true);
    launcher.click();
    await settle();
    expect(loadPanel).toHaveBeenCalledTimes(1);
  });

  it("no pickers in the widget either; compact hero with the example prompts", async () => {
    document.body.replaceChildren();
    const { w, panel } = mountWidget();
    w.update(STAFF_STATE);
    await w.open();
    await settle();
    expect(panel.querySelector("select")).toBeNull();
    expect(panel.querySelector(".agent-chat--compact .agent-hero .agent-starter")).toBeTruthy();
    expect(panel.querySelector(".agent-clear")?.getAttribute("aria-label")).toBe(
      "New conversation",
    );
  });

  it("the compact chat has the same Layers look and lifts its avatar while searching", async () => {
    document.body.replaceChildren();
    /** @type {(v: *) => void} */
    let finish = () => {};
    const ask = vi.fn(() => new Promise((r) => (finish = r)));
    const { w, panel } = mountWidget({ ask });
    w.update(STAFF_STATE);
    await w.open();
    await settle();
    expect(panel.querySelector(".agent-head > .agent-mark svg.agent-layers")).toBeTruthy();
    await type(panel, "q");
    expect(panel.querySelector(".agent-avatar.is-thinking")).toBeTruthy();
    expect(panel.querySelectorAll(".agent-bar.is-moving")).toHaveLength(2);
    finish(reply("Done."));
    await flush();
    expect(panel.querySelector(".agent-avatar.is-thinking")).toBeNull();
    expect(panel.querySelector(".agent-answer p")?.textContent).toBe("Done.");
  });

  it("Esc closes and returns focus to the launcher; the close button too", async () => {
    document.body.replaceChildren();
    const { w, launcher, panel } = mountWidget();
    w.update(STAFF_STATE);
    await w.open();
    await settle();
    const input = /** @type {HTMLTextAreaElement} */ (panel.querySelector("textarea"));
    input.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(w.isOpen()).toBe(false);
    expect(document.activeElement).toBe(launcher);
    await w.open();
    /** @type {HTMLButtonElement} */ (panel.querySelector(".agent-close")).click();
    expect(panel.hidden).toBe(true);
    expect(document.activeElement).toBe(launcher);
  });

  it("traps Tab inside the open panel", async () => {
    document.body.replaceChildren();
    const { w, panel } = mountWidget();
    w.update(STAFF_STATE);
    await w.open();
    await settle();
    const focusables = /** @type {HTMLElement[]} */ ([
      ...panel.querySelectorAll("button:not([disabled]), textarea"),
    ]).filter((el) => !el.closest("[hidden]"));
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    last.focus();
    last.dispatchEvent(
      new window.KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true }),
    );
    expect(document.activeElement).toBe(first);
    first.dispatchEvent(
      new window.KeyboardEvent("keydown", {
        key: "Tab",
        shiftKey: true,
        bubbles: true,
        cancelable: true,
      }),
    );
    expect(document.activeElement).toBe(last);
  });

  it("survives app re-renders and route changes with its state", async () => {
    document.body.replaceChildren();
    const app = document.createElement("div");
    app.id = "app";
    document.body.prepend(app);
    const { w, panel } = mountWidget();
    w.update(STAFF_STATE);
    await w.open();
    await settle();
    await type(panel, "kept");
    // main.js render(): #app is rebuilt, the widget (on body) is untouched.
    app.replaceChildren(document.createElement("main"));
    w.update({ ...STAFF_STATE, hidden: true }); // Agent tab
    expect(w.hidden).toBe(true);
    w.update(STAFF_STATE); // back to another route
    expect(w.hidden).toBe(false);
    expect(w.isOpen()).toBe(true);
    expect(document.body.contains(w)).toBe(true);
    expect(panel.querySelector(".agent-msg-user .agent-msg-text")?.textContent).toBe("kept");
  });

  it("Open full page goes to the Agent page, which shows the same conversation", async () => {
    document.body.replaceChildren();
    const { w, panel, store, ask, onOpenFullPage } = mountWidget();
    w.update(STAFF_STATE);
    await w.open();
    await settle();
    await type(panel, "carry on");
    /** @type {HTMLButtonElement} */ (panel.querySelector(".agent-open-full")).click();
    expect(onOpenFullPage).toHaveBeenCalled();
    const page = createAgentChat({ ask, store, clipboard: null, ...NO_FRAMES });
    expect(page.querySelector(".agent-msg-user .agent-msg-text")?.textContent).toBe("carry on");
  });

  it("dropping to no mode (sign-out) closes it and forgets the conversations", async () => {
    document.body.replaceChildren();
    const { w, panel, store } = mountWidget();
    w.update(STAFF_STATE);
    await w.open();
    await settle();
    await type(panel, "secret");
    w.update({ mode: null });
    expect(w.isOpen()).toBe(false);
    expect(store.thread(STAFF).turns).toEqual([]);
    expect(panel.childNodes.length).toBe(0);
  });

  it("shows a message if the chat fails to load, and can retry", async () => {
    document.body.replaceChildren();
    let fail = true;
    const store = createAgentStore();
    const loadPanel = vi.fn(async (/** @type {*} */ mode, /** @type {*} */ ctx) => {
      if (fail) throw new Error("offline");
      return createWidgetPanel({ mode, ask: vi.fn(), store, onClose: ctx.close, ...NO_FRAMES });
    });
    const w = createAgentWidget({ loadPanel });
    document.body.appendChild(w);
    w.update(STAFF_STATE);
    await w.open();
    expect(w.querySelector(".agent-panel-error")?.textContent).toMatch(/couldn't load/);
    w.close();
    fail = false;
    await w.open();
    await settle();
    expect(w.querySelector(".agent-chat")).toBeTruthy();
  });
});

describe("widget client mode (client release only)", () => {
  it("same look; no sources or resolved line; asks { question } only", async () => {
    document.body.replaceChildren();
    const ask = vi.fn(async () => reply("Your ICP is cold-chain firms.\n- Founder-led"));
    const { w, panel } = mountWidget({ ask });
    w.update({ mode: "client", orgName: "Northwind Analytics" });
    await w.open();
    await settle();
    expect(panel.querySelector("select")).toBeNull();
    expect(panel.querySelector(".agent-open-full")).toBeNull();
    expect(panel.querySelector(".agent-mark-hero svg.agent-layers")).toBeTruthy();
    expect(panel.querySelector(".agent-chip")?.textContent).toBe("Northwind Analytics");
    expect(panel.querySelector(".agent-hero-text")?.textContent).toMatch(
      /delivered to Northwind Analytics/,
    );
    await type(panel, "Who is our ICP?");
    expect(ask).toHaveBeenCalledWith({ question: "Who is our ICP?" });
    expect(panel.querySelector(".agent-sources-toggle")).toBeNull();
    expect(panel.querySelector(".agent-resolved")).toBeNull();
    expect(panel.querySelector(".agent-answer p")?.textContent).toBe(
      "Your ICP is cold-chain firms.",
    );
    expect(panel.querySelector(".agent-answer li")?.textContent).toBe("Founder-led");
    expect(panel.querySelector(".agent-announcer")?.textContent).toBe(
      "Your ICP is cold-chain firms.\n- Founder-led",
    );
  });

  it("says the assistant is not on yet on failed-precondition", async () => {
    document.body.replaceChildren();
    const ask = vi.fn(async () => {
      throw Object.assign(new Error("x"), { code: "functions/failed-precondition" });
    });
    const { w, panel } = mountWidget({ ask });
    w.update({ mode: "client", orgName: "Northwind" });
    await w.open();
    await settle();
    await type(panel, "q");
    expect(panel.querySelector(".agent-hint")?.textContent).toBe(NOT_ON_YET);
  });

  it("switching from staff to client mode starts afresh", async () => {
    document.body.replaceChildren();
    const { w, panel, loadPanel } = mountWidget();
    w.update(STAFF_STATE);
    await w.open();
    await settle();
    w.update({ mode: "client", orgName: "Northwind" });
    expect(w.isOpen()).toBe(false);
    await w.open();
    await settle();
    expect(loadPanel).toHaveBeenCalledTimes(2);
    expect(loadPanel.mock.calls[1][0]).toBe("client");
    expect(panel.querySelector(".agent-open-full")).toBeNull();
  });
});

describe("chat core: composer, copy, timestamps", () => {
  /** @param {Record<string, any>} [over] */
  function core(over = {}) {
    const ask = over.ask ?? vi.fn(async () => reply("- One\n- Two"));
    const el = createChatCore({
      mode: "staff",
      store: createAgentStore(),
      ask,
      clipboard: null,
      ...NO_FRAMES,
      ...over,
    });
    document.body.replaceChildren(el);
    const input = /** @type {HTMLTextAreaElement} */ (el.querySelector("textarea"));
    const send = /** @type {HTMLButtonElement} */ (el.querySelector(".agent-ask"));
    const counter = /** @type {HTMLElement} */ (el.querySelector(".agent-counter"));
    return { el, ask, input, send, counter };
  }

  it("send is disabled when empty or blank, enabled with text", () => {
    const { input, send } = core();
    expect(send.disabled).toBe(true);
    input.value = "   ";
    input.dispatchEvent(new Event("input"));
    expect(send.disabled).toBe(true);
    input.value = "hello";
    input.dispatchEvent(new Event("input"));
    expect(send.disabled).toBe(false);
    expect(send.getAttribute("aria-label")).toBe("Send");
  });

  it("counter shows only within 50 of the 500 limit", () => {
    const { input, counter } = core();
    input.value = "x".repeat(449);
    input.dispatchEvent(new Event("input"));
    expect(counter.hidden).toBe(true);
    input.value = "x".repeat(450);
    input.dispatchEvent(new Event("input"));
    expect(counter.hidden).toBe(false);
    expect(counter.textContent).toBe("50 left");
    input.value = "x".repeat(495);
    input.dispatchEvent(new Event("input"));
    expect(counter.textContent).toBe("5 left");
    expect(counter.classList.contains("is-low")).toBe(true);
  });

  it("starts as a one-line pill and grows by rows (no inline styles anywhere)", async () => {
    const { input, el } = core();
    expect(Number(input.rows)).toBe(1);
    input.value = "a\nb\nc";
    input.dispatchEvent(new Event("input"));
    expect(input.getAttribute("style")).toBeNull();
    await type(el, "q");
    expect(el.querySelector("[style]")).toBeNull();
  });

  it("Shift+Enter keeps typing; Enter sends", async () => {
    const { input, ask } = core();
    input.value = "q";
    input.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Enter", shiftKey: true }));
    await flush();
    expect(ask).not.toHaveBeenCalled();
    input.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Enter", cancelable: true }));
    await flush();
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it("copy button writes the answer and says Copied", async () => {
    const writeText = vi.fn(async () => {});
    const { el } = core({ clipboard: { writeText } });
    await type(el, "q");
    const copy = /** @type {HTMLButtonElement} */ (el.querySelector(".agent-copy"));
    expect(copy.getAttribute("aria-label")).toBe("Copy answer");
    copy.click();
    await flush();
    expect(writeText).toHaveBeenCalledWith("- One\n- Two");
    expect(copy.getAttribute("aria-label")).toBe("Copied");
    expect(copy.textContent).toBe("Copied");
    vi.advanceTimersByTime(2100);
    expect(copy.getAttribute("aria-label")).toBe("Copy answer");
  });

  it("copy failure is reported; no clipboard means no copy button", async () => {
    const writeText = vi.fn(async () => {
      throw new Error("denied");
    });
    const { el } = core({ clipboard: { writeText } });
    await type(el, "q");
    const copy = /** @type {HTMLButtonElement} */ (el.querySelector(".agent-copy"));
    copy.click();
    await flush();
    expect(copy.getAttribute("aria-label")).toBe("Couldn't copy");
    const none = core({ clipboard: null });
    await type(none.el, "q");
    expect(none.el.querySelector(".agent-copy")).toBeNull();
  });

  it("timestamps are HH:MM", async () => {
    expect(clockTime(new Date(2026, 11, 11, 9, 5).getTime())).toBe("09:05");
    expect(clockTime(undefined)).toBe("");
    const { el } = core();
    await type(el, "q");
    const times = [...el.querySelectorAll(".agent-time")].map((t) => t.textContent);
    expect(times).toHaveLength(2);
    times.forEach((t) => expect(t).toMatch(/^\d\d:\d\d$/));
  });

  it("header has mark, title, help and New conversation; staff shows no client chip", () => {
    const { el } = core({ helpDocs: [{ title: "Guide", markdown: "# Hi" }], helpLabel: "Help" });
    expect(el.querySelector(".agent-head .agent-mark")).toBeTruthy();
    expect(el.querySelector(".agent-title")?.textContent).toBe("Base Layers agent");
    expect(/** @type {HTMLElement} */ (el.querySelector(".agent-chip")).hidden).toBe(true);
    expect(el.querySelector(".agent-help")?.getAttribute("aria-label")).toBe("Help");
    expect(el.querySelector(".agent-clear")?.getAttribute("aria-label")).toBe("New conversation");
  });
});
