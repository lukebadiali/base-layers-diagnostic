// Request handlers for the Client Knowledge Agent callables. Kept free of the
// functions runtime so they test against the in-memory Firestore fake; the
// onCall wrappers in callables.ts only supply the caller, secrets and deps.
//
// Access model (Drive "Baselayers Agent" + 27 Oct call):
//   - Upload, upload log and archive: BeDeveloped staff (admin / internal);
//     archive and restore are admin only.
//   - Ask: staff for any client (named in the question and resolved in code,
//     resolve.ts, or picked); a client only for their own org, and only once
//     clientAccess is switched on. It is off until the agent is ready.
//   - Caller identity and org come from the verified ID token, never the payload.

import { HttpsError } from "firebase-functions/v2/https";
import type { Firestore } from "firebase-admin/firestore";
import { z } from "zod";
import { validateInput } from "../util/zod-helpers.js";
import { CONFIG_COLLECTION, readClientAccess } from "./config";
import { ANSWER_LENGTHS, type Answerer, type AnswerLength, type Turn } from "./answer";
import { askAcrossClients, askKnowledge, type AskResult, type ResolvedScope } from "./ask";
import type { Describer } from "./describer";
import { cleanTitle, EditError, listVersions, updateDocument, type RecordView } from "./edit";
import type { Embedder } from "./embedder";
import { extensionOf } from "./extract";
import { FormError } from "./form";
import { ingestDocument, ingestSessionForm, type IngestResult } from "./ingest";
import { ingestPlaybook } from "./playbook";
import {
  ALL_CLIENTS_ORG,
  finishUpload,
  listUploads,
  logQuery,
  startUpload,
  type QueryLogEntry,
  type UploadRow,
} from "./logs";
import {
  getWeeklyReport,
  listWeeklyReports,
  MAX_RECIPIENTS,
  readReportSettings,
  writeReportSettings,
  type ReportSettings,
  type WeeklyReportRow,
} from "./reports";
import { listNamedOrgs, MAX_CONTEXT_ORGS, resolveScope } from "./resolve";
import { orgCoverage, setOrgKnowledgeStatus, type OrgCoverage } from "./store";
import { activeCustomTags, listTags, setTagStatus, TagError, upsertTag, type Tag } from "./tags";
import { INTERNAL_ORG_ID, INTERNAL_ORG_NAME, type KnowledgeVersion, type PillarKey } from "./types";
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

// Release switch for clients (knowledgeConfig/access); see config.ts.
export { CONFIG_COLLECTION, readClientAccess };
export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
const PILLARS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "review"] as const;

function requireStaff(caller: Caller | null): Caller {
  if (!caller?.uid) throw new HttpsError("unauthenticated", "Sign in required");
  if (!STAFF.has(caller.role)) throw new HttpsError("permission-denied", "BeDeveloped staff only");
  return caller;
}

/** The client's display name, from orgs/{orgId}; the internal workspace has no org document. */
async function clientNameFor(db: Firestore, orgId: string): Promise<string> {
  if (orgId === INTERNAL_ORG_ID) return INTERNAL_ORG_NAME;
  const snap = await db.collection("orgs").doc(orgId).get();
  const name = snap.exists ? (snap.get("name") as unknown) : undefined;
  if (typeof name !== "string" || !name.trim()) throw new HttpsError("not-found", "Organisation not found");
  return name;
}

// ── Ingest ────────────────────────────────────────────────────────────────

