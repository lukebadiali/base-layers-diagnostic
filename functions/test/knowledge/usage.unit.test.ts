// Usage report (requirement 11): counts over a date range, client vs staff
// questions kept apart, never-used and heavy-use flags, and the callable's
// access and range checks.

import { beforeEach, describe, expect, it } from "vitest";
import { handleUsageReport, type Caller } from "../../src/knowledge/handlers";
import { ALL_CLIENTS_ORG, QUERIES_COLLECTION, UPLOADS_COLLECTION } from "../../src/knowledge/logs";
import { RECORDS_COLLECTION } from "../../src/knowledge/types";
import { buildUsageReport, daysBetween, isoBounds, type QueryRow } from "../../src/knowledge/usage";
import { FakeFirestore } from "./fakes";

const q = (over: Partial<QueryRow>): QueryRow => ({
  askedAt: "2026-11-10T10:00:00.000Z",
  orgId: "org-nw",
  uid: "u-nw",
  role: "client",
  question: "What did we agree on pricing?",
  pillar: null,
  answered: true,
  latencyMs: 2000,
  ...over,
});

const base = {
  from: "2026-11-01",
  to: "2026-11-30",
  generatedAt: "2026-12-01T09:00:00.000Z",
  clientAccess: true,
  orgs: [
    { id: "org-nw", name: "Northwind Analytics" },
    { id: "org-bf", name: "Bluefin Legal" },
    { id: "org-new", name: "New Client Ltd" },
  ],
  knowledge: new Map<string, "current" | "archived">([
    ["org-nw", "current"],
    ["org-bf", "current"],
  ]),
  users: new Map([
    ["u-nw", { name: "Jo Bloggs", email: "jo@nw.example" }],
    ["u-luke", { name: "Luke Badiali", email: "luke@bd.example" }],
  ]),
  uploads: [],
  truncated: false,
};

describe("buildUsageReport", () => {
  it("counts client questions apart from staff testing", () => {
    const r = buildUsageReport({
      ...base,
      queries: [
        q({}),
        q({ askedAt: "2026-11-12T10:00:00.000Z", answered: false, pillar: "1" }),
        q({ uid: "u-luke", role: "admin" }),
        q({ orgId: ALL_CLIENTS_ORG, uid: "u-luke", role: "internal" }),
      ],
    });
    expect(r.totals.clientQuestions).toBe(2);
    expect(r.totals.staffQuestions).toBe(2);
    expect(r.totals.unanswered).toBe(1);
    expect(r.totals.answerRate).toBe(0.5);
    const nw = r.clients.find((c) => c.orgId === "org-nw")!;
    expect(nw).toMatchObject({
      questions: 2,
      staffQuestions: 1,
      users: 1,
      unanswered: 1,
      lastAskedAt: "2026-11-12T10:00:00.000Z",
    });
    expect(nw.byPillar).toEqual({ any: 1, "1": 1 });
    expect(r.unansweredQuestions.map((x) => [x.client, x.user])).toEqual([
      ["Northwind Analytics", "Jo Bloggs"],
    ]);
    expect(r.questions[0].askedAt).toBe("2026-11-12T10:00:00.000Z");
  });

  it("flags a client with live material and no questions as unused, and a frequent asker as heavy", () => {
    // 30 days: heavy from ceil(5 * 30 / 7) = 22 questions.
    const many = Array.from({ length: 22 }, (_, i) =>
      q({ askedAt: `2026-11-${String(1 + (i % 28)).padStart(2, "0")}T09:00:00.000Z` }),
    );
    const r = buildUsageReport({ ...base, queries: many });
    expect(r.heavyThreshold).toBe(22);
    expect(r.clients.find((c) => c.orgId === "org-nw")!.flag).toBe("heavy");
    expect(r.clients.find((c) => c.orgId === "org-bf")!.flag).toBe("unused");
    // No uploaded material: not a client of the agent yet, so not listed or flagged.
    expect(r.clients.some((c) => c.orgId === "org-new")).toBe(false);
    expect(r.totals).toMatchObject({
      heavyClients: 1,
      unusedClients: 1,
      clientsWithKnowledge: 2,
      activeClients: 1,
    });
  });

  it("does not call an archived client unused", () => {
    const r = buildUsageReport({
      ...base,
      knowledge: new Map([["org-nw", "archived"]]),
      queries: [],
    });
    expect(r.clients.find((c) => c.orgId === "org-nw")!.flag).toBe("");
  });

  it("groups by week and counts errors apart from unanswered", () => {
    const r = buildUsageReport({
      ...base,
      queries: [
        q({ askedAt: "2026-11-02T10:00:00.000Z" }), // Monday 2 Nov
        q({ askedAt: "2026-11-08T10:00:00.000Z", answered: false, error: "upstream 503" }), // Sunday, same week
        q({ askedAt: "2026-11-09T10:00:00.000Z" }),
      ],
      uploads: [
        { orgId: "org-nw", status: "succeeded", startedAt: "2026-11-03T10:00:00.000Z" },
        { orgId: "org-bf", status: "failed", startedAt: "2026-11-04T10:00:00.000Z" },
      ],
    });
    expect(r.weeks).toEqual([
      { weekStart: "2026-11-02", clientQuestions: 2, staffQuestions: 0 },
      { weekStart: "2026-11-09", clientQuestions: 1, staffQuestions: 0 },
    ]);
    expect(r.totals).toMatchObject({ errors: 1, unanswered: 0, uploads: 2, failedUploads: 1 });
    expect(r.unansweredQuestions).toHaveLength(0);
  });

  it("works out whole-day ranges", () => {
    expect(daysBetween("2026-11-01", "2026-11-30")).toBe(30);
    expect(daysBetween("2026-11-05", "2026-11-05")).toBe(1);
    expect(isoBounds("2026-11-01", "2026-11-30")).toEqual({
      start: "2026-11-01T00:00:00.000Z",
      end: "2026-12-01T00:00:00.000Z",
    });
  });
});

