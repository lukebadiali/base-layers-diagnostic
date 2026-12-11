// Firestore vector store for the Client Knowledge Agent.
//
// One Firestore database, separated by orgId (Drive "Baselayers Agent"
// requirement: no per-client databases). Both collections are server-only;
// firestore.rules has no match for them, so client SDK access is denied.
//
//   knowledgeRecords/{orgId}__{pillar}  one per client per pillar: all 36 tags
//   knowledgeChunks/{auto}              embedded chunks + filterable tags
//
// Writing a record replaces the previous one for that client and pillar (or,
// for a general document, that client and title) in a single transaction. The
// previous chunks are KEPT with status "superseded" (23 Oct call: historical
// recommendations visible alongside the updated ones), and the record keeps a
// versions list. Retrieval reads "current" chunks, plus at most a few
// "superseded" ones for the same org, labelled as an earlier version.
//
//   knowledgeRecords/{orgId}__{pillar}         a Session Capture Form record
//   knowledgeRecords/{orgId}__doc__{slug}      a general document record

import { randomUUID } from "node:crypto";
import { FieldValue, type DocumentSnapshot, type Firestore, type Transaction } from "firebase-admin/firestore";
import { tagsLine } from "./tags";
import {
  CHUNKS_COLLECTION,
  INTERNAL_ORG_ID,
  RECORDS_COLLECTION,
  type Chunk,
  type CustomTagValues,
  type Description,
  type IngestKind,
  type KnowledgeStatus,
  type KnowledgeVersion,
  type ParsedForm,
  type PillarKey,
  type UploadMeta,
} from "./types";

/** The 36 signed-off tags, by the field name each is stored under. */
export const TAG_FIELDS = {
  // Admin at upload / system
  client: "client",
  documentType: "documentType",
  uploadedBy: "uploadedBy",
  uploadDate: "uploadedAt",
  status: "status",
  // Read from the form
  pillar: "pillar",
  sessionDate: "sessionDate",
  sessionName: "sessionName",
  attendees: "attendees",
  bedevelopedLead: "bedevelopedLeads",
  capturedBy: "capturedBy",
  sessionSummary: "sessionSummary",
  discussionTopic: "discussionTopic",
  keyPoint: "keyPoint",
  clientView: "clientView",
  challengeRaised: "challengeRaised",
  topicArea: "topicArea",
  recommendation: "recommendation",
  agreedStatus: "agreedStatus",
  nextSessionDate: "nextSessionDate",
  nextSessionFocus: "nextSessionFocus",
  preparationNeeded: "preparationNeeded",
  // AI, from the text
  jobTitles: "jobTitles",
  targetOrganisations: "targetOrganisations",
  competitors: "competitors",
  positionChange: "positionChanges",
  proofPoints: "proofPoints",
  associatedTerms: "associatedTerms",
  // AI overview
  mainPoints: "mainPoints",
  keyTakeaways: "keyTakeaways",
  commonThemes: "commonThemes",
  keyDecisions: "keyDecisions",
  pillarKeyPoints: "pillarKeyPoints",
  topicAreaKeyPoints: "topicAreaKeyPoints",
  openQuestions: "openQuestions",
  clientContext: "clientContext",
} as const;

export function recordId(orgId: string, pillar: PillarKey): string {
  return `${orgId}__${pillar}`;
}

/** Title as an id: lower case, runs of anything else as "-", at most 80 characters. */
export function slugify(title: string): string {
  return title
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80)
    .replace(/-+$/g, "");
}

export function documentRecordId(orgId: string, title: string): string {
  return `${orgId}__doc__${slugify(title)}`;
}

export interface RecordInput {
  meta: UploadMeta;
  /** Values for the admin-defined custom tags. */
  custom?: CustomTagValues;
  form: ParsedForm;
  description: Description;
  leads: string[];
  associatedTerms: string[];
  chunks: Chunk[];
  vectors: number[][];
  embeddingModel: string;
  describerModel: string;
  describerProvider?: string;
}

