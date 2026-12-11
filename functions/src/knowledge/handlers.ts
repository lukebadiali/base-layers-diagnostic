// Request handlers for the Client Knowledge Agent callables. Kept free of the
// functions runtime so they test against the in-memory Firestore fake; the
// onCall wrappers in callables.ts only supply the caller, secrets and deps.
//
// Access model (Drive "Baselayers Agent" + 27 Oct call):
//   - Upload, upload log and archive: BeDeveloped staff (admin / internal);
//     archive and restore are admin only.
//   - Ask: staff for any client; a client only for their own org, and only
//     once clientAccess is switched on. It is off until the agent is ready.
//   - Caller identity and org come from the verified ID token, never the payload.

import { HttpsError } from "firebase-functions/v2/https";
import type { Firestore } from "firebase-admin/firestore";
import { z } from "zod";
import { validateInput } from "../util/zod-helpers.js";
import type { Answerer, Turn } from "./answer";
import { askAcrossClients, askKnowledge, type AskResult } from "./ask";
import type { Describer } from "./describer";
import type { Embedder } from "./embedder";
import { FormError } from "./form";
import { ingestSessionForm, type IngestResult } from "./ingest";
import { ALL_CLIENTS_ORG, finishUpload, listUploads, logQuery, startUpload, type UploadRow } from "./logs";
import { orgCoverage, setOrgKnowledgeStatus, type OrgCoverage } from "./store";
import type { PillarKey } from "./types";
import { daysBetween, loadUsageReport, MAX_RANGE_DAYS, type UsageReport } from "./usage";

export interface Caller {
  uid: string;
  role: string;
  orgId?: string;
}

export interface HandlerDeps {
  db: Firestore;
  embedder: Embedder;
  describer: Describer;
  answerer: Answerer;
  /** Clients may ask their own agent. Off until the agent is released to clients. */
  clientAccess: boolean;
  now?: () => Date;
}

const STAFF = new Set(["admin", "internal"]);

/**
 * The caller, from the verified ID token only. Same bar as firestore.rules
 * isAuthed(): a verified email and not an anonymous session. Role and orgId
 * are custom claims, which only the setClaims / invite functions write.
 * Anything short of that is treated as signed out.
 */
export function callerFromAuth(auth: { uid?: string; token?: Record<string, unknown> } | undefined): Caller | null {
  if (!auth?.uid) return null;
  const t = auth.token ?? {};
  const provider = (t.firebase as { sign_in_provider?: unknown } | undefined)?.sign_in_provider;
  if (t.email_verified !== true || provider === "anonymous") return null;
  return {
    uid: auth.uid,
    role: typeof t.role === "string" ? t.role : "",
    orgId: typeof t.orgId === "string" ? t.orgId : undefined,
  };
}

/**
 * Release switch for clients: knowledgeConfig/access { clientAccess: true }.
 * Server-only (no rules match), so only an admin with project access can flip
 * it, and releasing the agent to clients needs no redeploy. Missing = off.
 */
export const CONFIG_COLLECTION = "knowledgeConfig";
export async function readClientAccess(db: Firestore): Promise<boolean> {
  const snap = await db.collection(CONFIG_COLLECTION).doc("access").get();
  return snap.exists && snap.get("clientAccess") === true;
}
export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
const PILLARS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "review"] as const;

function requireStaff(caller: Caller | null): Caller {
  if (!caller?.uid) throw new HttpsError("unauthenticated", "Sign in required");
  if (!STAFF.has(caller.role)) throw new HttpsError("permission-denied", "BeDeveloped staff only");
  return caller;
}

async function clientNameFor(db: Firestore, orgId: string): Promise<string> {
  const snap = await db.collection("orgs").doc(orgId).get();
  const name = snap.exists ? (snap.get("name") as unknown) : undefined;
  if (typeof name !== "string" || !name.trim()) throw new HttpsError("not-found", "Organisation not found");
  return name;
}

// ── Ingest ────────────────────────────────────────────────────────────────

const IngestInput = z.object({
  orgId: z.string().min(1).max(128),
  fileName: z
    .string()
    .min(1)
    .max(200)
    .refine((n) => n.toLowerCase().endsWith(".docx"), "must be a .docx file"),
  fileBase64: z.string().min(1),
});

