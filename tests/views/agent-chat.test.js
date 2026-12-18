// tests/views/agent-chat.test.js
// @ts-check
// Agent chat page (conversational contract): no client picker, pillar filter
// or format switch; one staff conversation; requests carry scope "auto" and
// contextOrgIds from the last resolved answer; the resolved line above each
// answer; sources collapsed; the Layers look (lifting mark and shimmer while
// searching, answer parts rising in once); New conversation; errors; reduced
// motion.
import { createChatCore } from "../../src/views/agent-chat-core.js";
import { describe, it, expect, vi } from "vitest";
import {
  createAgentChat,
  historyFor,
  HISTORY_ANSWER_CHARS,
  STARTERS_STAFF,
  STAFF,
} from "../../src/views/agent-chat.js";
import { createAgentStore, contextFrom } from "../../src/views/agent-store.js";
import { answerBlocks, resolvedLabel } from "../../src/views/knowledge-text.js";

const flush = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};
/** Lets any pending timers run (timers are fake: tests/setup.js). */
const reveal = () => vi.advanceTimersByTimeAsync(10_000);

/** @param {string} answer @param {Record<string, any>} [over] */
const reply = (answer, over = {}) =>
  /** @type {any} */ ({
    answer,
    answered: true,
    hitCount: 4,
    model: "m",
    provider: "p",
    sources: [{ pillar: "1", sessionName: "ICP refresh", sessionDate: "2026-11-11" }],
    resolved: { mode: "client", orgs: [{ id: "org-oc", name: "Octopus Consulting" }] },
    ...over,
  });

/** @param {Record<string, any>} [over] */
function setup(over = {}) {
  const ask =
    over.ask ??
    vi.fn(async () => reply("They target cold-chain firms.\n- Founder-led\n- Price per site"));
  const store = over.store ?? createAgentStore();
  const el = createAgentChat({
    ask,
    store,
    clipboard: null,
    reducedMotion: false,
    // Off by default: most tests count one ask per question.
    allLengths: false,
    ...over,
  });
  document.body.replaceChildren(el);
  const input = /** @type {HTMLTextAreaElement} */ (el.querySelector("textarea"));
  const askBtn = /** @type {HTMLButtonElement} */ (el.querySelector(".agent-ask"));
  const clear = /** @type {HTMLButtonElement} */ (el.querySelector(".agent-clear"));
  const say = async (/** @type {string} */ q) => {
    input.value = q;
    input.dispatchEvent(new Event("input"));
    askBtn.click();
    await flush();
    await reveal();
  };
  return { el, ask, store, input, askBtn, clear, say };
}

describe("agent chat page: no pickers", () => {
  it("has no client picker, pillar filter or format switch; keeps New conversation and Help", () => {
    const { el, clear } = setup();
    expect(el.querySelector("select")).toBeNull();
    expect(el.querySelector("#agent-client, #agent-pillar, #agent-format")).toBeNull();
    expect(el.querySelector(".agent-controls")).toBeNull();
    expect(clear.getAttribute("aria-label")).toBe("New conversation");
    expect(el.querySelector(".agent-help")).toBeTruthy();
  });

  it("hero: a large breathing Layers mark, one line of intro and example prompts as pills", () => {
    const { el } = setup();
    const hero = /** @type {HTMLElement} */ (el.querySelector(".agent-hero"));
    const mark = /** @type {HTMLElement} */ (hero.querySelector(".agent-mark.agent-mark-hero"));
    expect(mark.getAttribute("aria-hidden")).toBe("true");
    expect(mark.classList.contains("is-breathing")).toBe(true);
    expect(
      [...mark.querySelectorAll("svg.agent-layers g.agent-layer")].map((g) =>
        g.getAttribute("class"),
      ),
    ).toEqual([
      "agent-layer agent-layer-bottom",
      "agent-layer agent-layer-mid",
      "agent-layer agent-layer-top",
    ]);
    expect(hero.querySelector(".agent-hero-title")?.textContent).toBe("How can I help?");
    expect(hero.querySelector(".agent-hero-text")?.textContent).toMatch(
      /any client in plain words/,
    );
    expect([...hero.querySelectorAll(".agent-starter")].map((b) => b.textContent)).toEqual(
      STARTERS_STAFF,
    );
    expect(STARTERS_STAFF).toContain("Compare Fosway and Inspiros on pricing");
  });

  it("no globe, canvas or network backdrop anywhere; the header shows the mark and title", () => {
    const { el } = setup();
    expect(el.querySelector("canvas")).toBeNull();
    expect(el.querySelector(".agent-sky, .agent-globe")).toBeNull();
    expect(el.querySelector(".agent-head > .agent-mark svg.agent-layers")).toBeTruthy();
    expect(el.querySelector(".agent-title")?.textContent).toBe("Base Layers agent");
  });
});