describe("handleUsageReport", () => {
  let fake: FakeFirestore;
  const admin: Caller = { uid: "u-luke", role: "admin" };
  const client: Caller = { uid: "u-nw", role: "client", orgId: "org-nw" };
  const deps = () => ({ db: fake.asFirestore(), now: () => new Date("2026-12-01T09:00:00Z") });

  beforeEach(() => {
    fake = new FakeFirestore();
    fake.col("orgs").set("org-nw", { name: "Northwind Analytics" });
    fake.col("orgs").set("org-gone", { name: "Gone Ltd", deletedAt: "2026-10-01" });
    fake.col(RECORDS_COLLECTION).set("org-nw__1", { orgId: "org-nw", status: "current" });
    fake.col("users").set("u-nw", { name: "Jo Bloggs", email: "jo@nw.example" });
    const log = fake.col(QUERIES_COLLECTION);
    log.set("a", { ...q({}), askedAt: "2026-10-31T23:59:59.000Z" }); // before the range
    log.set("b", { ...q({}), askedAt: "2026-11-01T00:00:00.000Z" });
    log.set("c", { ...q({}), askedAt: "2026-11-30T23:59:59.000Z" });
    log.set("d", { ...q({}), askedAt: "2026-12-01T00:00:00.000Z" }); // after the range
    fake
      .col(UPLOADS_COLLECTION)
      .set("u1", { orgId: "org-nw", status: "succeeded", startedAt: "2026-11-15T10:00:00.000Z" });
  });

  it("reads only the chosen days, and leaves deleted clients out", async () => {
    const r = await handleUsageReport(deps(), admin, { from: "2026-11-01", to: "2026-11-30" });
    expect(r.totals.clientQuestions).toBe(2);
    expect(r.totals.uploads).toBe(1);
    expect(r.clientAccess).toBe(false);
    expect(r.clients.map((c) => c.name)).toEqual(["Northwind Analytics"]);
    expect(r.generatedAt).toBe("2026-12-01T09:00:00.000Z");
  });

  it("is staff only", async () => {
    await expect(
      handleUsageReport(deps(), client, { from: "2026-11-01", to: "2026-11-30" }),
    ).rejects.toThrow(/staff only/i);
    await expect(
      handleUsageReport(deps(), null, { from: "2026-11-01", to: "2026-11-30" }),
    ).rejects.toThrow(/sign in/i);
  });

  it("rejects bad ranges", async () => {
    await expect(
      handleUsageReport(deps(), admin, { from: "2026-11-30", to: "2026-11-01" }),
    ).rejects.toThrow(/on or before/);
    await expect(
      handleUsageReport(deps(), admin, { from: "2025-01-01", to: "2026-11-30" }),
    ).rejects.toThrow(/at most 366/);
    await expect(
      handleUsageReport(deps(), admin, { from: "2026-02-30", to: "2026-03-01" }),
    ).rejects.toThrow(/real date/);
    await expect(
      handleUsageReport(deps(), admin, { from: "1/11/2026", to: "2026-11-30" }),
    ).rejects.toThrow();
  });
});