/** Document-level tags, shared by the record and each of its chunks. */
function documentTags(input: RecordInput) {
  const { meta, form, description: d } = input;
  return {
    orgId: meta.orgId,
    client: form.client,
    documentType: meta.documentType,
    uploadedBy: meta.uploadedBy,
    uploadedAt: meta.uploadedAt,
    status: "current" as KnowledgeStatus,
    pillar: form.pillar,
    pillarName: form.pillarName,
    sessionDate: form.sessionDate,
    sessionName: form.sessionName,
    attendees: form.attendees,
    bedevelopedLeads: input.leads,
    capturedBy: form.capturedBy,
    sessionSummary: form.summary,
    jobTitles: d.jobTitles,
    targetOrganisations: d.targetOrganisations,
    competitors: d.competitors,
    positionChanges: d.positionChanges,
    proofPoints: d.proofPoints,
    associatedTerms: input.associatedTerms,
    mainPoints: d.mainPoints,
    keyTakeaways: d.keyTakeaways,
    commonThemes: d.commonThemes,
    keyDecisions: d.keyDecisions,
    pillarKeyPoints: d.pillarKeyPoints,
    openQuestions: d.openQuestions,
    clientContext: d.clientContext,
  };
}

type Reader = Pick<Transaction, "get"> | Firestore;

async function read<T>(r: Reader, q: { get(): Promise<T> }): Promise<T> {
  return "runTransaction" in r ? q.get() : (r as Pick<Transaction, "get">).get(q as never) as Promise<T>;
}

/**
 * The live chunks of one record. Chunks written before records had ids
 * (legacy form records) carry no recordId; they are matched by orgId + pillar
 * when legacyPillar is given, and never when they belong to a document.
 */
export async function currentChunkDocs(
  r: Reader,
  db: Firestore,
  recordId: string,
  orgId: string,
  legacyPillar?: PillarKey,
): Promise<DocumentSnapshot[]> {
  const col = db.collection(CHUNKS_COLLECTION);
  const byId = (await read(r, col.where("recordId", "==", recordId))).docs.filter((d) => d.get("status") === "current");
  if (!legacyPillar) return byId;
  const legacy = (await read(r, col.where("orgId", "==", orgId).where("pillar", "==", legacyPillar))).docs.filter(
    (d) => d.get("status") === "current" && !d.get("recordId") && d.get("documentType") !== "document",
  );
  const seen = new Set(byId.map((d) => d.id));
  return [...byId, ...legacy.filter((d) => !seen.has(d.id))];
}

/** The versions held on a record; a record from before versions is treated as one version. */
export function versionsOf(data: Record<string, unknown> | undefined): KnowledgeVersion[] {
  if (!data) return [];
  if (Array.isArray(data.versions)) return data.versions as KnowledgeVersion[];
  return [
    {
      uploadId: typeof data.uploadId === "string" ? data.uploadId : "legacy",
      sourceFileName: String(data.sourceFileName ?? ""),
      ...(typeof data.sessionDate === "string" && data.sessionDate ? { sessionDate: data.sessionDate } : {}),
      uploadedAt: String(data.uploadedAt ?? ""),
      uploadedBy: String(data.uploadedBy ?? ""),
      chunkCount: Number(data.chunkCount ?? 0),
    },
  ];
}

/**
 * Versions with the uploader's name (or email) from users/{uid}, so staff see
 * a person rather than an account id (live check, 11 Dec 2026). Unknown
 * accounts keep the id.
 */
