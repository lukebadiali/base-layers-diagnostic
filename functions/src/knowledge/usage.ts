// Usage report for the Client Knowledge Agent, over any date range.
//
// Requirement 11 (Drive "Baselayers Agent", George and Rupert, 23 Oct call):
// log what clients search for, report on it, and flag clients who never use
// the agent and clients who use it heavily. Built from the question log
// (knowledgeQueries) and upload log (knowledgeUploads) in logs.ts, plus the
// client list (orgs) and what each client's agent holds (knowledgeRecords).
//
// Client questions and staff questions are counted apart: staff questions are
// BeDeveloped testing the agent, not client usage.

import type { Firestore } from "firebase-admin/firestore";
import { ALL_CLIENTS_ORG, QUERIES_COLLECTION, UPLOADS_COLLECTION } from "./logs";
import { INTERNAL_ORG_ID, INTERNAL_ORG_NAME, RECORDS_COLLECTION } from "./types";

/** Longest range one report covers. */
export const MAX_RANGE_DAYS = 366;
/** Most questions listed in full; the counts always cover every question. */
export const MAX_LISTED_QUESTIONS = 2000;
/** Most log rows read per report, so one request cannot run away. */
export const MAX_ROWS_READ = 20000;
/** Heavy use: this many client questions a week or more, on average over the range. */
export const HEAVY_PER_WEEK = 5;

export type UsageFlag = "heavy" | "unused" | "";

export interface QueryRow {
  askedAt: string;
  orgId: string;
  uid: string;
  role: string;
  question: string;
  pillar: string | null;
  answered: boolean;
  latencyMs: number;
  error?: string;
}

export interface UploadLogRow {
  orgId: string;
  status: string;
  startedAt: string;
}

export interface UsageInput {
  from: string;
  to: string;
  generatedAt: string;
  clientAccess: boolean;
  orgs: Array<{ id: string; name: string }>;
  /** Per org, the agent's state: "current" (it has live material), "archived", or absent for none. */
  knowledge: Map<string, "current" | "archived">;
  users: Map<string, { name: string; email: string }>;
  queries: QueryRow[];
  uploads: UploadLogRow[];
  truncated: boolean;
}

export interface ClientUsage {
  orgId: string;
  name: string;
  knowledge: "current" | "archived" | "none";
  questions: number;
  users: number;
  unanswered: number;
  errors: number;
  lastAskedAt: string;
  byPillar: Record<string, number>;
  staffQuestions: number;
  uploads: number;
  failedUploads: number;
  flag: UsageFlag;
}

export interface ListedQuestion {
  askedAt: string;
  client: string;
  user: string;
  role: string;
  question: string;
  pillar: string;
  answered: boolean;
  error: boolean;
}

export interface UsageReport {
  from: string;
  to: string;
  days: number;
  generatedAt: string;
  clientAccess: boolean;
  heavyThreshold: number;
  totals: {
    clientQuestions: number;
    staffQuestions: number;
    clientUsers: number;
    activeClients: number;
    clientsWithKnowledge: number;
    unusedClients: number;
    heavyClients: number;
    unanswered: number;
    errors: number;
    answerRate: number | null;
    avgLatencyMs: number | null;
    uploads: number;
    failedUploads: number;
  };
  clients: ClientUsage[];
  weeks: Array<{ weekStart: string; clientQuestions: number; staffQuestions: number }>;
  topPillars: Array<{ pillar: string; questions: number }>;
  unansweredQuestions: ListedQuestion[];
  questions: ListedQuestion[];
  /** True when the log held more rows than one report reads; counts then cover only the newest rows read. */
  truncated: boolean;
}

const DAY_MS = 86_400_000;

/** Inclusive day count between two YYYY-MM-DD dates. */
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS) + 1;
}

/** The ISO bounds for a from/to day range: [from 00:00Z, the day after to 00:00Z). */
export function isoBounds(from: string, to: string): { start: string; end: string } {
  const end = new Date(Date.parse(`${to}T00:00:00Z`) + DAY_MS).toISOString();
  return { start: new Date(`${from}T00:00:00Z`).toISOString(), end };
}

/** Monday of the ISO week holding this instant, as YYYY-MM-DD (UTC). */
function weekStartOf(iso: string): string {
  const d = new Date(iso);
  const day = (d.getUTCDay() + 6) % 7;
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - day))
    .toISOString()
    .slice(0, 10);
}

const isClientRole = (role: string) => role === "client";

