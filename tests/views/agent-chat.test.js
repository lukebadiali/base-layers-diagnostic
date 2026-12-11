// tests/views/agent-chat.test.js
// @ts-check
// Agent chat page: one thread per client (plus All clients), follow-up
// history, answers with sources / Not covered, starters, clear, errors.
import { describe, it, expect, vi } from "vitest";
import {
  createAgentChat,
  historyFor,
  HISTORY_ANSWER_CHARS,
  STARTERS_ALL,
  STARTERS_CLIENT,
} from "../../src/views/agent-chat.js";
import { createAgentStore } from "../../src/views/agent-store.js";

const flush = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};
const ORGS = [
  { id: "org-nw", name: "Northwind Analytics" },
  { id: "org-bf", name: "Bluefin Legal" },
];

/** @param {string} answer @param {Record<string, any>} [over] */
const reply = (answer, over = {}) => ({
  answer,
  answered: true,
  hitCount: 4,
  model: "m",
  provider: "p",
  sources: [{ pillar: "1", sessionName: "ICP refresh", sessionDate: "2026-11-11" }],
  ...over,
});

/** @param {Record<string, any>} [over] */
function setup(over = {}) {
  const ask = over.ask ?? vi.fn(async () => reply("- Target cold-chain firms\n- Price per site"));
  const store = over.store ?? createAgentStore();
  const el = createAgentChat({ orgs: ORGS, activeOrgId: "org-nw", ask, store, ...over });
  document.body.replaceChildren(el);
  const input = /** @type {HTMLTextAreaElement} */ (el.querySelector("textarea"));
  const askBtn = /** @type {HTMLButtonElement} */ (el.querySelector(".agent-ask"));
  const client = /** @type {HTMLSelectElement} */ (el.querySelector("#agent-client"));
  const pillar = /** @type {HTMLSelectElement} */ (el.querySelector("#agent-pillar"));
  const clear = /** @type {HTMLButtonElement} */ (el.querySelector(".agent-clear"));
  const pick = (/** @type {string} */ v) => {
    client.value = v;
    client.dispatchEvent(new Event("change"));
  };
  const say = async (/** @type {string} */ q) => {
    input.value = q;
    input.dispatchEvent(new Event("input"));
    askBtn.click();
    await flush();
  };
  return { el, ask, store, input, askBtn, client, pillar, clear, pick, say };
}