export async function withUploaderNames(db: Firestore, versions: KnowledgeVersion[]): Promise<KnowledgeVersion[]> {
  const uids = [...new Set(versions.map((v) => v.uploadedBy).filter((u) => u && u.length <= 128 && !u.includes("/")))];
  if (!uids.length) return versions;
  const snaps = await Promise.all(uids.map((u) => db.collection("users").doc(u).get()));
  const names = new Map<string, string>();
  for (const s of snaps) {
    if (!s.exists) continue;
    const name = String(s.get("name") ?? "").trim() || String(s.get("email") ?? "").trim();
    if (name) names.set(s.id, name);
  }
  return versions.map((v) => (names.has(v.uploadedBy) ? { ...v, uploadedByName: names.get(v.uploadedBy) } : v));
}

interface VersionedWrite {
  recordId: string;
  orgId: string;
  legacyPillar?: PillarKey;
  record: Record<string, unknown>;
  chunks: Array<Record<string, unknown>>;
  vectors: number[][];
  version: KnowledgeVersion;
}

/**
 * One transaction: the record's live chunks become "superseded" (kept, with
 * supersededAt and supersededBy = the new upload), the new chunks are written
 * as "current", and the record is rewritten with the new version appended.
 */
async function writeVersioned(db: Firestore, w: VersionedWrite): Promise<{ written: number; superseded: number }> {
  if (w.chunks.length !== w.vectors.length) throw new Error("Chunk and vector counts differ");
  if (w.chunks.length > 400) throw new Error(`Too many chunks for one transaction (${w.chunks.length})`);
  const chunksCol = db.collection(CHUNKS_COLLECTION);
  const recordRef = db.collection(RECORDS_COLLECTION).doc(w.recordId);
  const at = w.version.uploadedAt;

  return db.runTransaction(async (tx) => {
    const prev = await tx.get(recordRef);
    const live = await currentChunkDocs(tx, db, w.recordId, w.orgId, w.legacyPillar);
    const prior = versionsOf(prev.exists ? (prev.data() as Record<string, unknown>) : undefined);
    const prevUploadId = prior.find((v) => !v.supersededAt)?.uploadId ?? prior[prior.length - 1]?.uploadId ?? "legacy";

    live.forEach((doc) =>
      tx.update(doc.ref, {
        status: "superseded" satisfies KnowledgeStatus,
        supersededAt: at,
        supersededBy: w.version.uploadId,
        recordId: w.recordId,
        uploadId: (doc.get("uploadId") as string | undefined) ?? prevUploadId,
      }),
    );
    w.chunks.forEach((c, i) => {
      tx.set(chunksCol.doc(), {
        ...c,
        recordId: w.recordId,
        uploadId: w.version.uploadId,
        status: "current" satisfies KnowledgeStatus,
        embedding: FieldValue.vector(w.vectors[i]),
      });
    });
    tx.set(recordRef, {
      ...w.record,
      recordId: w.recordId,
      status: "current" satisfies KnowledgeStatus,
      versions: [...prior.map((v) => (v.supersededAt ? v : { ...v, supersededAt: at })), w.version],
      updatedAt: FieldValue.serverTimestamp(),
    });
    return { written: w.chunks.length, superseded: live.length };
  });
}

function chunkDoc(base: Record<string, unknown>, c: Chunk, custom: CustomTagValues): Record<string, unknown> {
  return { ...base, ...c.tags, kind: c.kind, text: c.text, tagsLine: tagsLine(custom), tags: { custom } };
}

