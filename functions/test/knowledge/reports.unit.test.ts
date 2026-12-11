// Weekly usage report (scope gaps, section 6): the run behind the scheduled
// knowledgeWeeklyReport, the email it queues for the Trigger Email extension,
// and the knowledgeAdmin report actions.

import { beforeEach, describe, expect, it } from "vitest";
import { CONFIG_COLLECTION } from "../../src/knowledge/config";
import { handleAdmin, type Caller } from "../../src/knowledge/handlers";
import { QUERIES_COLLECTION } from "../../src/knowledge/logs";
import { buildWeeklyEmail, previousWeek, runWeeklyReport, topQuestions } from "../../src/knowledge/reports";
import { INTERNAL_ORG_ID, MAIL_COLLECTION, RECORDS_COLLECTION, REPORTS_COLLECTION } from "../../src/knowledge/types";
import { buildUsageReport } from "../../src/knowledge/usage";
import { FakeFirestore, hashingEmbedder } from "./fakes";

const admin: Caller = { uid: "u-admin", role: "admin" };
const internal: Caller = { uid: "u-int", role: "internal" };
const client: Caller = { uid: "u-c", role: "client", orgId: "org-nw" };

// Monday 16 Nov 2026, 08:00 London (GMT).
const MONDAY = new Date(Date.UTC(2026, 10, 16, 8, 0, 0));

let fake: FakeFirestore;
const admin$ = (who: Caller, data: unknown) =>
  handleAdmin({ db: fake.asFirestore(), embedder: hashingEmbedder(), now: () => MONDAY }, who, data);

function ask(orgId: string, role: string, question: string, askedAt: string, answered = true) {
  fake.col(QUERIES_COLLECTION).set(`q${fake.col(QUERIES_COLLECTION).size}`, {
    orgId,
    uid: `u-${orgId}`,
    role,
    question,
    pillar: null,
    answered,
    latencyMs: 100,
    askedAt,
  });
}

beforeEach(() => {
  fake = new FakeFirestore();
  fake.col("orgs").set("org-nw", { name: "Northwind <Analytics>" });
  fake.col("orgs").set("org-bf", { name: "Bluefin Legal" });
  fake.col("orgs").set("org-q", { name: "Quiet Ltd" });
  for (const o of ["org-nw", "org-bf", "org-q", INTERNAL_ORG_ID]) {
    fake.col(RECORDS_COLLECTION).set(`${o}__1`, { orgId: o, status: "current", pillar: "1" });
  }
  fake.col(CONFIG_COLLECTION).set("access", { clientAccess: true });
  for (let i = 0; i < 6; i++) ask("org-nw", "client", i % 2 ? "Who is our ICP?" : "who is  our icp?", `2026-11-1${i % 6}T10:00:00.000Z`);
  ask("org-bf", "client", "What did we <b>agree</b>?", "2026-11-12T10:00:00.000Z", false);
  ask(INTERNAL_ORG_ID, "admin", "Internal playbook?", "2026-11-12T11:00:00.000Z");
  ask("org-nw", "client", "Outside the week", "2026-11-16T09:00:00.000Z");
});

describe("previousWeek", () => {
  it("covers Monday to Sunday of the week before a Monday run", () => {
    expect(previousWeek(MONDAY)).toEqual({ from: "2026-11-09", to: "2026-11-15" });
  });
});