export async function handleIngest(
  deps: HandlerDeps,
  caller: Caller | null,
  data: unknown,
): Promise<IngestResult & { uploadId: string }> {
  const who = requireStaff(caller);
  const input = validateInput(IngestInput, data ?? {});
  const file = Buffer.from(input.fileBase64, "base64");
  if (file.length === 0 || file.length > MAX_UPLOAD_BYTES) {
    throw new HttpsError("invalid-argument", "File must be a .docx under 5 MB");
  }
  // .docx is a zip; anything else is rejected before it reaches the parser.
  if (file[0] !== 0x50 || file[1] !== 0x4b) throw new HttpsError("invalid-argument", "File is not a .docx document");

  const clientName = await clientNameFor(deps.db, input.orgId);
  // An archived client stays archived as a whole: a new upload would bring one
  // pillar back while the rest stayed off. Restore first, then upload.
  if ((await orgCoverage(deps.db, input.orgId)).status === "archived") {
    throw new HttpsError("failed-precondition", `${clientName}'s knowledge is archived. Restore it before uploading.`);
  }
  const startedAt = (deps.now?.() ?? new Date()).toISOString();
  const uploadId = await startUpload(deps.db, {
    orgId: input.orgId,
    clientName,
    fileName: input.fileName,
    uploadedBy: who.uid,
    startedAt,
  });

  try {
    const result = await ingestSessionForm(deps, file, {
      orgId: input.orgId,
      clientName,
      documentType: "session_form",
      uploadedBy: who.uid,
      uploadedAt: startedAt,
      sourceFileName: input.fileName,
    });
    await finishUpload(deps.db, uploadId, {
      status: "succeeded",
      pillar: result.pillar,
      sessionDate: result.sessionDate,
      chunks: result.chunks,
      replacedChunks: result.replacedChunks,
    });
    return { ...result, uploadId };
  } catch (err) {
    const userFacing = err instanceof FormError;
    const message = userFacing ? err.message : "Processing failed. Try again, or contact AssumeAI if it keeps failing.";
    await finishUpload(deps.db, uploadId, { status: "failed", error: err instanceof Error ? err.message : String(err) });
    throw new HttpsError(userFacing ? "invalid-argument" : "internal", message);
  }
}

// ── Ask ───────────────────────────────────────────────────────────────────

/** Turns kept per conversation; the page sends the latest ones, oldest first. */
export const MAX_HISTORY_TURNS = 6;
const HistoryTurn = z.object({
  question: z.string().trim().min(1).max(500),
  answer: z.string().max(2000),
});

const AskInput = z.object({
  orgId: z.string().min(1).max(128).optional(),
  question: z.string().trim().min(1).max(500),
  /**
   * Earlier turns of this conversation, oldest first. User-supplied text: it
   * only helps resolve what a follow-up means (rewrite + prompt context). It
   * never selects an org, never adds material and bypasses none of the checks
   * below: a client's orgId still comes from the token, retrieval is still
   * filtered by orgId, and clients still get no sources.
   */
  history: z.array(HistoryTurn).max(MAX_HISTORY_TURNS).optional(),
  pillar: z.enum(PILLARS).optional(),
  format: z.enum(["bullets", "short"]).optional(),
  /** "all": BeDeveloped staff only, one question across every client. */
  scope: z.enum(["client", "all"]).optional(),
});

/** Logged orgId for staff questions across every client. Never a real org id. */
export const ALL_CLIENTS = ALL_CLIENTS_ORG;

export async function handleAsk(deps: HandlerDeps, caller: Caller | null, data: unknown): Promise<AskResult> {
  if (!caller?.uid) throw new HttpsError("unauthenticated", "Sign in required");
  const input = validateInput(AskInput, data ?? {});
  const staff = STAFF.has(caller.role);

  if (input.scope === "all") {
    if (!staff) throw new HttpsError("permission-denied", "Only BeDeveloped staff can ask across all clients");
    if (input.orgId || input.pillar) {
      throw new HttpsError("invalid-argument", "An all-clients question takes no orgId or pillar");
    }
    return askAll(deps, caller, input.question, input.format, input.history ?? []);
  }

  let orgId: string;
  if (staff) {
    if (!input.orgId) throw new HttpsError("invalid-argument", "orgId is required");
    orgId = input.orgId;
  } else if (caller.role === "client") {
    if (!deps.clientAccess) throw new HttpsError("failed-precondition", "The knowledge agent is not available yet");
    if (!caller.orgId) throw new HttpsError("permission-denied", "No organisation on this account");
    if (input.orgId && input.orgId !== caller.orgId) throw new HttpsError("permission-denied", "Not your organisation");
    orgId = caller.orgId;
  } else {
    throw new HttpsError("permission-denied", "Not permitted");
  }

  const clientName = await clientNameFor(deps.db, orgId);
  const started = Date.now();
  const pillar = (input.pillar ?? null) as PillarKey | null;
  const history = input.history ?? [];
  const base = { orgId, uid: caller.uid, role: caller.role, question: input.question, pillar, turns: history.length };
  try {
    const result = await askKnowledge(deps, {
      orgId,
      clientName,
      question: input.question,
      pillar: pillar ?? undefined,
      format: input.format,
      includeSources: staff,
      history,
    });
    await logQuery(deps.db, {
      ...base,
      ...rewriteLog(result),
      answered: result.answered,
      hitCount: result.hitCount,
      model: result.model,
      provider: result.provider,
      latencyMs: Date.now() - started,
    });
    return reply(result);
  } catch (err) {
    await logQuery(deps.db, {
      ...base,
      answered: false,
      hitCount: 0,
      model: deps.answerer.model,
      provider: "",
      latencyMs: Date.now() - started,
      error: err instanceof Error ? err.message.slice(0, 500) : String(err),
    });
    throw new HttpsError("internal", "The agent couldn't answer just now. Try again in a moment.");
  }
}