const IngestInput = z
  .object({
    orgId: z.string().min(1).max(128),
    fileName: z.string().min(1).max(200),
    fileBase64: z.string().min(1),
    /** Omitted = a Session Capture Form, as before the scope-gaps build. */
    kind: z.enum(["session_form", "document", "playbook"]).optional(),
    /**
     * Documents: the title the record is kept under; the same title replaces it. Defaults to the file name.
     * Playbooks: the base of each pillar record's title ("Playbook: Pillar 3: ..."). Defaults to "Playbook".
     */
    title: z.string().min(1).max(200).optional(),
    pillar: z.enum(PILLARS).optional(),
  })
  .superRefine((v, ctx) => {
    if ((v.kind ?? "session_form") === "session_form") {
      if (!v.fileName.toLowerCase().endsWith(".docx")) ctx.addIssue({ code: "custom", path: ["fileName"], message: "must be a .docx file" });
      if (v.title !== undefined || v.pillar !== undefined) {
        ctx.addIssue({ code: "custom", path: ["kind"], message: "title and pillar are for documents; a form carries its own" });
      }
    } else if (v.kind === "playbook" && v.pillar !== undefined) {
      ctx.addIssue({ code: "custom", path: ["pillar"], message: "a playbook covers every pillar; it takes no pillar" });
    } else if (!extensionOf(v.fileName)) {
      ctx.addIssue({ code: "custom", path: ["fileName"], message: "must be a .docx, .pdf, .txt or .md file" });
    }
  });

/** "Pillar 1 notes.pdf" -> "Pillar 1 notes". */
function titleFromFileName(fileName: string): string {
  return fileName.replace(/\.[a-z0-9]+$/i, "");
}

