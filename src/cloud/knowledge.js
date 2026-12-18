// src/cloud/knowledge.js
// @ts-check
// Client Knowledge Agent callables (functions/src/knowledge/callables.ts).
// Staff-only in this release: the admin panel and the Agent chat page are
// hidden behind VITE_KNOWLEDGE_ADMIN, and the server keeps clients out until
// knowledgeConfig/access { clientAccess: true } is set.
import { functions, httpsCallable } from "../firebase/functions.js";

// Just over the server's 540s limit, so the server's own error arrives first.
const ingestCallable = httpsCallable(functions, "knowledgeIngest", { timeout: 550_000 });
// A large answer can take well over a minute (knowledgeAsk allows 120s).
const askCallable = httpsCallable(functions, "knowledgeAsk", { timeout: 130_000 });
const uploadsCallable = httpsCallable(functions, "knowledgeUploads");
const coverageCallable = httpsCallable(functions, "knowledgeCoverage");
const setStatusCallable = httpsCallable(functions, "knowledgeSetStatus", { timeout: 70_000 });
const usageCallable = httpsCallable(functions, "knowledgeUsageReport", { timeout: 130_000 });
// updateDocument re-embeds a record's passages, so allow it time.
const adminCallable = httpsCallable(functions, "knowledgeAdmin", { timeout: 130_000 });

/**
 * @typedef {"session_form" | "document" | "playbook"} IngestKind
 * @typedef {{ id: string, orgId: string, clientName: string, fileName: string, uploadedBy: string,
 *   status: "processing" | "succeeded" | "failed", startedAt: string, finishedAt?: string,
 *   pillar?: string, sessionDate?: string, chunks?: number, replacedChunks?: number, error?: string,
 *   kind?: IngestKind, title?: string, recordId?: string }} UploadRow
 * @typedef {{ clientName?: string, pillar: string | null, kind?: "document" | "session_form", sessionName: string, sessionDate: string }} AskSource
 * @typedef {{ uploadId: string, sourceFileName: string, sessionDate?: string, uploadedAt: string,
 *   uploadedBy: string, uploadedByName?: string, chunkCount: number, supersededAt?: string }} RecordVersion
 * @typedef {{ pillar: string, pillarName: string, status: "current" | "archived", sessionDate: string,
 *   sessionName: string, sourceFileName: string, uploadedAt: string, chunkCount: number,
 *   recordId?: string, kind?: IngestKind, title?: string, versions?: RecordVersion[],
 *   customTags?: Record<string, string[]> }} PillarCoverage
 * @typedef {{ recordId: string, kind: "document", title: string, pillar?: string,
 *   status: "current" | "archived", sourceFileName: string, uploadedAt: string, chunkCount: number,
 *   versions?: RecordVersion[], customTags?: Record<string, string[]> }} DocumentCoverage
 * @typedef {{ status: "current" | "archived" | "none", pillars: PillarCoverage[],
 *   documents?: DocumentCoverage[] }} OrgCoverage
 * @typedef {{ id: string, name: string, description: string, builtIn: boolean,
 *   status: "active" | "retired", createdBy?: string, createdAt?: string, updatedAt?: string }} KnowledgeTag
 * @typedef {{ recordId: string, title?: string, customTags?: Record<string, string[]>,
 *   [k: string]: unknown }} UpdatedRecord
 * @typedef {{ weeklyEmail: boolean, recipients: string[] }} ReportSettings
 * @typedef {{ id: string, from: string, to: string, createdAt: string, emailedTo: string[],
 *   totals?: Partial<import("../views/knowledge-usage.js").UsageReport["totals"]> | null }} WeeklyReportRow
 * @typedef {{ id?: string, from: string, to: string, createdAt: string, emailedTo: string[],
 *   report: import("../views/knowledge-usage.js").UsageReport }} StoredWeeklyReport
 * @typedef {{ action: "listTags" }
 *   | { action: "upsertTag", id?: string, name: string, description: string }
 *   | { action: "setTagStatus", id: string, status: "active" | "retired" }
 *   | { action: "updateDocument", recordId: string, title?: string, customTags?: Record<string, string[]> }
 *   | { action: "listVersions", recordId: string }
 *   | { action: "getReportSettings" }
 *   | { action: "setReportSettings", weeklyEmail: boolean, recipients: string[] }
 *   | { action: "listWeeklyReports", limit?: number }
 *   | { action: "getWeeklyReport", id: string }} KnowledgeAdminInput
 * @typedef {{ mode: "client" | "clients" | "all" | "internal", orgs: Array<{ id: string, name: string }> }} AskResolved
 * @typedef {{ answer: string, answered: boolean, hitCount: number, model: string, provider: string,
 *   sources?: AskSource[], resolved?: AskResolved }} AskResult
 */

/**
 * Upload a Session Capture Form (kind omitted, as before) or another document
 * (kind "document", with a title; the same title for the same client
 * replaces the earlier version, which is kept in History).
 * @param {{ orgId: string, fileName: string, fileBase64: string, kind?: IngestKind,
 *   title?: string, pillar?: string }} input
 * @returns {Promise<{ uploadId: string, pillar?: string, sessionDate?: string, chunks: number,
 *   replacedChunks: number, recordId?: string, kind?: IngestKind }>}
 */
export async function knowledgeIngest(input) {
  const res = await ingestCallable(input);
  return /** @type {*} */ (res.data);
}

