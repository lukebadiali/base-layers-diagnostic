// Upload log and question log for the Client Knowledge Agent. Both are
// server-only collections (no firestore.rules match, so client SDK access is
// denied) and are read back through the knowledgeUploads callable.
//
//   knowledgeUploads/{auto}  one row per upload attempt: processing -> succeeded | failed
//                            (27 Oct call: admins see what was added and whether it processed)
//   knowledgeQueries/{auto}  one row per question asked
//                            (requirement 11: what clients ask, for weekly usage reports)

import { FieldValue, type Firestore, type Query } from "firebase-admin/firestore";
import type { IngestKind, PillarKey } from "./types";

export const UPLOADS_COLLECTION = "knowledgeUploads";
export const QUERIES_COLLECTION = "knowledgeQueries";
/** Logged orgId for staff questions across every client. Never a real org id. */
export const ALL_CLIENTS_ORG = "*all-clients*";

export type UploadStatus = "processing" | "succeeded" | "failed";

export interface UploadRow {
  id: string;
  orgId: string;
  clientName: string;
  fileName: string;
  uploadedBy: string;
  status: UploadStatus;
  startedAt: string;
  finishedAt?: string;
  pillar?: PillarKey | null;
  /** Set on succeeded uploads since the scope-gaps build. */
  kind?: IngestKind;
  recordId?: string;
  title?: string;
  sessionDate?: string;
  chunks?: number;
  replacedChunks?: number;
  error?: string;
}

export async function startUpload(
  db: Firestore,
  row: { orgId: string; clientName: string; fileName: string; uploadedBy: string; startedAt: string },
): Promise<string> {
  const ref = db.collection(UPLOADS_COLLECTION).doc();
  await ref.set({ ...row, status: "processing" satisfies UploadStatus });
  return ref.id;
}

export async function finishUpload(
  db: Firestore,
  id: string,
  outcome:
    | {
        status: "succeeded";
        pillar: PillarKey | null;
        sessionDate: string;
        chunks: number;
        replacedChunks: number;
        kind: IngestKind;
        recordId: string;
        title?: string;
      }
    | { status: "failed"; error: string },
): Promise<void> {
  await db
    .collection(UPLOADS_COLLECTION)
    .doc(id)
    .update({ ...outcome, finishedAt: new Date().toISOString() });
}

export async function listUploads(db: Firestore, opts: { orgId?: string; limit?: number }): Promise<UploadRow[]> {
  let q = db.collection(UPLOADS_COLLECTION) as Query;
  if (opts.orgId) q = q.where("orgId", "==", opts.orgId);
  const snap = await q
    .orderBy("startedAt", "desc")
    .limit(Math.min(opts.limit ?? 50, 200))
    .get();
  return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<UploadRow, "id">) }));
}

export interface QueryLogEntry {
  orgId: string;
  uid: string;
  role: string;
  question: string;
  pillar: PillarKey | null;
  answered: boolean;
  hitCount: number;
  model: string;
  provider: string;
  latencyMs: number;
  error?: string;
  /** Earlier turns sent with the question (0 for a first question). */
  turns?: number;
  /** The rewritten question retrieval ran on; only when it differs from the question as typed. */
  standaloneQuestion?: string;
  /** Staff questions to a restricted set of clients: the orgs searched (orgId is then the ALL_CLIENTS marker). */
  orgIds?: string[];
  /** Staff "auto" scope: what the question resolved to, and from where (resolve.ts). */
  resolvedMode?: "client" | "clients" | "all" | "internal";
  resolvedFrom?: "question" | "history" | "context" | "default";
  /** Answer length asked for, when not the default "small" (answer.ts AnswerLength). */
  length?: "medium" | "large";
}

export async function logQuery(db: Firestore, entry: QueryLogEntry): Promise<void> {
  await db
    .collection(QUERIES_COLLECTION)
    .doc()
    .set({ ...entry, askedAt: new Date().toISOString(), createdAt: FieldValue.serverTimestamp() });
}