export async function replaceRecord(db: Firestore, input: RecordInput): Promise<{ written: number; deleted: number }> {
  const { meta, form, description: d, chunks } = input;
  const custom = input.custom ?? {};
  const docTags = documentTags(input);
  const id = recordId(meta.orgId, form.pillar);
  const uploadId = meta.uploadId ?? randomUUID();
  const { written, superseded } = await writeVersioned(db, {
    recordId: id,
    orgId: meta.orgId,
    legacyPillar: form.pillar,
    chunks: chunks.map((c) => chunkDoc(docTags, c, custom)),
    vectors: input.vectors,
    version: {
      uploadId,
      sourceFileName: meta.sourceFileName,
      ...(form.sessionDate ? { sessionDate: form.sessionDate } : {}),
      uploadedAt: meta.uploadedAt,
      uploadedBy: meta.uploadedBy,
      chunkCount: chunks.length,
    },
    record: {
      ...docTags,
      kind: "session_form" satisfies IngestKind,
      title: form.sessionName || form.pillarName || `Pillar ${form.pillar}`,
      uploadId,
      tags: { custom },
      topicAreaKeyPoints: d.topicAreaKeyPoints,
      discussion: form.discussion.map((row, i) => {
        const x = d.discussion.find((e) => e.index === i);
        return {
          discussionTopic: row.topic,
          keyPoint: row.keyPoints,
          clientView: x?.clientViews ?? [],
          challengeRaised: x?.challengesRaised ?? [],
          topicArea: x?.topicArea ?? "Other",
        };
      }),
      recommendations: chunks
        .filter((c) => c.kind === "recommendation")
        .map((c) => ({ topicArea: c.tags.topicArea, recommendation: c.tags.recommendation, agreedStatus: c.tags.agreedStatus })),
      nextSessionDate: form.nextSession.date,
      nextSessionFocus: form.nextSession.focus,
      preparationNeeded: form.nextSession.preparation,
      sourceFileName: meta.sourceFileName,
      chunkCount: chunks.length,
      embeddingModel: input.embeddingModel,
      describerModel: input.describerModel,
      describerProvider: input.describerProvider ?? "",
    },
  });
  // "deleted" keeps its name for the upload log: it now counts chunks superseded.
  return { written, deleted: superseded };
}

export interface DocumentRecordInput {
  meta: UploadMeta;
  recordId: string;
  title: string;
  pillar?: PillarKey | null;
  description: Description;
  custom?: CustomTagValues;
  chunks: Chunk[];
  vectors: number[][];
  embeddingModel: string;
  describerModel: string;
  describerProvider?: string;
}

/** A general document: same versioning as a form, keyed by org and title. */
export async function replaceDocumentRecord(
  db: Firestore,
  input: DocumentRecordInput,
): Promise<{ written: number; deleted: number }> {
  const { meta, description: d } = input;
  const custom = input.custom ?? {};
  const uploadId = meta.uploadId ?? randomUUID();
  const date = meta.uploadedAt.slice(0, 10);
  const base = {
    orgId: meta.orgId,
    client: meta.clientName,
    documentType: "document",
    uploadedBy: meta.uploadedBy,
    uploadedAt: meta.uploadedAt,
    pillar: input.pillar ?? null,
    // sessionName / sessionDate carry the title and upload date so sources and
    // the "later Date wins" rule work for documents as for forms.
    sessionName: input.title,
    sessionDate: date,
    title: input.title,
    jobTitles: d.jobTitles,
    targetOrganisations: d.targetOrganisations,
    competitors: d.competitors,
    positionChanges: d.positionChanges,
    proofPoints: d.proofPoints,
    mainPoints: d.mainPoints,
    keyTakeaways: d.keyTakeaways,
    commonThemes: d.commonThemes,
    keyDecisions: d.keyDecisions,
    pillarKeyPoints: d.pillarKeyPoints,
    openQuestions: d.openQuestions,
    clientContext: d.clientContext,
  };
  const { written, superseded } = await writeVersioned(db, {
    recordId: input.recordId,
    orgId: meta.orgId,
    chunks: input.chunks.map((c) => chunkDoc(base, c, custom)),
    vectors: input.vectors,
    version: {
      uploadId,
      sourceFileName: meta.sourceFileName,
      uploadedAt: meta.uploadedAt,
      uploadedBy: meta.uploadedBy,
      chunkCount: input.chunks.length,
    },
    record: {
      ...base,
      kind: "document" satisfies IngestKind,
      titleKey: slugify(input.title),
      uploadId,
      tags: { custom },
      topicAreaKeyPoints: d.topicAreaKeyPoints,
      sourceFileName: meta.sourceFileName,
      chunkCount: input.chunks.length,
      embeddingModel: input.embeddingModel,
      describerModel: input.describerModel,
      describerProvider: input.describerProvider ?? "",
    },
  });
  return { written, deleted: superseded };
}

