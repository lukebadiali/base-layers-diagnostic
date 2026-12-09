// tests/views/knowledge-usage.test.js
// @ts-check
// Agent usage report on the Admin page: the date presets, range checks, the
// rendered report and its flags, and CSV output that cannot run formulas.
import { describe, it, expect, vi } from "vitest";
import {
  clientsCsv,
  createKnowledgeUsageReport,
  presetRange,
  questionsCsv,
  rangeProblem,
  toCsv,
} from "../../src/views/knowledge-usage.js";

const flush = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};

/** @returns {import("../../src/views/knowledge-usage.js").UsageReport} */
function report() {
  return {
    from: "2026-11-01",
    to: "2026-11-30",
    days: 30,
    generatedAt: "2026-12-01T09:00:00.000Z",
    clientAccess: true,
    heavyThreshold: 22,
    totals: {
      clientQuestions: 25,
      staffQuestions: 3,
      clientUsers: 2,
      activeClients: 1,
      clientsWithKnowledge: 2,
      unusedClients: 1,
      heavyClients: 1,
      unanswered: 1,
      errors: 0,
      answerRate: 0.96,
      avgLatencyMs: 2100,
      uploads: 2,
      failedUploads: 1,
    },
    clients: [
      {
        orgId: "org-nw",
        name: "Northwind Analytics",
        knowledge: "current",
        questions: 25,
        users: 2,
        unanswered: 1,
        errors: 0,
        lastAskedAt: "2026-11-29T10:00:00.000Z",
        byPillar: { any: 25 },
        staffQuestions: 3,
        uploads: 1,
        failedUploads: 0,
        flag: "heavy",
      },
      {
        orgId: "org-bf",
        name: "Bluefin Legal",
        knowledge: "current",
        questions: 0,
        users: 0,
        unanswered: 0,
        errors: 0,
        lastAskedAt: "",
        byPillar: {},
        staffQuestions: 0,
        uploads: 1,
        failedUploads: 1,
        flag: "unused",
      },
    ],
    weeks: [{ weekStart: "2026-11-23", clientQuestions: 25, staffQuestions: 3 }],
    topPillars: [{ pillar: "1", questions: 25 }],
    unansweredQuestions: [
      {
        askedAt: "2026-11-20T10:00:00.000Z",
        client: "Northwind Analytics",
        user: "Jo Bloggs",
        role: "client",
        question: "What's our social media plan?",
        pillar: "",
        answered: false,
        error: false,
      },
    ],
    questions: [
      {
        askedAt: "2026-11-29T10:00:00.000Z",
        client: "Northwind Analytics",
        user: "Jo Bloggs",
        role: "client",
        question: '=HYPERLINK("x")',
        pillar: "1",
        answered: true,
        error: false,
      },
    ],
    truncated: false,
  };
}

describe("presetRange", () => {
  const now = new Date(2026, 11, 3, 14, 0); // 3 Dec 2026, local
  it("last 30 days ends today", () => {
    expect(presetRange("last30", now)).toEqual({ from: "2026-11-04", to: "2026-12-03" });
  });
  it("last calendar month is the whole previous month, across a year end too", () => {
    expect(presetRange("lastMonth", now)).toEqual({ from: "2026-11-01", to: "2026-11-30" });
    expect(presetRange("lastMonth", new Date(2027, 0, 15))).toEqual({
      from: "2026-12-01",
      to: "2026-12-31",
    });
  });
});

describe("rangeProblem", () => {
  it("accepts a valid range and rejects bad ones", () => {
    expect(rangeProblem("2026-11-01", "2026-11-30")).toBeNull();
    expect(rangeProblem("", "2026-11-30")).toMatch(/Choose/);
    expect(rangeProblem("2026-11-30", "2026-11-01")).toMatch(/on or before/);
    expect(rangeProblem("2025-01-01", "2026-11-30")).toMatch(/366/);
  });
});

describe("CSV", () => {
  it("quotes commas and quotes, and defuses formulas", () => {
    expect(toCsv([["a,b", 'say "hi"', "=1+1", "-2", "@x", "plain"]])).toBe(
      '"a,b","say ""hi""",\'=1+1,\'-2,\'@x,plain\r\n',
    );
  });
  it("writes one row per client and per question", () => {
    const r = report();
    const clients = clientsCsv(r).trim().split("\r\n");
    expect(clients).toHaveLength(3);
    expect(clients[1]).toContain("Northwind Analytics,25,2,1,0");
    expect(clients[2]).toMatch(/Not using it$/);
    const qs = questionsCsv(r).trim().split("\r\n");
    expect(qs[1]).toContain("Pillar 1,Yes");
    expect(qs[1]).toContain(`"'=HYPERLINK(""x"")"`);
  });
});