describe("agent chat page", () => {
  it("defaults to the top-bar org and offers All clients", () => {
    const { client } = setup({ activeOrgId: "org-bf" });
    expect(client.value).toBe("org-bf");
    expect([...client.options].map((o) => o.textContent)).toEqual([
      "Northwind Analytics",
      "Bluefin Legal",
      "BeDeveloped (internal)",
      "All clients",
    ]);
  });

  it("asks the selected client by orgId and renders bullets with sources", async () => {
    const { el, ask, say, input } = setup();
    await say("  Who is our ideal customer?  ");
    expect(ask).toHaveBeenCalledWith({
      orgId: "org-nw",
      question: "Who is our ideal customer?",
      format: "bullets",
    });
    expect(input.value).toBe("");
    expect(el.querySelector(".agent-msg-user")?.textContent).toContain(
      "Who is our ideal customer?",
    );
    const agent = /** @type {HTMLElement} */ (el.querySelector(".agent-msg-agent"));
    expect([...agent.querySelectorAll(".agent-answer li")].map((li) => li.textContent)).toEqual([
      "Target cold-chain firms",
      "Price per site",
    ]);
    // Sources: collapsed to a "Sources (n)" pill, opening to chips.
    const toggle = /** @type {HTMLButtonElement} */ (agent.querySelector(".agent-sources-toggle"));
    expect(toggle.textContent).toBe("Sources (1)");
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    const list = /** @type {HTMLElement} */ (agent.querySelector(".agent-sources-list"));
    expect(list.hidden).toBe(true);
    toggle.click();
    expect(list.hidden).toBe(false);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect([...list.querySelectorAll(".agent-source-chip")].map((c) => c.textContent)).toEqual([
      "Pillar 1 · ICP refresh · 2026-11-11",
    ]);
  });

  it("All clients sends scope all with no orgId, no pillar, and names clients in sources", async () => {
    const ask = vi.fn(async () =>
      reply("- Northwind: founder-led firms", {
        sources: [
          { clientName: "Northwind Analytics", pillar: "1", sessionName: "ICP", sessionDate: "d1" },
        ],
      }),
    );
    const { el, pick, pillar, say } = setup({ ask });
    pillar.value = "3";
    pick("__all__");
    await say("Who do our clients target?");
    expect(ask).toHaveBeenCalledWith({
      scope: "all",
      question: "Who do our clients target?",
      format: "bullets",
    });
    expect(el.querySelector(".agent-source-chip")?.textContent).toBe(
      "Northwind Analytics · Pillar 1 · ICP · d1",
    );
  });

  it("passes the pillar filter for a single client", async () => {
    const { ask, pillar, say } = setup();
    pillar.value = "review";
    await say("What did the review say?");
    expect(ask).toHaveBeenCalledWith({
      orgId: "org-nw",
      question: "What did the review say?",
      pillar: "review",
      format: "bullets",
    });
  });

  it("shows an unanswered reply as text with the Not covered marker", async () => {
    const ask = vi.fn(async () =>
      reply("- That hasn't been covered yet.", { answered: false, sources: [] }),
    );
    const { el, say } = setup({ ask });
    await say("TikTok?");
    const agent = /** @type {HTMLElement} */ (el.querySelector(".agent-msg-agent"));
    expect(agent.querySelector(".agent-answer li")).toBeNull();
    expect(agent.querySelector(".knowledge-answer-text")?.textContent).toBe(
      "- That hasn't been covered yet.",
    );
    expect(agent.querySelector(".agent-not-covered")?.textContent).toMatch(
      /Not covered by this client's delivered material/,
    );
    expect(agent.querySelector(".agent-sources-toggle")).toBeNull();
  });

  it("renders answers as text, never HTML", async () => {
    const ask = vi.fn(async () => reply('<img src=x onerror="alert(1)">'));
    const { el, say } = setup({ ask });
    await say("q");
    expect(el.querySelector(".agent-thread img")).toBeNull();
    expect(el.querySelector(".knowledge-answer-text")?.textContent).toContain("<img");
  });

  it("sends the last 6 completed turns as history, oldest first, answers truncated", async () => {
    let n = 0;
    const long = "x".repeat(HISTORY_ANSWER_CHARS + 500);
    const ask = vi.fn(async (/** @type {*} */ _req) => reply(n++ === 0 ? long : `answer ${n - 1}`));
    const { say } = setup({ ask });
    for (let i = 0; i < 8; i++) await say(`q${i}`);
    expect(ask.mock.calls[0][0]).not.toHaveProperty("history");
    const second = /** @type {*} */ (ask.mock.calls[1][0]);
    expect(second.history).toEqual([{ question: "q0", answer: "x".repeat(HISTORY_ANSWER_CHARS) }]);
    const last = /** @type {*} */ (ask.mock.calls[7][0]);
    expect(last.history).toHaveLength(6);
    expect(last.history.map((/** @type {*} */ t) => t.question)).toEqual([
      "q1",
      "q2",
      "q3",
      "q4",
      "q5",
      "q6",
    ]);
    expect(last.history[5]).toEqual({ question: "q6", answer: "answer 6" });
  });

  it("historyFor leaves out failed and waiting turns", () => {
    expect(
      historyFor([
        { question: "a", scope: "client", status: "error", error: "x" },
        { question: "b", scope: "client", status: "done", result: reply("B") },
        { question: "c", scope: "client", status: "pending" },
      ]),
    ).toEqual([{ question: "b", answer: "B" }]);
  });

  it("keeps a separate thread per client, and history per thread", async () => {
    const { el, ask, pick, say } = setup();
    await say("About Northwind");
    pick("org-bf");
    expect(el.querySelector(".agent-msg-user")).toBeNull();
    await say("About Bluefin");
    expect(/** @type {*} */ (ask.mock.calls[1][0])).toEqual({
      orgId: "org-bf",
      question: "About Bluefin",
      format: "bullets",
    });
    pick("org-nw");
    const users = [...el.querySelectorAll(".agent-msg-user .agent-msg-text")].map(
      (n) => n.textContent,
    );
    expect(users).toEqual(["About Northwind"]);
  });

  it("starter chips ask immediately; All clients uses cross-client starters", async () => {
    const { el, ask, pick } = setup();
    const chips = () => [...el.querySelectorAll(".agent-starter")].map((b) => b.textContent);
    expect(chips()).toEqual(STARTERS_CLIENT);
    /** @type {HTMLButtonElement} */ (el.querySelector(".agent-starter")).click();
    await flush();
    expect(ask).toHaveBeenCalledWith({
      orgId: "org-nw",
      question: STARTERS_CLIENT[0],
      format: "bullets",
    });
    expect(el.querySelector(".agent-starter")).toBeNull();
    pick("__all__");
    expect(chips()).toEqual(STARTERS_ALL);
  });

  it("Clear conversation empties only the current thread", async () => {
    const { el, clear, pick, say } = setup();
    await say("one");
    pick("org-bf");
    await say("two");
    expect(clear.disabled).toBe(false);
    clear.click();
    expect(el.querySelector(".agent-msg-user")).toBeNull();
    expect(el.querySelector(".agent-starter")).toBeTruthy();
    pick("org-nw");
    expect(el.querySelector(".agent-msg-user .agent-msg-text")?.textContent).toBe("one");
  });

  it("shows an error inline and keeps the conversation", async () => {
    let n = 0;
    const ask = vi.fn(async (/** @type {*} */ _req) => {
      if (n++ === 1) throw new Error("The agent couldn't answer just now.");
      return reply("First answer");
    });
    const { el, say, askBtn } = setup({ ask });
    await say("first");
    await say("second");
    expect(el.querySelectorAll(".agent-msg-user")).toHaveLength(2);
    expect(el.querySelector(".agent-msg-agent .auth-error")?.textContent).toMatch(
      /couldn't answer/,
    );
    expect(el.textContent).toContain("First answer");
    expect(askBtn.classList.contains("is-loading")).toBe(false);
    await say("third");
    // The failed turn is not sent as history.
    expect(/** @type {*} */ (ask.mock.calls[2][0]).history).toEqual([
      { question: "first", answer: "First answer" },
    ]);
  });

  it("disables Ask while waiting and an in-flight answer lands in its own thread", async () => {
    /** @type {(v: *) => void} */
    let finish = () => {};
    const ask = vi.fn(() => new Promise((r) => (finish = r)));
    const { el, askBtn, input, pick } = setup({ ask });
    input.value = "slow one";
    input.dispatchEvent(new Event("input"));
    askBtn.click();
    await flush();
    expect(askBtn.disabled).toBe(true);
    expect(askBtn.getAttribute("aria-label")).toBe("Thinking…");
    expect(el.querySelector(".agent-typing")).toBeTruthy();
    pick("org-bf");
    expect(askBtn.getAttribute("aria-label")).toBe("Send");
    input.value = "other";
    input.dispatchEvent(new Event("input"));
    expect(askBtn.disabled).toBe(false);
    finish(reply("Late answer"));
    await flush();
    expect(el.textContent).not.toContain("Late answer");
    pick("org-nw");
    expect(el.textContent).toContain("Late answer");
  });

  it("Enter sends, Shift+Enter does not", async () => {
    const { ask, input } = setup();
    input.value = "line one";
    input.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Enter", shiftKey: true }));
    await flush();
    expect(ask).not.toHaveBeenCalled();
    input.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Enter", cancelable: true }));
    await flush();
    expect(ask).toHaveBeenCalledWith({ orgId: "org-nw", question: "line one", format: "bullets" });
  });

  it("update() keeps the element and conversation, follows the top bar", async () => {
    const { el, say, client } = setup();
    await say("kept");
    const chat = /** @type {*} */ (el);
    chat.update({ orgs: [...ORGS, { id: "org-new", name: "New Co" }], activeOrgId: "org-nw" });
    expect(el.querySelector(".agent-msg-user .agent-msg-text")?.textContent).toBe("kept");
    chat.update({ orgs: [...ORGS, { id: "org-new", name: "New Co" }], activeOrgId: "org-new" });
    expect(client.value).toBe("org-new");
    chat.update({ orgs: [...ORGS, { id: "org-new", name: "New Co" }], activeOrgId: "org-nw" });
    expect(el.querySelector(".agent-msg-user .agent-msg-text")?.textContent).toBe("kept");
  });

  it("is accessible: live thread and labelled controls, 500-char cap", () => {
    const { el, input } = setup();
    expect(el.querySelector(".agent-thread")?.getAttribute("aria-live")).toBe("polite");
    expect(input.getAttribute("aria-label")).toBe("Your question");
    expect(input.getAttribute("maxlength")).toBe("500");
    expect(el.querySelector('label[for="agent-client"]')).toBeTruthy();
    expect(el.querySelector('label[for="agent-pillar"]')).toBeTruthy();
  });
});