describe("agent chat page: requests", () => {
  it("staff send { question, scope: auto } first, then history and contextOrgIds", async () => {
    const { ask, say, input } = setup();
    await say("  What did Octopus agree on their ideal customer?  ");
    expect(ask).toHaveBeenLastCalledWith({
      question: "What did Octopus agree on their ideal customer?",
      scope: "auto",
    });
    expect(input.value).toBe("");
    await say("And who owns that?");
    expect(ask).toHaveBeenLastCalledWith({
      question: "And who owns that?",
      scope: "auto",
      history: [
        {
          question: "What did Octopus agree on their ideal customer?",
          answer: "They target cold-chain firms.\n- Founder-led\n- Price per site",
        },
      ],
      contextOrgIds: ["org-oc"],
    });
  });

  it("contextOrgIds round-trip: follows the latest resolved orgs; all clients clears them", async () => {
    const answers = [
      reply("A", {
        resolved: {
          mode: "clients",
          orgs: [
            { id: "org-fo", name: "Fosway" },
            { id: "org-in", name: "Inspiros" },
          ],
        },
      }),
      reply("B", { resolved: { mode: "all", orgs: [] } }),
      reply("C"),
    ];
    const ask = vi.fn(async () => /** @type {*} */ (answers.shift()));
    const { say, store } = setup({ ask });
    await say("Compare Fosway and Inspiros on pricing");
    expect(store.thread(STAFF).contextOrgIds).toEqual(["org-fo", "org-in"]);
    await say("Which clients still have decisions pending?");
    expect(/** @type {any} */ (ask.mock.calls[1])[0].contextOrgIds).toEqual(["org-fo", "org-in"]);
    expect(store.thread(STAFF).contextOrgIds).toEqual([]);
    await say("What about Octopus?");
    expect(/** @type {any} */ (ask.mock.calls[2])[0]).not.toHaveProperty("contextOrgIds");
  });

  it("an answer without resolved keeps the previous context; errors keep it too", async () => {
    let n = 0;
    const ask = vi.fn(async () => {
      n += 1;
      if (n === 2) return reply("x", { resolved: undefined });
      if (n === 3) throw new Error("boom");
      return reply("y");
    });
    const { say, store } = setup({ ask });
    await say("one");
    await say("two");
    await say("three");
    expect(store.thread(STAFF).contextOrgIds).toEqual(["org-oc"]);
  });

  it("contextFrom: ids for client / clients / internal, capped at 5, none for all", () => {
    expect(contextFrom(undefined)).toBeNull();
    expect(contextFrom({ mode: "all", orgs: [{ id: "a", name: "A" }] })).toEqual([]);
    expect(
      contextFrom({ mode: "internal", orgs: [{ id: "_bedeveloped_internal", name: "x" }] }),
    ).toEqual(["_bedeveloped_internal"]);
    const six = Array.from({ length: 6 }, (_, i) => ({ id: `o${i}`, name: `O${i}` }));
    expect(contextFrom({ mode: "clients", orgs: six })).toEqual(["o0", "o1", "o2", "o3", "o4"]);
  });

  it("sends the last 6 completed turns as history, oldest first, answers truncated", async () => {
    let n = 0;
    const ask = vi.fn(async () => {
      n += 1;
      return reply(n === 1 ? "x".repeat(HISTORY_ANSWER_CHARS + 50) : `a${n}`);
    });
    const { say } = setup({ ask });
    for (let i = 1; i <= 8; i++) await say(`q${i}`);
    const last = /** @type {any} */ (ask.mock.calls[7])[0];
    expect(last.history).toHaveLength(6);
    expect(last.history[0].question).toBe("q2");
    expect(last.history[5]).toEqual({ question: "q7", answer: "a7" });
    expect(/** @type {any} */ (ask.mock.calls[1])[0].history[0].answer).toHaveLength(
      HISTORY_ANSWER_CHARS,
    );
  });

  it("historyFor leaves out failed and waiting turns", () => {
    const r = /** @type {*} */ (reply("ok"));
    expect(
      historyFor([
        { question: "a", status: "done", result: r },
        { question: "b", status: "error", error: "x" },
        { question: "c", status: "pending" },
      ]),
    ).toEqual([{ question: "a", answer: "ok" }]);
  });
});