/**
 * Ask the agent. `history` (optional) is the conversation so far, oldest
 * first, so follow-ups can be resolved: at most 6 turns, each answer cut to
 * 2000 characters (src/views/agent-store.js historyFor).
 * The Agent page and widget send { question, history, scope: "auto",
 * contextOrgIds } for staff (the server works out which client(s) the
 * question is about and returns `resolved`) and { question, history } for
 * clients (docs/client-knowledge-agent/CONVERSATIONAL-CONTRACT.md). The
 * orgId / scope "client" | "all" / pillar forms stay for the Admin page's
 * test question and the dashboard box; `format` is accepted and ignored.
 * @param {{ orgId?: string, question: string, pillar?: string, format?: "bullets" | "short",
 *   scope?: "client" | "all" | "auto", contextOrgIds?: string[],
 *   history?: Array<{ question: string, answer: string }>,
 *   length?: "small" | "medium" | "large" }} input
 * @returns {Promise<AskResult>}
 */
export async function knowledgeAsk(input) {
  const res = await askCallable(input);
  return /** @type {AskResult} */ (res.data);
}

/**
 * @param {{ orgId?: string, limit?: number }} input
 * @returns {Promise<UploadRow[]>}
 */
export async function knowledgeUploads(input) {
  const res = await uploadsCallable(input);
  return /** @type {{ uploads: UploadRow[] }} */ (res.data).uploads;
}

/**
 * What the agent holds for one client, per pillar. Staff only.
 * @param {{ orgId: string }} input
 * @returns {Promise<OrgCoverage>}
 */
export async function knowledgeCoverage(input) {
  const res = await coverageCallable(input);
  return /** @type {OrgCoverage} */ (res.data);
}

/**
 * Archive or restore everything held for a client. Admin only.
 * @param {{ orgId: string, status: "current" | "archived" }} input
 * @returns {Promise<{ updated: number }>}
 */
export async function knowledgeSetStatus(input) {
  const res = await setStatusCallable(input);
  return /** @type {{ updated: number }} */ (res.data);
}

/**
 * Usage report over whole days [from, to] (YYYY-MM-DD). Staff only.
 * @param {{ from: string, to: string }} input
 * @returns {Promise<import("../views/knowledge-usage.js").UsageReport>}
 */
export async function knowledgeUsageReport(input) {
  const res = await usageCallable(input);
  return /** @type {import("../views/knowledge-usage.js").UsageReport} */ (res.data);
}

/**
 * The single admin callable (contract section 7). Every action needs staff;
 * writes (upsertTag, setTagStatus, updateDocument, setReportSettings) need
 * role admin. The server decides; the UI only hides controls.
 * @param {KnowledgeAdminInput} input
 * @returns {Promise<*>}
 */
export async function knowledgeAdmin(input) {
  const res = await adminCallable(input);
  return res.data;
}

/** @returns {Promise<KnowledgeTag[]>} */
export async function listTags() {
  const r = /** @type {{ tags: KnowledgeTag[] }} */ (await knowledgeAdmin({ action: "listTags" }));
  return r.tags ?? [];
}

/**
 * @param {{ id?: string, name: string, description: string }} input
 * @returns {Promise<KnowledgeTag>}
 */
export async function upsertTag(input) {
  const r = /** @type {{ tag: KnowledgeTag }} */ (
    await knowledgeAdmin({ action: "upsertTag", ...input })
  );
  return r.tag;
}

/**
 * @param {{ id: string, status: "active" | "retired" }} input
 * @returns {Promise<KnowledgeTag>}
 */
export async function setTagStatus(input) {
  const r = /** @type {{ tag: KnowledgeTag }} */ (
    await knowledgeAdmin({ action: "setTagStatus", ...input })
  );
  return r.tag;
}

/**
 * @param {{ recordId: string, title?: string, customTags?: Record<string, string[]> }} input
 * @returns {Promise<UpdatedRecord>}
 */
export async function updateDocument(input) {
  const r = /** @type {{ record: UpdatedRecord }} */ (
    await knowledgeAdmin({ action: "updateDocument", ...input })
  );
  return r.record;
}

/**
 * @param {{ recordId: string }} input
 * @returns {Promise<RecordVersion[]>}
 */
export async function listVersions(input) {
  const r = /** @type {{ versions: RecordVersion[] }} */ (
    await knowledgeAdmin({ action: "listVersions", ...input })
  );
  return r.versions ?? [];
}

/** @returns {Promise<ReportSettings>} */
export async function getReportSettings() {
  return /** @type {ReportSettings} */ (await knowledgeAdmin({ action: "getReportSettings" }));
}

/**
 * @param {ReportSettings} input
 * @returns {Promise<ReportSettings>}
 */
export async function setReportSettings(input) {
  return /** @type {ReportSettings} */ (
    await knowledgeAdmin({ action: "setReportSettings", ...input })
  );
}

/**
 * The server may answer with a bare array or { reports }.
 * @param {{ limit?: number }} [input]
 * @returns {Promise<WeeklyReportRow[]>}
 */
export async function listWeeklyReports(input = {}) {
  const r = await knowledgeAdmin({ action: "listWeeklyReports", ...input });
  return Array.isArray(r) ? r : (r?.reports ?? []);
}

/**
 * @param {{ id: string }} input
 * @returns {Promise<StoredWeeklyReport>}
 */
export async function getWeeklyReport(input) {
  const r = await knowledgeAdmin({ action: "getWeeklyReport", ...input });
  return /** @type {StoredWeeklyReport} */ (r?.report?.report ? r.report : r);
}