describe("agent chat: format, internal workspace and help (scope gaps)", () => {
  it("sends the chosen answer format", async () => {
    const { el, ask, say } = setup();
    const format = /** @type {HTMLSelectElement} */ (el.querySelector("#agent-format"));
    expect([...format.options].map((o) => o.textContent)).toEqual(["Bullets", "Short"]);
    expect(format.value).toBe("bullets");
    format.value = "short";
    await say("Who is our ideal customer?");
    expect(ask).toHaveBeenCalledWith({
      orgId: "org-nw",
      question: "Who is our ideal customer?",
      format: "short",
    });
  });

  it("renders a Short answer as a paragraph", async () => {
    const ask = vi.fn(async () => reply("Cold-chain logistics firms with 50 to 500 staff."));
    const { el, say } = setup({ ask });
    await say("Who?");
    const agent = /** @type {HTMLElement} */ (el.querySelector(".agent-msg-agent"));
    expect(agent.querySelector(".agent-answer li")).toBeNull();
    expect(agent.querySelector(".knowledge-answer-text")?.textContent).toMatch(/Cold-chain/);
  });

  it("asks the internal workspace by its reserved orgId, in its own thread", async () => {
    const { el, ask, pick, say } = setup();
    pick("_bedeveloped_internal");
    expect(el.querySelector(".agent-empty")?.textContent).toMatch(
      /BeDeveloped's own delivery material/,
    );
    await say("What does our framework say about discovery?");
    expect(ask).toHaveBeenCalledWith({
      orgId: "_bedeveloped_internal",
      question: "What does our framework say about discovery?",
      format: "bullets",
    });
    pick("org-nw");
    expect(el.querySelector(".agent-msg-user")).toBeNull();
  });

  it("has a ? button for the admin guide and cheat sheet", () => {
    const { el } = setup();
    expect(el.querySelector(".help-btn")?.getAttribute("aria-label")).toBe(
      "Help: client knowledge agent",
    );
  });
});