export async function handleIngest(
  deps: HandlerDeps,
  caller: Caller | null,
  data: unknown,
): Promise<IngestResult & { uploadId: string }> {
  const who = requireStaff(caller);
  const input = validateInput(IngestInput, data ?? {});
  const kind = input.kind ?? "session_form";
  const file = Buffer.from(input.fileBase64, "base64");
  if (file.length === 0 || file.length > MAX_UPLOAD_BYTES) {
    throw new HttpsError("invalid-argument", kind === "session_form" ? "File must be a .docx under 5 MB" : "File must be under 5 MB");
  }
  // .docx is a zip; anything else is rejected before it reaches the parser.
  // Documents are checked by their own type in extract.ts.
  if (kind === "session_form" && (file[0] !== 0x50 || file[1] !== 0x4b)) {
    throw new HttpsError("invalid-argument", "File is not a .docx document");
  }
  let title = "";
  if (kind !== "session_form") {
    try {
      title = cleanTitle(input.title ?? (kind === "playbook" ? "Playbook" : titleFromFileName(input.fileName)));
    } catch (err) {
      throw new HttpsError("invalid-argument", err instanceof Error ? err.message : "Invalid title");
    }
  }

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
    const meta = {
      orgId: input.orgId,
      clientName,
      documentType: kind === "session_form" ? ("session_form" as const) : ("document" as const),
      uploadedBy: who.uid,
      uploadedAt: startedAt,
      sourceFileName: input.fileName,
      uploadId,
    };
    const ingestDeps = { ...deps, customTags: await activeCustomTags(deps.db) };
    const result =
      kind === "playbook"
        ? await ingestPlaybook(ingestDeps, file, meta, { title })
        : kind === "document"
          ? await ingestDocument(ingestDeps, file, meta, { title, ...(input.pillar ? { pillar: input.pillar } : {}) })
          : await ingestSessionForm(ingestDeps, file, meta);
    await finishUpload(deps.db, uploadId, {
      status: "succeeded",
      pillar: result.pillar,
      sessionDate: result.sessionDate,
      chunks: result.chunks,
      replacedChunks: result.replacedChunks,
      kind: result.kind,
      recordId: result.recordId,
      ...(result.title ? { title: result.title } : {}),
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
   * only helps resolve what a follow-up means (rewrite + prompt context, and
   * for staff in "auto" scope, which client the latest earlier question
   * named). It never selects an org for a client, never adds material and
   * bypasses none of the checks below: a client's orgId still comes from the
   * token, retrieval is still filtered by orgId, and clients still get no
   * sources.
   */
  history: z.array(HistoryTurn).max(MAX_HISTORY_TURNS).optional(),
  pillar: z.enum(PILLARS).optional(),
  /** Accepted and ignored: one answer style since 11 Dec 2026 (answer.ts STYLE_RULE). */
  format: z.enum(["bullets", "short"]).optional(),
  /**
   * Staff only; a client's scope is ignored (their own org, from the token).
   * "client": the orgId given. "all": every client. "auto" (the default for
   * staff who send no orgId): the server works out the client(s) from the
   * question (resolve.ts).
   */
  scope: z.enum(["client", "all", "auto"]).optional(),
  /**
   * Answer length (17 Dec call): "small" (the default, as before), "medium" or
   * "large". The page asks for small first and for the others when the reader
   * clicks them, with the same question, history and context.
   */
  length: z.enum(ANSWER_LENGTHS as [AnswerLength, ...AnswerLength[]]).optional(),
  /** Staff "auto" only: the orgs the conversation was last about, sent back by the page. Validated in resolve.ts. */
  contextOrgIds: z.array(z.string().min(1).max(128)).max(MAX_CONTEXT_ORGS).optional(),
});

/** Logged orgId for staff questions across every client. Never a real org id. */
export const ALL_CLIENTS = ALL_CLIENTS_ORG;

export async function handleAsk(deps: HandlerDeps, caller: Caller | null, data: unknown): Promise<AskResult> {
  if (!caller?.uid) throw new HttpsError("unauthenticated", "Sign in required");
  const input = validateInput(AskInput, data ?? {});
  const staff = STAFF.has(caller.role);
  const history = input.history ?? [];
  // Carried in the log extras so every path below asks and logs with it.
  const lengthExtra: LogExtra = input.length && input.length !== "small" ? { length: input.length } : {};

  if (!staff) {
    // Clients: scope "auto"/"client" and contextOrgIds are ignored; the org is
    // the token's. Asking for another org or for every client is refused, as
    // before.
    if (caller.role !== "client") throw new HttpsError("permission-denied", "Not permitted");
    if (input.scope === "all") {
      throw new HttpsError("permission-denied", "Only BeDeveloped staff can ask across all clients");
    }
    if (!deps.clientAccess) throw new HttpsError("failed-precondition", "The knowledge agent is not available yet");
    if (!caller.orgId) throw new HttpsError("permission-denied", "No organisation on this account");
    if (input.orgId && input.orgId !== caller.orgId) throw new HttpsError("permission-denied", "Not your organisation");
    // The internal BeDeveloped workspace is staff only, whatever a token says.
    if (caller.orgId === INTERNAL_ORG_ID) throw new HttpsError("permission-denied", "Not your organisation");
    const clientName = await clientNameFor(deps.db, caller.orgId);
    return askOne(
      deps,
      caller,
      { orgId: caller.orgId, clientName, question: input.question, pillar: input.pillar, history },
      lengthExtra,
    );
  }

  if (input.scope === "all") {
    if (input.orgId || input.pillar) {
      throw new HttpsError("invalid-argument", "An all-clients question takes no orgId or pillar");
    }
    return withResolved(await askMany(deps, caller, input.question, history, undefined, lengthExtra), {
      mode: "all",
      orgs: [],
    });
  }

  if (input.scope === "auto" || (input.scope === undefined && !input.orgId)) {
    return askAuto(deps, caller, input.question, history, input.contextOrgIds, input.pillar, lengthExtra);
  }

  if (!input.orgId) throw new HttpsError("invalid-argument", "orgId is required");
  const clientName = await clientNameFor(deps.db, input.orgId);
  const result = await askOne(deps, caller, {
    orgId: input.orgId,
    clientName,
    question: input.question,
    pillar: input.pillar,
    history,
  }, lengthExtra);
  return withResolved(result, {
    mode: input.orgId === INTERNAL_ORG_ID ? "internal" : "client",
    orgs: [{ id: input.orgId, name: clientName }],
  });
}

/**
 * Staff, scope "auto": resolve the client(s) in code (resolve.ts), then ask
 * one client, the named clients only, the internal workspace, or every client.
 */
async function askAuto(
  deps: HandlerDeps,
  caller: Caller,
  question: string,
  history: Turn[],
  contextOrgIds: string[] | undefined,
  pillar: (typeof PILLARS)[number] | undefined,
  lengthExtra: LogExtra = {},
): Promise<AskResult> {
  const orgs = await listNamedOrgs(deps.db);
  const resolution = resolveScope({
    question,
    historyQuestions: history.map((t) => t.question),
    contextOrgIds,
    orgs,
  });
  const resolved: ResolvedScope = { mode: resolution.mode, orgs: resolution.orgs };
  const logExtra: LogExtra = { resolvedMode: resolution.mode, resolvedFrom: resolution.from, ...lengthExtra };

  if (resolution.mode === "all") {
    return withResolved(await askMany(deps, caller, question, history, undefined, logExtra), resolved);
  }
  if (resolution.mode === "clients") {
    const ids = resolution.orgs.map((o) => o.id);
    return withResolved(await askMany(deps, caller, question, history, ids, logExtra), resolved);
  }
  const [org] = resolution.orgs;
  const result = await askOne(
    deps,
    caller,
    { orgId: org.id, clientName: org.name, question, pillar, history },
    logExtra,
  );
  return withResolved(result, resolved);
}

/** Which orgs an answer looked at; staff replies only (the page shows "Looked at: ..."). */
function withResolved(result: AskResult, resolved: ResolvedScope): AskResult {
  return { ...result, resolved };
}

type LogExtra = Pick<QueryLogEntry, "resolvedMode" | "resolvedFrom" | "length">;

/** One org: a client's own, or the one staff named or picked. Logged under that orgId. */
async function askOne(
  deps: HandlerDeps,
  caller: Caller,
  q: { orgId: string; clientName: string; question: string; pillar?: PillarKey; history: Turn[] },
  logExtra: LogExtra = {},
): Promise<AskResult> {
  const staff = STAFF.has(caller.role);
  // Second line behind the checks above: the internal workspace is staff only.
  if (q.orgId === INTERNAL_ORG_ID && !staff) throw new HttpsError("permission-denied", "Not your organisation");
  const started = Date.now();
  const pillar = q.pillar ?? null;
  const base = {
    orgId: q.orgId,
    uid: caller.uid,
    role: caller.role,
    question: q.question,
    pillar,
    turns: q.history.length,
    ...logExtra,
  };
  try {
    const result = await askKnowledge(deps, {
      orgId: q.orgId,
      clientName: q.clientName,
      question: q.question,
      pillar: pillar ?? undefined,
      includeSources: staff,
      history: q.history,
      staff,
      ...(logExtra.length ? { length: logExtra.length } : {}),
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

/**
 * Staff only: every client (orgIds omitted) or exactly the named ones. Logged
 * under the ALL_CLIENTS marker, with the orgIds list when restricted.
 */
async function askMany(
  deps: HandlerDeps,
  caller: Caller,
  question: string,
  history: Turn[],
  orgIds?: string[],
  logExtra: LogExtra = {},
): Promise<AskResult> {
  const started = Date.now();
  const base = {
    orgId: ALL_CLIENTS,
    uid: caller.uid,
    role: caller.role,
    question,
    pillar: null,
    turns: history.length,
    ...(orgIds ? { orgIds } : {}),
    ...logExtra,
  };
  try {
    const result = await askAcrossClients(deps, {
      question,
      history,
      ...(orgIds ? { orgIds } : {}),
      ...(logExtra.length ? { length: logExtra.length } : {}),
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

// ── knowledgeAdmin: tags, edits, versions, weekly report settings ─────────

const id = z.string().min(1).max(300);
const tagValues = z.record(z.string().min(1).max(60), z.array(z.string().max(200)).max(20));
const isoDayId = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "must be YYYY-MM-DD");

const AdminInput = z.discriminatedUnion("action", [
  z.object({ action: z.literal("listTags") }),
  z.object({ action: z.literal("upsertTag"), id: id.optional(), name: z.string().min(1).max(200), description: z.string().min(1).max(2000) }),
  z.object({ action: z.literal("setTagStatus"), id, status: z.enum(["active", "retired"]) }),
  z.object({
    action: z.literal("updateDocument"),
    recordId: id,
    title: z.string().min(1).max(400).optional(),
    customTags: tagValues.optional(),
  }),
  z.object({ action: z.literal("listVersions"), recordId: id }),
  z.object({ action: z.literal("getReportSettings") }),
  z.object({
    action: z.literal("setReportSettings"),
    weeklyEmail: z.boolean(),
    recipients: z.array(z.string().trim().max(254).pipe(z.email())).max(MAX_RECIPIENTS),
  }),
  z.object({ action: z.literal("listWeeklyReports"), limit: z.number().int().min(1).max(26).optional() }),
  z.object({ action: z.literal("getWeeklyReport"), id: isoDayId }),
]);

const ADMIN_WRITES = new Set(["upsertTag", "setTagStatus", "updateDocument", "setReportSettings"]);

export type AdminDeps = Pick<HandlerDeps, "db" | "embedder" | "now">;

export type AdminResult =
  | { tags: Tag[] }
  | { tag: Tag }
  | { record: RecordView }
  | { versions: KnowledgeVersion[] }
  | ReportSettings
  | { reports: WeeklyReportRow[] }
  | Awaited<ReturnType<typeof getWeeklyReport>>;

function asHttps(err: unknown): never {
  if (err instanceof TagError || err instanceof EditError) throw new HttpsError(err.code, err.message);
  throw err;
}

/**
 * The one new callable of the scope-gaps build. Every action needs BeDeveloped
 * staff; actions that change anything need role admin. Clients never pass.
 */
export async function handleAdmin(deps: AdminDeps, caller: Caller | null, data: unknown): Promise<AdminResult> {
  const who = requireStaff(caller);
  const action = (data as { action?: unknown } | null)?.action;
  if (typeof action === "string" && ADMIN_WRITES.has(action) && who.role !== "admin") {
    throw new HttpsError("permission-denied", "Admin only");
  }
  const input = validateInput(AdminInput, data ?? {});
  const now = (deps.now?.() ?? new Date()).toISOString();
  try {
    switch (input.action) {
      case "listTags":
        return { tags: await listTags(deps.db) };
      case "upsertTag":
        return {
          tag: await upsertTag(deps.db, { ...(input.id ? { id: input.id } : {}), name: input.name, description: input.description, by: who.uid, now }),
        };
      case "setTagStatus":
        return { tag: await setTagStatus(deps.db, { id: input.id, status: input.status, by: who.uid, now }) };
      case "updateDocument":
        return {
          record: await updateDocument(deps, {
            recordId: input.recordId,
            ...(input.title !== undefined ? { title: input.title } : {}),
            ...(input.customTags !== undefined ? { customTags: input.customTags } : {}),
            by: who.uid,
            now,
          }),
        };
      case "listVersions":
        return { versions: await listVersions(deps.db, input.recordId) };
      case "getReportSettings":
        return readReportSettings(deps.db);
      case "setReportSettings":
        return writeReportSettings(deps.db, { weeklyEmail: input.weeklyEmail, recipients: input.recipients }, who.uid, now);
      case "listWeeklyReports":
        return { reports: await listWeeklyReports(deps.db, input.limit ?? 12) };
      case "getWeeklyReport": {
        const report = await getWeeklyReport(deps.db, input.id);
        if (!report) throw new HttpsError("not-found", "Report not found");
        return report;
      }
    }
  } catch (err) {
    asHttps(err);
  }
}