describe("runWeeklyReport", () => {
  it("stores the report and sends nothing while the email is off", async () => {
    const r = await runWeeklyReport(fake.asFirestore(), MONDAY);
    expect(r).toMatchObject({ id: "2026-11-09", emailedTo: [], skipped: false });
    const stored = fake.col(REPORTS_COLLECTION).get("2026-11-09")!;
    expect(stored).toMatchObject({ from: "2026-11-09", to: "2026-11-15", emailedTo: [] });
    const report = stored.report as ReturnType<typeof buildUsageReport>;
    expect(report.totals.clientQuestions).toBe(7);
    expect(report.totals.staffQuestions).toBe(1);
    expect(report.clients.find((c) => c.orgId === "org-nw")?.flag).toBe("heavy");
    expect(report.clients.find((c) => c.orgId === "org-q")?.flag).toBe("unused");
    // The internal workspace is never flagged as an unused client.
    expect(report.clients.find((c) => c.orgId === INTERNAL_ORG_ID)).toMatchObject({ name: "BeDeveloped (internal)", flag: "" });
    expect(fake.col(MAIL_COLLECTION).size).toBe(0);
  });

  it("queues one Trigger Email message when switched on, and never twice for the same week", async () => {
    await admin$(admin, { action: "setReportSettings", weeklyEmail: true, recipients: [" Luke@BeDeveloped.com ", "luke@bedeveloped.com", "g@b.co"] });
    const r = await runWeeklyReport(fake.asFirestore(), MONDAY);
    expect(r.emailedTo).toEqual(["luke@bedeveloped.com", "g@b.co"]);
    const [mail] = [...fake.col(MAIL_COLLECTION).values()];
    expect(mail.to).toEqual(["luke@bedeveloped.com", "g@b.co"]);
    const message = mail.message as { subject: string; text: string; html: string };
    expect(message.subject).toBe("Base Layers agent usage: 2026-11-09 to 2026-11-15");
    expect(message.text).toMatch(/Clients not using the agent:\n- Quiet Ltd/);
    expect(message.text).toMatch(/Clients using it heavily:\n- Northwind <Analytics> \(6 questions\)/);
    expect(message.text).toMatch(/Top client questions:\n- (Who|who) is our ICP\? \(asked 6 times\)/);
    expect(message.text).toContain("https://baselayers.bedeveloped.com/");
    // User text is escaped in the HTML part.
    expect(message.html).toContain("Northwind &lt;Analytics&gt;");
    expect(message.html).toContain("What did we &lt;b&gt;agree&lt;/b&gt;?");
    expect(message.html).not.toContain("<b>agree");
    expect(fake.col(REPORTS_COLLECTION).get("2026-11-09")!.emailedTo).toEqual(["luke@bedeveloped.com", "g@b.co"]);

    const again = await runWeeklyReport(fake.asFirestore(), MONDAY);
    expect(again.skipped).toBe(true);
    expect(fake.col(MAIL_COLLECTION).size).toBe(1);
  });

  it("says when clients have no access yet", () => {
    const report = buildUsageReport({
      from: "2026-11-09",
      to: "2026-11-15",
      generatedAt: "x",
      clientAccess: false,
      orgs: [],
      knowledge: new Map(),
      users: new Map(),
      queries: [],
      uploads: [],
      truncated: false,
    });
    expect(buildWeeklyEmail(report).text).toContain("Clients do not have access to the agent yet.");
    expect(topQuestions(report)).toEqual([]);
  });
});

describe("knowledgeAdmin report actions", () => {
  it("settings: admin writes (validated, at most 20 emails), staff read", async () => {
    expect(await admin$(internal, { action: "getReportSettings" })).toEqual({ weeklyEmail: false, recipients: [] });
    await expect(admin$(admin, { action: "setReportSettings", weeklyEmail: true, recipients: ["not an email"] })).rejects.toMatchObject({
      code: "invalid-argument",
    });
    const many = Array.from({ length: 21 }, (_, i) => `p${i}@x.co`);
    await expect(admin$(admin, { action: "setReportSettings", weeklyEmail: true, recipients: many })).rejects.toMatchObject({
      code: "invalid-argument",
    });
    await expect(admin$(internal, { action: "setReportSettings", weeklyEmail: true, recipients: [] })).rejects.toMatchObject({
      code: "permission-denied",
    });
    await admin$(admin, { action: "setReportSettings", weeklyEmail: true, recipients: ["a@b.co"] });
    expect(await admin$(internal, { action: "getReportSettings" })).toEqual({ weeklyEmail: true, recipients: ["a@b.co"] });
    await expect(admin$(client, { action: "getReportSettings" })).rejects.toMatchObject({ code: "permission-denied" });
  });

  it("lists stored weeks newest first with totals, and returns one in full", async () => {
    await runWeeklyReport(fake.asFirestore(), new Date(Date.UTC(2026, 10, 9, 8)));
    await runWeeklyReport(fake.asFirestore(), MONDAY);
    const { reports } = (await admin$(internal, { action: "listWeeklyReports", limit: 5 })) as {
      reports: Array<{ id: string; totals: { clientQuestions: number } | null }>;
    };
    expect(reports.map((r) => r.id)).toEqual(["2026-11-09", "2026-11-02"]);
    expect(reports[0].totals?.clientQuestions).toBe(7);
    const one = (await admin$(internal, { action: "getWeeklyReport", id: "2026-11-09" })) as { report: { from: string } };
    expect(one.report.from).toBe("2026-11-09");
    await expect(admin$(internal, { action: "getWeeklyReport", id: "2020-01-06" })).rejects.toMatchObject({ code: "not-found" });
  });
});