export function buildUsageReport(input: UsageInput): UsageReport {
  const days = daysBetween(input.from, input.to);
  const heavyThreshold = Math.max(HEAVY_PER_WEEK, Math.ceil((HEAVY_PER_WEEK * days) / 7));
  const orgName = new Map(input.orgs.map((o) => [o.id, o.name]));
  const nameOf = (orgId: string) =>
    orgId === ALL_CLIENTS_ORG
      ? "All clients (staff)"
      : orgId === INTERNAL_ORG_ID
        ? INTERNAL_ORG_NAME
        : (orgName.get(orgId) ?? "Deleted client");
  const userOf = (uid: string) => {
    const u = input.users.get(uid);
    return u ? u.name || u.email || uid : "Removed user";
  };

  const byOrg = new Map<string, ClientUsage>();
  const usage = (orgId: string): ClientUsage => {
    let c = byOrg.get(orgId);
    if (!c) {
      c = {
        orgId,
        name: nameOf(orgId),
        knowledge: input.knowledge.get(orgId) ?? "none",
        questions: 0,
        users: 0,
        unanswered: 0,
        errors: 0,
        lastAskedAt: "",
        byPillar: {},
        staffQuestions: 0,
        uploads: 0,
        failedUploads: 0,
        flag: "",
      };
      byOrg.set(orgId, c);
    }
    return c;
  };
  for (const o of input.orgs) usage(o.id);

  const usersPerOrg = new Map<string, Set<string>>();
  const clientUsers = new Set<string>();
  const weeks = new Map<string, { clientQuestions: number; staffQuestions: number }>();
  const pillarCounts = new Map<string, number>();
  let clientQuestions = 0;
  let staffQuestions = 0;
  let unanswered = 0;
  let errors = 0;
  let latencyTotal = 0;
  let latencyCount = 0;

  const listed = (q: QueryRow): ListedQuestion => ({
    askedAt: q.askedAt,
    client: nameOf(q.orgId),
    user: userOf(q.uid),
    role: q.role,
    question: q.question,
    pillar: q.pillar ?? "",
    answered: q.answered,
    error: Boolean(q.error),
  });

  const sorted = [...input.queries].sort((a, b) =>
    a.askedAt < b.askedAt ? 1 : a.askedAt > b.askedAt ? -1 : 0,
  );
  for (const q of sorted) {
    const client = isClientRole(q.role);
    const week = weekStartOf(q.askedAt);
    const w = weeks.get(week) ?? { clientQuestions: 0, staffQuestions: 0 };
    weeks.set(week, w);
    if (!client) {
      staffQuestions++;
      w.staffQuestions++;
      if (q.orgId !== ALL_CLIENTS_ORG) usage(q.orgId).staffQuestions++;
      continue;
    }
    clientQuestions++;
    w.clientQuestions++;
    const c = usage(q.orgId);
    c.questions++;
    if (!c.lastAskedAt) c.lastAskedAt = q.askedAt;
    const key = q.pillar ?? "any";
    c.byPillar[key] = (c.byPillar[key] ?? 0) + 1;
    pillarCounts.set(key, (pillarCounts.get(key) ?? 0) + 1);
    if (q.error) {
      errors++;
      c.errors++;
    } else if (!q.answered) {
      unanswered++;
      c.unanswered++;
    }
    if (!q.error && q.latencyMs > 0) {
      latencyTotal += q.latencyMs;
      latencyCount++;
    }
    clientUsers.add(q.uid);
    let set = usersPerOrg.get(q.orgId);
    if (!set) usersPerOrg.set(q.orgId, (set = new Set()));
    set.add(q.uid);
  }

  for (const u of input.uploads) {
    const c = usage(u.orgId);
    c.uploads++;
    if (u.status === "failed") c.failedUploads++;
  }

  for (const c of byOrg.values()) {
    c.users = usersPerOrg.get(c.orgId)?.size ?? 0;
    // Only a client whose agent has live material can be "not using" it. The
    // internal BeDeveloped workspace is not a client and is never flagged.
    if (c.orgId === INTERNAL_ORG_ID) continue;
    if (c.questions >= heavyThreshold) c.flag = "heavy";
    else if (c.questions === 0 && c.knowledge === "current") c.flag = "unused";
  }

  // Clients with an agent or any activity; a deleted org with old questions still shows.
  const clients = [...byOrg.values()]
    .filter((c) => c.knowledge !== "none" || c.questions || c.staffQuestions || c.uploads)
    .sort(
      (a, b) =>
        b.questions - a.questions ||
        b.staffQuestions - a.staffQuestions ||
        a.name.localeCompare(b.name),
    );

  const answeredCount = clientQuestions - unanswered - errors;
  const clientRows = sorted.filter((q) => isClientRole(q.role));

  return {
    from: input.from,
    to: input.to,
    days,
    generatedAt: input.generatedAt,
    clientAccess: input.clientAccess,
    heavyThreshold,
    totals: {
      clientQuestions,
      staffQuestions,
      clientUsers: clientUsers.size,
      activeClients: clients.filter((c) => c.questions > 0).length,
      clientsWithKnowledge: clients.filter((c) => c.knowledge === "current").length,
      unusedClients: clients.filter((c) => c.flag === "unused").length,
      heavyClients: clients.filter((c) => c.flag === "heavy").length,
      unanswered,
      errors,
      answerRate: clientQuestions ? answeredCount / clientQuestions : null,
      avgLatencyMs: latencyCount ? Math.round(latencyTotal / latencyCount) : null,
      uploads: input.uploads.length,
      failedUploads: input.uploads.filter((u) => u.status === "failed").length,
    },
    clients,
    weeks: [...weeks.entries()]
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([weekStart, w]) => ({ weekStart, ...w })),
    topPillars: [...pillarCounts.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([pillar, questions]) => ({ pillar, questions })),
    unansweredQuestions: clientRows.filter((q) => !q.answered && !q.error).map(listed),
    questions: sorted.slice(0, MAX_LISTED_QUESTIONS).map(listed),
    truncated: input.truncated || sorted.length > MAX_LISTED_QUESTIONS,
  };
}

