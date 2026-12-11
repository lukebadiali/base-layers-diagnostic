// Weekly usage report (requirement 11) and its email.
//
// knowledgeWeeklyReport (scheduled, Mondays 08:00 Europe/London) builds the
// previous 7 days' report with usage.ts and stores it as
// knowledgeReports/{from} { from, to, report, createdAt, emailedTo }. If
// knowledgeConfig/reports { weeklyEmail: true, recipients } is set, it queues
// one email in the Firebase "Trigger Email" extension format:
//   mail/{auto} { to: string[], message: { subject, text, html } }
// Both collections are server-only (no rules match). Nothing is emailed until
// the extension is installed and an admin switches the email on.

import { FieldValue, type Firestore } from "firebase-admin/firestore";
import { readClientAccess, CONFIG_COLLECTION } from "./config";
import { loadUsageReport, type UsageReport } from "./usage";
import { MAIL_COLLECTION, REPORTS_COLLECTION } from "./types";

export const APP_URL = "https://baselayers.bedeveloped.com";
export const MAX_RECIPIENTS = 20;
/** Questions kept in a stored report (a Firestore document is at most 1 MiB). */
export const STORED_QUESTIONS = 300;
export const TOP_QUESTIONS = 10;

export interface ReportSettings {
  weeklyEmail: boolean;
  recipients: string[];
}

export async function readReportSettings(db: Firestore): Promise<ReportSettings> {
  const snap = await db.collection(CONFIG_COLLECTION).doc("reports").get();
  const recipients = snap.exists ? (snap.get("recipients") as unknown) : undefined;
  return {
    weeklyEmail: snap.exists && snap.get("weeklyEmail") === true,
    recipients: Array.isArray(recipients) ? recipients.filter((r): r is string => typeof r === "string").slice(0, MAX_RECIPIENTS) : [],
  };
}

export async function writeReportSettings(
  db: Firestore,
  settings: ReportSettings,
  by: string,
  now: string,
): Promise<ReportSettings> {
  const recipients = [...new Set(settings.recipients.map((r) => r.trim().toLowerCase()))].slice(0, MAX_RECIPIENTS);
  const clean = { weeklyEmail: settings.weeklyEmail, recipients };
  await db.collection(CONFIG_COLLECTION).doc("reports").set({ ...clean, updatedBy: by, updatedAt: now });
  return clean;
}

const DAY_MS = 86_400_000;
const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** The 7 whole days before `now` (UTC dates): Monday's run covers Monday to Sunday of the week before. */
export function previousWeek(now: Date): { from: string; to: string } {
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return { from: day(today - 7 * DAY_MS), to: day(today - DAY_MS) };
}

export interface TopQuestion {
  question: string;
  count: number;
}

/** Client questions asked most often (case and spacing ignored), most frequent first. */
export function topQuestions(report: UsageReport, n = TOP_QUESTIONS): TopQuestion[] {
  const counts = new Map<string, TopQuestion>();
  for (const q of report.questions) {
    if (q.role !== "client") continue;
    const key = q.question.toLowerCase().replace(/\s+/g, " ").trim();
    const row = counts.get(key) ?? { question: q.question.trim(), count: 0 };
    row.count++;
    counts.set(key, row);
  }
  return [...counts.values()].sort((a, b) => b.count - a.count || a.question.localeCompare(b.question)).slice(0, n);
}

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