describe("agent chat page: answers", () => {
  it("shows the resolved line above the answer, a lead sentence and bullets, sources collapsed", async () => {
    const { el, say } = setup();
    await say("What did Octopus agree?");
    const agent = /** @type {HTMLElement} */ (el.querySelector(".agent-msg-agent"));
    const kids = [...agent.children].filter((c) => !c.classList.contains("agent-sr"));
    expect(kids[0].className).toContain("agent-resolved");
    expect(kids[0].textContent).toBe("Looked at: Octopus Consulting");
    expect(agent.querySelector(".agent-answer p")?.textContent).toBe(
      "They target cold-chain firms.",
    );
    expect([...agent.querySelectorAll(".agent-answer li")].map((li) => li.textContent)).toEqual([
      "Founder-led",
      "Price per site",
    ]);
    const toggle = /** @type {HTMLButtonElement} */ (agent.querySelector(".agent-sources-toggle"));
    expect(toggle.textContent).toBe("Sources (1)");
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    const list = /** @type {HTMLElement} */ (agent.querySelector(".agent-sources-list"));
    expect(list.hidden).toBe(true);
    toggle.click();
    expect(list.hidden).toBe(false);
    expect(list.querySelector(".agent-source-chip")?.textContent).toBe(
      "Pillar 1 · ICP refresh · 2026-11-11",
    );
  });

  it("resolvedLabel: Looked at / Compared / Across all clients / BeDeveloped internal", () => {
    expect(resolvedLabel({ mode: "client", orgs: [{ id: "a", name: "Octopus Consulting" }] })).toBe(
      "Looked at: Octopus Consulting",
    );
    expect(
      resolvedLabel({
        mode: "clients",
        orgs: [
          { id: "a", name: "Fosway" },
          { id: "b", name: "Inspiros" },
        ],
      }),
    ).toBe("Compared: Fosway, Inspiros");
    expect(resolvedLabel({ mode: "all", orgs: [] })).toBe("Across all clients");
    expect(resolvedLabel({ mode: "internal", orgs: [] })).toBe("BeDeveloped internal");
    expect(resolvedLabel(undefined)).toBe("");
  });

  it("answerBlocks: lead paragraph(s) then one bullet list", () => {
    expect(answerBlocks("Lead.\n\n- a\n- b\nAfter")).toEqual([
      { kind: "p", text: "Lead." },
      { kind: "ul", items: ["a", "b"] },
      { kind: "p", text: "After" },
    ]);
    expect(answerBlocks("Just one sentence.")).toEqual([{ kind: "p", text: "Just one sentence." }]);
  });

  it("the answer card arrives whole; its parts rise in one after another (no typewriter)", async () => {
    const { el, input, askBtn } = setup();
    input.value = "q";
    input.dispatchEvent(new Event("input"));
    askBtn.click();
    await flush();
    const agent = /** @type {HTMLElement} */ (el.querySelector(".agent-msg-agent"));
    // No timers advanced: every word is already there.
    expect(agent.querySelector(".agent-answer")?.textContent).toBe(
      "They target cold-chain firms.Founder-ledPrice per site",
    );
    expect(agent.querySelector(".agent-w, .agent-cursor")).toBeNull();
    expect(agent.classList.contains("is-pending")).toBe(false);
    const steps = [
      agent.querySelector(".agent-resolved"),
      agent.querySelector(".agent-lengths"),
      agent.querySelector(".agent-answer p"),
      agent.querySelector(".agent-answer ul"),
      agent.querySelector(".agent-msg-foot"),
    ];
    steps.forEach((node, i) => {
      expect(node?.classList.contains("agent-rise")).toBe(true);
      expect(node?.classList.contains(`agent-rise-${i}`)).toBe(true);
    });
  });

  it("an answer rises in once: redrawn (e.g. on the other surface) it is still", async () => {
    const { el, say, store } = setup();
    await say("q");
    expect(store.thread(STAFF).turns[0].revealed).toBe(true);
    const again = createAgentChat({ ask: vi.fn(), store, clipboard: null, reducedMotion: false });
    document.body.appendChild(again);
    again.update({});
    expect(again.querySelector(".agent-answer p")?.textContent).toBe(
      "They target cold-chain firms.",
    );
    expect(again.querySelector(".agent-rise")).toBeNull();
    expect(el.querySelector(".agent-rise")).toBeTruthy();
  });

  it("announces the whole answer once in a live region; the thread itself is not live", async () => {
    const { el, input, askBtn } = setup();
    const thread = /** @type {HTMLElement} */ (el.querySelector(".agent-thread"));
    expect(thread.getAttribute("role")).toBe("log");
    expect(thread.getAttribute("aria-live")).toBe("off");
    const live = /** @type {HTMLElement} */ (el.querySelector(".agent-announcer"));
    expect(live.getAttribute("aria-live")).toBe("polite");
    input.value = "q";
    input.dispatchEvent(new Event("input"));
    askBtn.click();
    await flush();
    // Announced in full, once, as a single message.
    expect(live.textContent).toBe(
      "Looked at: Octopus Consulting. They target cold-chain firms.\n- Founder-led\n- Price per site",
    );
  });

  it("shows an unanswered reply as text with the Not covered marker", async () => {
    const ask = vi.fn(async () =>
      reply("That hasn't been covered yet.", { answered: false, sources: [] }),
    );
    const { el, say } = setup({ ask });
    await say("TikTok?");
    const agent = /** @type {HTMLElement} */ (el.querySelector(".agent-msg-agent"));
    expect(agent.querySelector(".agent-answer li")).toBeNull();
    expect(agent.querySelector(".knowledge-answer-text")?.textContent).toBe(
      "That hasn't been covered yet.",
    );
    expect(agent.querySelector(".agent-not-covered")?.textContent).toMatch(/Not covered/);
    expect(agent.querySelector(".agent-sources-toggle")).toBeNull();
  });

  it("an unanswered question across all clients says so for every client", async () => {
    const ask = vi.fn(async () =>
      reply("Not covered.", { answered: false, sources: [], resolved: { mode: "all", orgs: [] } }),
    );
    const { el, say } = setup({ ask });
    await say("q");
    expect(el.querySelector(".agent-resolved")?.textContent).toBe("Across all clients");
    expect(el.querySelector(".agent-not-covered")?.textContent).toMatch(/any client's/);
  });

  it("renders answers as text, never HTML", async () => {
    const ask = vi.fn(async () => reply("<img src=x onerror=alert(1)>"));
    const { el, say } = setup({ ask });
    await say("q");
    expect(el.querySelector(".agent-answer img")).toBeNull();
    expect(el.querySelector(".agent-answer")?.textContent).toContain("<img");
  });
});

describe("agent chat page: one conversation", () => {
  it("a single staff thread: every question lands in it, whoever it names", async () => {
    const { store, say, el } = setup();
    await say("What did Octopus agree?");
    await say("Compare Fosway and Inspiros on pricing");
    expect(store.thread(STAFF).turns.map((/** @type {any} */ t) => t.question)).toEqual([
      "What did Octopus agree?",
      "Compare Fosway and Inspiros on pricing",
    ]);
    expect(el.querySelectorAll(".agent-turn")).toHaveLength(2);
  });

  it("starter pills ask straight away", async () => {
    const { el, ask } = setup();
    /** @type {HTMLButtonElement} */ (el.querySelector(".agent-starter")).click();
    await flush();
    expect(ask).toHaveBeenCalledWith({ question: STARTERS_STAFF[0], scope: "auto" });
  });

  it("each answer has a still Layers avatar; New conversation goes back to the empty state", async () => {
    const { el, say, clear, store } = setup();
    await say("one");
    await say("two");
    const avatars = el.querySelectorAll(".agent-row-agent > .agent-avatar");
    expect(avatars).toHaveLength(2);
    avatars.forEach((a) => {
      expect(a.querySelector("svg.agent-layers")).toBeTruthy();
      expect(a.classList.contains("is-thinking")).toBe(false);
    });
    expect(el.querySelector(".agent-hero")).toBeNull();
    expect(el.classList.contains("is-reading")).toBe(true);
    clear.click();
    expect(store.thread(STAFF).turns).toEqual([]);
    expect(store.thread(STAFF).contextOrgIds).toEqual([]);
    expect(el.querySelector(".agent-hero .agent-mark-hero")).toBeTruthy();
    expect(el.querySelector(".agent-turn")).toBeNull();
    expect(el.classList.contains("is-reading")).toBe(false);
  });

  it("shows an error inline and keeps the conversation", async () => {
    let fail = false;
    const ask = vi.fn(async () => {
      if (fail) throw new Error("The agent is busy.");
      return reply("ok");
    });
    const { el, say } = setup({ ask });
    await say("first");
    fail = true;
    await say("second");
    expect(el.querySelectorAll(".agent-turn")).toHaveLength(2);
    expect(el.querySelector(".agent-error")?.textContent).toBe("The agent is busy.");
    expect(el.querySelector(".agent-announcer")?.textContent).toBe("The agent is busy.");
  });

  it("disables send while waiting; shows the searching stage; New conversation waits", async () => {
    /** @type {(v: any) => void} */
    let resolve = () => {};
    const ask = vi.fn(() => new Promise((r) => (resolve = r)));
    const { el, input, askBtn, clear } = setup({ ask });
    input.value = "q";
    input.dispatchEvent(new Event("input"));
    askBtn.click();
    await flush();
    expect(askBtn.disabled).toBe(true);
    expect(askBtn.getAttribute("aria-label")).toBe("Searching…");
    expect(clear.disabled).toBe(true);
    expect(el.querySelector(".agent-stage")?.textContent).toMatch(/Searching/);
    resolve(reply("done"));
    await flush();
    await reveal();
    expect(el.querySelector(".agent-stage")).toBeNull();
    expect(clear.disabled).toBe(false);
  });

  it("thinking: the avatar's layers lift and two shimmering lines hold the answer's place", async () => {
    /** @type {(v: any) => void} */
    let resolve = () => {};
    const ask = vi.fn(() => new Promise((r) => (resolve = r)));
    const { el, input, askBtn } = setup({ ask });
    input.value = "q";
    input.dispatchEvent(new Event("input"));
    askBtn.click();
    await flush();
    const avatar = /** @type {HTMLElement} */ (
      el.querySelector(".agent-row-agent > .agent-avatar")
    );
    expect(avatar.classList.contains("is-thinking")).toBe(true);
    expect(avatar.getAttribute("aria-hidden")).toBe("true");
    expect(avatar.querySelector("g.agent-layer-top")).toBeTruthy();
    expect(avatar.querySelector("g.agent-layer-mid")).toBeTruthy();
    const msg = /** @type {HTMLElement} */ (el.querySelector(".agent-msg-agent"));
    expect(msg.classList.contains("is-pending")).toBe(true);
    const bars = [...msg.querySelectorAll(".agent-bars .agent-bar")];
    expect(bars).toHaveLength(2);
    bars.forEach((b) => expect(b.classList.contains("is-moving")).toBe(true));
    expect(msg.querySelector(".agent-bars")?.getAttribute("aria-hidden")).toBe("true");
    expect(el.querySelector("canvas")).toBeNull();
    resolve(reply("done"));
    await flush();
    expect(avatar.classList.contains("is-thinking")).toBe(false);
    expect(msg.classList.contains("is-pending")).toBe(false);
    expect(msg.querySelector(".agent-bar")).toBeNull();
  });

  it("Enter sends, Shift+Enter does not", async () => {
    const { ask, input } = setup();
    input.value = "q";
    input.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Enter", shiftKey: true }));
    await flush();
    expect(ask).not.toHaveBeenCalled();
    input.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Enter" }));
    await flush();
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it("update() keeps the element and the conversation", async () => {
    const { el, say } = setup();
    await say("kept");
    el.update({});
    expect(el.querySelector(".agent-msg-user .agent-msg-text")?.textContent).toBe("kept");
  });

  it("is accessible: labelled question box, 500-char cap, decorative marks", () => {
    const { el, input } = setup();
    expect(input.getAttribute("aria-label")).toBe("Your question");
    expect(input.getAttribute("maxlength")).toBe("500");
    el.querySelectorAll(".agent-mark").forEach((m) =>
      expect(m.getAttribute("aria-hidden")).toBe("true"),
    );
    el.querySelectorAll("svg.agent-layers").forEach((s) =>
      expect(s.getAttribute("aria-hidden")).toBe("true"),
    );
  });
});

describe("agent chat: reduced motion", () => {
  it("nothing lifts, shimmers, breathes or rises: the motion classes are never added", async () => {
    /** @type {(v: any) => void} */
    let resolve = () => {};
    const ask = vi.fn(() => new Promise((r) => (resolve = r)));
    const raf = vi.spyOn(window, "requestAnimationFrame");
    const { el, input, askBtn } = setup({ reducedMotion: true, ask });
    expect(el.classList.contains("is-still")).toBe(true);
    expect(el.querySelector(".agent-mark-hero")?.classList.contains("is-breathing")).toBe(false);
    input.value = "q";
    input.dispatchEvent(new Event("input"));
    askBtn.click();
    await flush();
    // Searching: the placeholder lines are there, but nothing moves.
    expect(el.querySelectorAll(".agent-bar")).toHaveLength(2);
    expect(el.querySelector(".agent-bar.is-moving")).toBeNull();
    expect(el.querySelector(".agent-avatar.is-thinking")).toBeNull();
    resolve(reply("They target cold-chain firms.\n- Founder-led\n- Price per site"));
    await flush();
    // No timers advanced: everything is already there, still.
    expect([...el.querySelectorAll(".agent-answer li")].map((li) => li.textContent)).toEqual([
      "Founder-led",
      "Price per site",
    ]);
    expect(el.querySelector(".agent-msg-foot")).toBeTruthy();
    expect(el.querySelector(".agent-rise")).toBeNull();
    expect(raf).not.toHaveBeenCalled();
    raf.mockRestore();
  });

  it("follows prefers-reduced-motion when not told otherwise", async () => {
    const mm = vi
      .spyOn(window, "matchMedia")
      .mockImplementation((q) => /** @type {*} */ ({ matches: q.includes("reduce"), media: q }));
    const store = createAgentStore();
    const el = createAgentChat({
      ask: vi.fn(async () => reply("Lead.")),
      store,
      clipboard: null,
    });
    document.body.replaceChildren(el);
    expect(el.classList.contains("is-still")).toBe(true);
    expect(el.querySelector(".agent-mark-hero")?.classList.contains("is-breathing")).toBe(false);
    mm.mockRestore();
  });
});

describe("agent chat page: answer lengths (17 Dec call)", () => {
  it("asks for small, medium and large at once; the switch shows each without asking again", async () => {
    const ask = vi.fn(async (/** @type {*} */ input) =>
      reply(
        input.length === "large"
          ? "Full picture.\n### Ideal client\n- **Size**: 50 to 500 staff"
          : input.length === "medium"
            ? "Medium answer.\n- One\n- Two"
            : "Short answer.",
      ),
    );
    const { el, say } = setup({ ask, allLengths: true });
    await say("What is the ICP?");
    expect(ask).toHaveBeenCalledTimes(3);
    expect(ask.mock.calls.map((c) => c[0].length).sort()).toEqual(
      ["large", "medium", undefined].sort(),
    );
    expect(ask.mock.calls.find((c) => c[0].length === "medium")?.[0]).toMatchObject({
      question: "What is the ICP?",
      scope: "auto",
    });
    const tabs = () =>
      /** @type {HTMLButtonElement[]} */ ([...el.querySelectorAll(".agent-length")]);
    expect(tabs().map((b) => b.textContent)).toEqual(["Small", "Medium", "Large"]);
    expect(tabs()[0].getAttribute("aria-pressed")).toBe("true");
    expect(el.querySelector(".agent-answer")?.textContent).toBe("Short answer.");

    tabs()[1].click();
    await flush();
    expect(el.querySelector(".agent-answer")?.textContent).toBe("Medium answer.OneTwo");
    expect(tabs()[1].getAttribute("aria-pressed")).toBe("true");

    tabs()[2].click();
    await flush();
    const answer = /** @type {HTMLElement} */ (el.querySelector(".agent-answer"));
    expect(answer.querySelector("h4")?.textContent).toBe("Ideal client");
    expect(answer.querySelector("li")?.textContent).toBe("Size: 50 to 500 staff");

    // Back to Small and Medium: all held, no new calls.
    tabs()[0].click();
    await flush();
    tabs()[1].click();
    await flush();
    expect(ask).toHaveBeenCalledTimes(3);
    expect(el.querySelector(".agent-answer")?.textContent).toBe("Medium answer.OneTwo");
  });

  it("a follow-up still sends the small answer as history", async () => {
    const ask = vi.fn(async (/** @type {*} */ input) =>
      reply(input.length ? "Long one." : "Short one."),
    );
    const { el, say } = setup({ ask, allLengths: true });
    await say("First?");
    /** @type {HTMLButtonElement} */ (el.querySelectorAll(".agent-length")[2]).click();
    await flush();
    await say("Second?");
    const smalls = ask.mock.calls.filter((c) => !c[0].length);
    const lastSmall = smalls[smalls.length - 1];
    expect(lastSmall?.[0].history).toEqual([{ question: "First?", answer: "Short one." }]);
  });
});

describe("agent chat page: lengths are admin only", () => {
  it("a client sees no length switch and only the small answer is asked for", async () => {
    const ask = vi.fn(async () => reply("Short."));
    const store = createAgentStore();
    const el = createChatCore({
      mode: "client",
      store,
      ask,
      clipboard: null,
      reducedMotion: false,
    });
    document.body.replaceChildren(el);
    const input = /** @type {HTMLTextAreaElement} */ (el.querySelector("textarea"));
    input.value = "q";
    input.dispatchEvent(new Event("input"));
    /** @type {HTMLButtonElement} */ (el.querySelector(".agent-ask")).click();
    await flush();
    expect(ask).toHaveBeenCalledTimes(1);
    expect(el.querySelector(".agent-lengths")).toBeNull();
  });
});