/** Reads everything a report over [from, to] needs and builds it. */
export async function loadUsageReport(
  db: Firestore,
  opts: { from: string; to: string; clientAccess: boolean; now: Date },
): Promise<UsageReport> {
  const { start, end } = isoBounds(opts.from, opts.to);
  const [queriesSnap, uploadsSnap, orgsSnap, recordsSnap, usersSnap] = await Promise.all([
    db
      .collection(QUERIES_COLLECTION)
      .where("askedAt", ">=", start)
      .where("askedAt", "<", end)
      .orderBy("askedAt", "desc")
      .limit(MAX_ROWS_READ)
      .get(),
    db
      .collection(UPLOADS_COLLECTION)
      .where("startedAt", ">=", start)
      .where("startedAt", "<", end)
      .orderBy("startedAt", "desc")
      .limit(MAX_ROWS_READ)
      .get(),
    db.collection("orgs").get(),
    db.collection(RECORDS_COLLECTION).get(),
    db.collection("users").get(),
  ]);

  const orgs = orgsSnap.docs
    .filter((d) => !d.get("deletedAt"))
    .map((d) => ({ id: d.id, name: String(d.get("name") ?? d.id) }));

  const knowledge = new Map<string, "current" | "archived">();
  for (const d of recordsSnap.docs) {
    const orgId = d.get("orgId") as string | undefined;
    if (!orgId) continue;
    if (d.get("status") === "current") knowledge.set(orgId, "current");
    else if (!knowledge.has(orgId)) knowledge.set(orgId, "archived");
  }

  const users = new Map<string, { name: string; email: string }>();
  for (const d of usersSnap.docs) {
    users.set(d.id, { name: String(d.get("name") ?? ""), email: String(d.get("email") ?? "") });
  }

  const queries: QueryRow[] = queriesSnap.docs.map((d) => ({
    askedAt: String(d.get("askedAt") ?? ""),
    orgId: String(d.get("orgId") ?? ""),
    uid: String(d.get("uid") ?? ""),
    role: String(d.get("role") ?? ""),
    question: String(d.get("question") ?? ""),
    pillar: (d.get("pillar") as string | null | undefined) ?? null,
    answered: d.get("answered") === true,
    latencyMs: Number(d.get("latencyMs") ?? 0),
    ...(d.get("error") ? { error: String(d.get("error")) } : {}),
  }));

  const uploads: UploadLogRow[] = uploadsSnap.docs.map((d) => ({
    orgId: String(d.get("orgId") ?? ""),
    status: String(d.get("status") ?? ""),
    startedAt: String(d.get("startedAt") ?? ""),
  }));

  return buildUsageReport({
    from: opts.from,
    to: opts.to,
    generatedAt: opts.now.toISOString(),
    clientAccess: opts.clientAccess,
    orgs,
    knowledge,
    users,
    queries,
    uploads,
    truncated: queriesSnap.size >= MAX_ROWS_READ || uploadsSnap.size >= MAX_ROWS_READ,
  });
}
