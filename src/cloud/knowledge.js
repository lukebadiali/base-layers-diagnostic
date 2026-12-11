// src/cloud/knowledge.js
// @ts-check
// Client Knowledge Agent callables (functions/src/knowledge/callables.ts).
// Staff-only in this release: the admin panel and the Agent chat page are
// hidden behind VITE_KNOWLEDGE_ADMIN, and the server keeps clients out until
// knowledgeConfig/access { clientAccess: true } is set.
import { functions, httpsCallable } from "../firebase/functions.js";

// Just over the server's 540s limit, so the server's own error arrives first.
const ingestCallable = httpsCallable(functions, "knowledgeIngest", { timeout: 550_000 });
const askCallable = httpsCallable(functions, "knowledgeAsk", { timeout: 70_000 });
const uploadsCallable = httpsCallable(functions, "knowledgeUploads");
const coverageCallable = httpsCallable(functions, "knowledgeCoverage");
const setStatusCallable = httpsCallable(functions, "knowledgeSetStatus", { timeout: 70_000 });
const usageCallable = httpsCallable(functions, "knowledgeUsageReport", { timeout: 130_000 });

/**
 * @typedef {{ id: string, orgId: string, clientName: string, fileName: string, uploadedBy: string,
 *   status: "processing" | "succeeded" | "failed", startedAt: string, finishedAt?: string,
 *   pillar?: string, sessionDate?: string, chunks?: number, replacedChunks?: number, error?: string }} UploadRow
 * @typedef {{ clientName?: string, pillar: string, sessionName: string, sessionDate: string }} AskSource
 * @typedef {{ pillar: string, pillarName: string, status: "current" | "archived", sessionDate: string,
 *   sessionName: string, sourceFileName: string, uploadedAt: string, chunkCount: number }} PillarCoverage
 * @typedef {{ status: "current" | "archived" | "none", pillars: PillarCoverage[] }} OrgCoverage
 * @typedef {{ answer: string, answered: boolean, hitCount: number, model: string, provider: string,
 *   sources?: AskSource[] }} AskResult
 */

/**
 * @param {{ orgId: string, fileName: string, fileBase64: string }} input
 * @returns {Promise<{ uploadId: string, pillar: string, sessionDate: string, chunks: number, replacedChunks: number }>}
 */
export async function knowledgeIngest(input) {
  const res = await ingestCallable(input);
  return /** @type {*} */ (res.data);
}

/**
 * Ask the agent. `history` (optional) is the conversation so far, oldest
 * first, so follow-ups can be resolved: at most 6 turns, each answer cut to
 * 2000 characters (src/views/agent-chat.js historyFor). A server without
 * history support strips it.
 * @param {{ orgId?: string, question: string, pillar?: string, format?: "bullets" | "short",
 *   scope?: "client" | "all", history?: Array<{ question: string, answer: string }> }} input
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