/** Report text is user input (questions, client names): one line, no control characters, capped. */
function line(s: string, max = 300): string {
  // eslint-disable-next-line no-control-regex
  const t = s.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, " ").replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max - 3)}...` : t;
}

export interface WeeklyEmail {
  subject: string;
  text: string;
  html: string;
}

export function buildWeeklyEmail(report: UsageReport, appUrl = APP_URL): WeeklyEmail {
  const t = report.totals;
  const unused = report.clients.filter((c) => c.flag === "unused").map((c) => line(c.name));
  const heavy = report.clients.filter((c) => c.flag === "heavy").map((c) => `${line(c.name)} (${c.questions} questions)`);
  const top = topQuestions(report).map((q) => `${line(q.question)}${q.count > 1 ? ` (asked ${q.count} times)` : ""}`);
  const answerRate = t.answerRate === null ? "n/a" : `${Math.round(t.answerRate * 100)}%`;
  const subject = `Base Layers agent usage: ${report.from} to ${report.to}`;
  const totals = [
    `Client questions: ${t.clientQuestions}`,
    `Staff questions: ${t.staffQuestions}`,
    `Clients asking: ${t.activeClients} of ${t.clientsWithKnowledge} with an agent`,
    `Answered: ${answerRate}`,
    `Uploads: ${t.uploads}${t.failedUploads ? ` (${t.failedUploads} failed)` : ""}`,
  ];
  const sections: Array<[string, string[], string]> = [
    ["Clients not using the agent", unused, "None."],
    ["Clients using it heavily", heavy, "None."],
    ["Top client questions", top, report.clientAccess ? "No client questions this week." : "Clients do not have access to the agent yet."],
  ];
  const admin = `${appUrl}/ (Admin, from the user menu)`;

  const text = [
    subject,
    "",
    ...totals,
    ...sections.flatMap(([title, items, empty]) => ["", `${title}:`, ...(items.length ? items.map((i) => `- ${i}`) : [empty])]),
    "",
    `Full report: ${admin}`,
  ].join("\n");

  const list = (items: string[], empty: string) =>
    items.length ? `<ul>${items.map((i) => `<li>${esc(i)}</li>`).join("")}</ul>` : `<p>${esc(empty)}</p>`;
  const html = [
    `<h2>${esc(subject)}</h2>`,
    `<ul>${totals.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>`,
    ...sections.map(([title, items, empty]) => `<h3>${esc(title)}</h3>${list(items, empty)}`),
    `<p>Full report: <a href="${esc(appUrl)}/">${esc(appUrl)}</a> (Admin, from the user menu)</p>`,
  ].join("\n");
  return { subject, text, html };
}

/** The stored copy: the full report, with the question lists cut to fit one document. */
function storable(report: UsageReport): UsageReport {
  const cut = report.questions.length > STORED_QUESTIONS || report.unansweredQuestions.length > STORED_QUESTIONS;
  return {
    ...report,
    questions: report.questions.slice(0, STORED_QUESTIONS),
    unansweredQuestions: report.unansweredQuestions.slice(0, STORED_QUESTIONS),
    truncated: report.truncated || cut,
  };
}

export interface WeeklyRunResult {
  id: string;
  from: string;
  to: string;
  emailedTo: string[];
  skipped: boolean;
}

/**
 * Builds, stores and (when switched on) emails the previous week's report.
 * Idempotent per week: a retry after the report was stored and emailed does
 * nothing, so recipients never get the same week twice.
 */
export async function runWeeklyReport(db: Firestore, now: Date, appUrl = APP_URL): Promise<WeeklyRunResult> {
  const { from, to } = previousWeek(now);
  const ref = db.collection(REPORTS_COLLECTION).doc(from);
  const existing = await ref.get();
  if (existing.exists && (existing.get("emailedTo") as unknown[] | undefined)?.length) {
    return { id: from, from, to, emailedTo: existing.get("emailedTo") as string[], skipped: true };
  }
  const report = await loadUsageReport(db, { from, to, clientAccess: await readClientAccess(db), now });
  const settings = await readReportSettings(db);
  const emailedTo = settings.weeklyEmail ? settings.recipients : [];
  await ref.set({ from, to, report: storable(report), createdAt: now.toISOString(), emailedTo: [] });
  if (emailedTo.length) {
    const message = buildWeeklyEmail(report, appUrl);
    await db.collection(MAIL_COLLECTION).doc().set({ to: emailedTo, message, createdAt: FieldValue.serverTimestamp() });
    await ref.update({ emailedTo });
  }
  return { id: from, from, to, emailedTo, skipped: false };
}

export interface WeeklyReportRow {
  id: string;
  from: string;
  to: string;
  createdAt: string;
  emailedTo: string[];
  totals: UsageReport["totals"] | null;
}

export async function listWeeklyReports(db: Firestore, limit: number): Promise<WeeklyReportRow[]> {
  const snap = await db.collection(REPORTS_COLLECTION).orderBy("from", "desc").limit(Math.min(limit, 26)).get();
  return snap.docs.map((d) => ({
    id: d.id,
    from: String(d.get("from") ?? ""),
    to: String(d.get("to") ?? ""),
    createdAt: String(d.get("createdAt") ?? ""),
    emailedTo: (d.get("emailedTo") as string[] | undefined) ?? [],
    totals: ((d.get("report") as UsageReport | undefined)?.totals ?? null) as UsageReport["totals"] | null,
  }));
}

export async function getWeeklyReport(
  db: Firestore,
  id: string,
): Promise<{ id: string; from: string; to: string; createdAt: string; emailedTo: string[]; report: UsageReport } | null> {
  const snap = await db.collection(REPORTS_COLLECTION).doc(id).get();
  if (!snap.exists) return null;
  return {
    id,
    from: String(snap.get("from") ?? ""),
    to: String(snap.get("to") ?? ""),
    createdAt: String(snap.get("createdAt") ?? ""),
    emailedTo: (snap.get("emailedTo") as string[] | undefined) ?? [],
    report: snap.get("report") as UsageReport,
  };
}