describe("createKnowledgeUsageReport", () => {
  it("defaults to the last 30 days and asks the server for that range", async () => {
    const getReport = vi.fn(async () => report());
    const el = createKnowledgeUsageReport({ getReport, now: () => new Date(2026, 11, 3) });
    const [from, to] = /** @type {HTMLInputElement[]} */ ([
      ...el.querySelectorAll('input[type="date"]'),
    ]);
    expect([from.value, to.value]).toEqual(["2026-11-04", "2026-12-03"]);
    /** @type {HTMLButtonElement} */ (el.querySelector("button")).click();
    await flush();
    expect(getReport).toHaveBeenCalledWith({ from: "2026-11-04", to: "2026-12-03" });
  });

  it("switches to last calendar month, and to custom when a date is edited", () => {
    const el = createKnowledgeUsageReport({ getReport: vi.fn(), now: () => new Date(2026, 11, 3) });
    const preset = /** @type {HTMLSelectElement} */ (el.querySelector("select"));
    const [from, to] = /** @type {HTMLInputElement[]} */ ([
      ...el.querySelectorAll('input[type="date"]'),
    ]);
    preset.value = "lastMonth";
    preset.dispatchEvent(new Event("change"));
    expect([from.value, to.value]).toEqual(["2026-11-01", "2026-11-30"]);
    from.value = "2026-10-01";
    from.dispatchEvent(new Event("input"));
    expect(preset.value).toBe("custom");
  });

  it("refuses a backwards range without calling the server", async () => {
    const getReport = vi.fn();
    const el = createKnowledgeUsageReport({ getReport });
    const [from, to] = /** @type {HTMLInputElement[]} */ ([
      ...el.querySelectorAll('input[type="date"]'),
    ]);
    from.value = "2026-11-30";
    to.value = "2026-11-01";
    /** @type {HTMLButtonElement} */ (el.querySelector("button")).click();
    await flush();
    expect(getReport).not.toHaveBeenCalled();
    expect(el.textContent).toContain("on or before");
  });

  it("renders totals, flags, tables and CSV downloads", async () => {
    const download = vi.fn();
    const el = createKnowledgeUsageReport({ getReport: async () => report(), download });
    /** @type {HTMLButtonElement} */ (el.querySelector("button")).click();
    await flush();
    const text = el.textContent ?? "";
    expect(text).toContain("Usage report: 1 Nov 2026 to 30 Nov 2026 (30 days)");
    expect(text).toContain("1 of 2");
    expect(text).toContain("96%");
    expect(text).toContain("Not using it Bluefin Legal");
    expect(text).toContain("Heavy use Northwind Analytics (25)");
    expect(text).toContain("What's our social media plan?");
    // The question is shown as text, never as markup.
    expect(el.querySelector("a")).toBeNull();
    const buttons = [...el.querySelectorAll("button")].filter(
      (b) => b.textContent === "Download CSV",
    );
    expect(buttons).toHaveLength(2);
    buttons[0].click();
    buttons[1].click();
    expect(download.mock.calls.map((c) => c[0])).toEqual([
      "agent-usage_2026-11-01_to_2026-11-30_clients.csv",
      "agent-usage_2026-11-01_to_2026-11-30_questions.csv",
    ]);
  });

  it("says when client access is off, and shows a server error", async () => {
    const off = createKnowledgeUsageReport({
      getReport: async () => ({ ...report(), clientAccess: false }),
    });
    /** @type {HTMLButtonElement} */ (off.querySelector("button")).click();
    await flush();
    expect(off.textContent).toContain("Client access to the agent is still switched off");

    const failing = createKnowledgeUsageReport({
      getReport: async () => {
        throw new Error("Staff only");
      },
    });
    /** @type {HTMLButtonElement} */ (failing.querySelector("button")).click();
    await flush();
    expect(failing.textContent).toContain("Couldn't create the report. Staff only");
  });
});