/** Logged only when a follow-up was rewritten (Firestore rejects undefined fields). */
function rewriteLog(result: AskResult): { standaloneQuestion?: string } {
  return result.standaloneQuestion ? { standaloneQuestion: result.standaloneQuestion } : {};
}

/** The reply keeps its existing shape: the rewritten question is for the log only. */
function reply(result: AskResult): AskResult {
  const rest = { ...result };
  delete rest.standaloneQuestion;
  return rest;
}

async function askAll(
  deps: HandlerDeps,
  caller: Caller,
  question: string,
  format: "bullets" | "short" | undefined,
  history: Turn[],
): Promise<AskResult> {
  const started = Date.now();
  const base = { orgId: ALL_CLIENTS, uid: caller.uid, role: caller.role, question, pillar: null, turns: history.length };
  try {
    const result = await askAcrossClients(deps, { question, format, history });
    await logQuery(deps.db, {
      ...base,
      ...rewriteLog(result),
      answered: result.answered,
      hitCount: result.hitCount,
      model: result.model,
      provider: result.provider,
      latencyMs: Date.now() - started,
    });
    return reply(result);
  } catch (err) {
    await logQuery(deps.db, {
      ...base,
      answered: false,
      hitCount: 0,
      model: deps.answerer.model,
      provider: "",
      latencyMs: Date.now() - started,
      error: err instanceof Error ? err.message.slice(0, 500) : String(err),
    });
    throw new HttpsError("internal", "The agent couldn't answer just now. Try again in a moment.");
  }
}

// ── Upload log ────────────────────────────────────────────────────────────

const UploadsInput = z.object({
  orgId: z.string().min(1).max(128).optional(),
  limit: z.number().int().min(1).max(200).optional(),
});

export async function handleUploads(
  deps: Pick<HandlerDeps, "db">,
  caller: Caller | null,
  data: unknown,
): Promise<{ uploads: UploadRow[] }> {
  requireStaff(caller);
  const input = validateInput(UploadsInput, data ?? {});
  return { uploads: await listUploads(deps.db, input) };
}

// ── Archive / restore ─────────────────────────────────────────────────────

const StatusInput = z.object({
  orgId: z.string().min(1).max(128),
  status: z.enum(["current", "archived"]),
});

export async function handleSetStatus(
  deps: Pick<HandlerDeps, "db">,
  caller: Caller | null,
  data: unknown,
): Promise<{ updated: number }> {
  const who = requireStaff(caller);
  if (who.role !== "admin") throw new HttpsError("permission-denied", "Admin only");
  const input = validateInput(StatusInput, data ?? {});
  await clientNameFor(deps.db, input.orgId); // an org that exists, not any string
  return { updated: await setOrgKnowledgeStatus(deps.db, input.orgId, input.status) };
}

// ── Coverage ("what the agent knows") ─────────────────────────────────────

const CoverageInput = z.object({ orgId: z.string().min(1).max(128) });

export async function handleCoverage(
  deps: Pick<HandlerDeps, "db">,
  caller: Caller | null,
  data: unknown,
): Promise<OrgCoverage> {
  requireStaff(caller);
  const input = validateInput(CoverageInput, data ?? {});
  return orgCoverage(deps.db, input.orgId);
}

// ── Usage report ──────────────────────────────────────────────────────────

const isoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "must be YYYY-MM-DD");
const UsageInput = z.object({ from: isoDay, to: isoDay });

/**
 * Usage report over [from, to] (whole days, inclusive, UTC). Staff only: it
 * shows every client's questions. The page offers the last 30 days by default.
 */
export async function handleUsageReport(
  deps: Pick<HandlerDeps, "db" | "now">,
  caller: Caller | null,
  data: unknown,
): Promise<UsageReport> {
  requireStaff(caller);
  const input = validateInput(UsageInput, data ?? {});
  const valid = (d: string) => !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) && new Date(`${d}T00:00:00Z`).toISOString().startsWith(d);
  if (!valid(input.from) || !valid(input.to)) throw new HttpsError("invalid-argument", "Not a real date");
  const days = daysBetween(input.from, input.to);
  if (days < 1) throw new HttpsError("invalid-argument", "The start date must be on or before the end date");
  if (days > MAX_RANGE_DAYS) throw new HttpsError("invalid-argument", `A report covers at most ${MAX_RANGE_DAYS} days`);
  return loadUsageReport(deps.db, {
    from: input.from,
    to: input.to,
    clientAccess: await readClientAccess(deps.db),
    now: deps.now?.() ?? new Date(),
  });
}