/**
 * The record a document title belongs to for this org: the one whose title
 * (after any rename) has this slug, else the id the slug gives. Uploading the
 * same title again replaces it (27 Oct: stable names replace).
 */
export async function resolveDocumentRecordId(db: Firestore, orgId: string, title: string): Promise<string> {
  const key = slugify(title);
  const snap = await db.collection(RECORDS_COLLECTION).where("orgId", "==", orgId).where("titleKey", "==", key).get();
  const hit = snap.docs.find((d) => d.get("documentType") === "document");
  return hit ? hit.id : documentRecordId(orgId, title);
}

/**
 * Archive or restore everything held for a client (a client leaving Base
 * Layers loses access; restorable if they return). Retrieval only reads
 * "current" (and, labelled, "superseded") chunks, so archived ones are out.
 *
 * Superseded chunks are archived too, remembering what they were
 * (archivedFrom), so a restore returns them to "superseded", never "current".
 */
export async function setOrgKnowledgeStatus(
  db: Firestore,
  orgId: string,
  status: "current" | "archived",
): Promise<number> {
  const updates: Array<{ ref: DocumentSnapshot["ref"]; data: Record<string, unknown> }> = [];
  for (const d of (await db.collection(RECORDS_COLLECTION).where("orgId", "==", orgId).get()).docs) {
    updates.push({ ref: d.ref, data: { status } });
  }
  for (const d of (await db.collection(CHUNKS_COLLECTION).where("orgId", "==", orgId).get()).docs) {
    const cur = d.get("status") as KnowledgeStatus | undefined;
    if (status === "archived") {
      if (cur === "archived") continue;
      updates.push({ ref: d.ref, data: { status: "archived", archivedFrom: cur === "superseded" ? "superseded" : "current" } });
    } else {
      if (cur !== "archived") continue;
      const back = d.get("archivedFrom") === "superseded" ? "superseded" : "current";
      updates.push({ ref: d.ref, data: { status: back, archivedFrom: null } });
    }
  }
  for (let i = 0; i < updates.length; i += 400) {
    const batch = db.batch();
    updates.slice(i, i + 400).forEach((u) => batch.update(u.ref, u.data));
    await batch.commit();
  }
  return updates.length;
}

/**
 * Every org with live (not archived) knowledge, for staff questions across all
 * clients. The internal BeDeveloped workspace is never one of them.
 */
export async function orgsWithKnowledge(db: Firestore): Promise<string[]> {
  const snap = await db.collection(RECORDS_COLLECTION).where("status", "==", "current").get();
  return [...new Set(snap.docs.map((d) => d.get("orgId") as string))].filter((o) => o && o !== INTERNAL_ORG_ID).sort();
}

/** What a client's agent holds right now: whether anything is live, and the pillars it covers (forms and documents). */
export async function liveKnowledge(db: Firestore, orgId: string): Promise<{ any: boolean; pillars: PillarKey[] }> {
  const snap = await db
    .collection(RECORDS_COLLECTION)
    .where("orgId", "==", orgId)
    .where("status", "==", "current")
    .get();
  const pillars = [...new Set(snap.docs.map((d) => d.get("pillar") as PillarKey | null).filter((p): p is PillarKey => !!p))];
  return { any: snap.size > 0, pillars };
}

/** Pillars with current knowledge for a client, so the agent can say a pillar is not covered yet. */
export async function coveredPillars(db: Firestore, orgId: string): Promise<PillarKey[]> {
  return (await liveKnowledge(db, orgId)).pillars;
}

/** Fields every coverage row carries (scope gaps, section 3). */
export interface RecordSummary {
  recordId: string;
  kind: IngestKind;
  title: string;
  versions: KnowledgeVersion[];
}

export interface PillarCoverage extends RecordSummary {
  pillar: PillarKey;
  pillarName: string;
  status: KnowledgeStatus;
  sessionDate: string;
  sessionName: string;
  sourceFileName: string;
  uploadedAt: string;
  chunkCount: number;
  /** Custom tag values on the record, so admins can edit them on forms too. */
  customTags: CustomTagValues;
}

export interface DocumentCoverage extends RecordSummary {
  kind: "document";
  pillar: PillarKey | null;
  status: KnowledgeStatus;
  sourceFileName: string;
  uploadedAt: string;
  chunkCount: number;
  customTags: CustomTagValues;
}

export interface OrgCoverage {
  /** "none" when nothing has ever been uploaded; "archived" when every record is archived. */
  status: KnowledgeStatus | "none";
  pillars: PillarCoverage[];
  /** General documents, newest upload first. */
  documents: DocumentCoverage[];
}

const PILLAR_ORDER: PillarKey[] = ["review", "1", "2", "3", "4", "5", "6", "7", "8", "9", "10"];

/** What the agent holds for one client, one row per pillar record, in pillar order. */
export async function orgCoverage(db: Firestore, orgId: string): Promise<OrgCoverage> {
  const snap = await db.collection(RECORDS_COLLECTION).where("orgId", "==", orgId).get();
  const isDoc = (d: DocumentSnapshot) => d.get("documentType") === "document";
  const customOf = (d: DocumentSnapshot) => ((d.get("tags") as { custom?: CustomTagValues } | undefined)?.custom ?? {});
  const documents: DocumentCoverage[] = snap.docs
    .filter(isDoc)
    .map((d) => ({
      recordId: d.id,
      kind: "document" as const,
      title: String(d.get("title") ?? ""),
      versions: versionsOf(d.data() as Record<string, unknown>),
      pillar: (d.get("pillar") as PillarKey | null) ?? null,
      status: d.get("status") as KnowledgeStatus,
      sourceFileName: (d.get("sourceFileName") as string) ?? "",
      uploadedAt: (d.get("uploadedAt") as string) ?? "",
      chunkCount: (d.get("chunkCount") as number) ?? 0,
      customTags: customOf(d),
    }))
    .sort((a, b) => (a.uploadedAt < b.uploadedAt ? 1 : a.uploadedAt > b.uploadedAt ? -1 : 0));
  const pillars = snap.docs
    .filter((d) => !isDoc(d))
    .map((d) => ({
      recordId: d.id,
      kind: "session_form" as const,
      title: String(d.get("title") ?? d.get("sessionName") ?? ""),
      versions: versionsOf(d.data() as Record<string, unknown>),
      pillar: d.get("pillar") as PillarKey,
      pillarName: (d.get("pillarName") as string) ?? "",
      status: d.get("status") as KnowledgeStatus,
      sessionDate: (d.get("sessionDate") as string) ?? "",
      sessionName: (d.get("sessionName") as string) ?? "",
      sourceFileName: (d.get("sourceFileName") as string) ?? "",
      uploadedAt: (d.get("uploadedAt") as string) ?? "",
      chunkCount: (d.get("chunkCount") as number) ?? 0,
      customTags: customOf(d),
    }))
    .sort((a, b) => PILLAR_ORDER.indexOf(a.pillar) - PILLAR_ORDER.indexOf(b.pillar));
  const named = await withUploaderNames(db, [...pillars, ...documents].flatMap((r) => r.versions));
  const nameOf = new Map(named.map((v) => [v.uploadedBy, v.uploadedByName]));
  for (const r of [...pillars, ...documents]) {
    r.versions = r.versions.map((v) => (nameOf.get(v.uploadedBy) ? { ...v, uploadedByName: nameOf.get(v.uploadedBy) } : v));
  }
  const all = [...pillars, ...documents];
  const status = !all.length ? "none" : all.some((p) => p.status === "current") ? "current" : "archived";
  return { status, pillars, documents };
}
