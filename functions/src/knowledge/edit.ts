// Edit after upload (27 Oct call: edit titles and tags without re-uploading).
//
// knowledgeAdmin "updateDocument" changes a record's title (general documents
// only: a form's title comes from the form) and/or its custom tag values. The
// record and its CURRENT chunks are updated: each chunk's context line and
// Tags line are rewritten and the chunk is re-embedded, so retrieval sees the
// edit. Superseded chunks keep the wording of their own version.

import type { Firestore } from "firebase-admin/firestore";
import { FieldValue } from "firebase-admin/firestore";
import { documentHeader, rebuildChunkText } from "./chunker";
import type { Embedder } from "./embedder";
import { currentChunkDocs, slugify, versionsOf, withUploaderNames } from "./store";
import { cleanLine, listCustomTags, normaliseCustomValues, tagKey, tagsLine } from "./tags";
import {
  RECORDS_COLLECTION,
  type CustomTagValues,
  type IngestKind,
  type KnowledgeStatus,
  type KnowledgeVersion,
  type PillarKey,
} from "./types";

export const MAX_TITLE = 200;

export class EditError extends Error {
  constructor(
    readonly code: "invalid-argument" | "not-found" | "already-exists" | "failed-precondition",
    message: string,
  ) {
    super(message);
  }
}

export interface RecordView {
  recordId: string;
  orgId: string;
  kind: IngestKind;
  title: string;
  pillar: PillarKey | null;
  status: KnowledgeStatus;
  customTags: CustomTagValues;
  chunkCount: number;
  versions: KnowledgeVersion[];
}

function viewOf(id: string, d: Record<string, unknown>): RecordView {
  const kind: IngestKind = d.documentType === "document" ? "document" : "session_form";
  return {
    recordId: id,
    orgId: String(d.orgId ?? ""),
    kind,
    title: String(d.title ?? d.sessionName ?? ""),
    pillar: (d.pillar as PillarKey | null | undefined) ?? null,
    status: (d.status as KnowledgeStatus) ?? "current",
    customTags: ((d.tags as { custom?: CustomTagValues } | undefined)?.custom ?? {}) as CustomTagValues,
    chunkCount: Number(d.chunkCount ?? 0),
    versions: versionsOf(d),
  };
}

async function loadRecord(db: Firestore, recordId: string): Promise<Record<string, unknown>> {
  const snap = await db.collection(RECORDS_COLLECTION).doc(recordId).get();
  if (!snap.exists) throw new EditError("not-found", "Record not found");
  return (snap.data() ?? {}) as Record<string, unknown>;
}

export async function listVersions(db: Firestore, recordId: string): Promise<KnowledgeVersion[]> {
  return withUploaderNames(db, versionsOf(await loadRecord(db, recordId)));
}

/** Title as typed by an admin: one line, control characters out, 1..200 characters. */
export function cleanTitle(raw: string): string {
  const t = cleanLine(raw);
  if (!t || t.length > MAX_TITLE) throw new EditError("invalid-argument", `Title must be 1 to ${MAX_TITLE} characters`);
  if (!slugify(t)) throw new EditError("invalid-argument", "Title must contain letters or numbers");
  return t;
}

export async function updateDocument(
  deps: { db: Firestore; embedder: Embedder },
  input: { recordId: string; title?: string; customTags?: Record<string, string[]>; by: string; now: string },
): Promise<RecordView> {
  const { db } = deps;
  const data = await loadRecord(db, input.recordId);
  const view = viewOf(input.recordId, data);
  if (view.status === "archived") throw new EditError("failed-precondition", "This client's knowledge is archived. Restore it first.");
  if (input.title === undefined && input.customTags === undefined) {
    throw new EditError("invalid-argument", "Nothing to change: give a title or customTags");
  }

  let title = view.title;
  if (input.title !== undefined) {
    if (view.kind !== "document") throw new EditError("invalid-argument", "A form's title comes from the form; re-upload it to change it");
    title = cleanTitle(input.title);
    const key = slugify(title);
    const clash = await db.collection(RECORDS_COLLECTION).where("orgId", "==", view.orgId).where("titleKey", "==", key).get();
    if (clash.docs.some((d) => d.id !== input.recordId)) {
      throw new EditError("already-exists", "Another document for this client already has that title");
    }
  }

  let custom = view.customTags;
  if (input.customTags !== undefined) {
    // Any defined custom tag (active or retired) may be kept; unknown names are refused.
    const names = (await listCustomTags(db)).map((t) => t.name);
    const known = new Set(names.map(tagKey));
    const unknown = Object.keys(input.customTags).filter((k) => !known.has(tagKey(k)));
    if (unknown.length) throw new EditError("invalid-argument", `Unknown tag: ${unknown.map((u) => cleanLine(u).slice(0, 60)).join(", ")}`);
    custom = normaliseCustomValues(input.customTags, names);
  }

  const legacyPillar = view.kind === "session_form" && view.pillar ? view.pillar : undefined;
  const chunks = await currentChunkDocs(db, db, input.recordId, view.orgId, legacyPillar);
  const line = tagsLine(custom);
  const header =
    view.kind === "document"
      ? documentHeader({
          clientName: String(data.client ?? ""),
          title,
          pillar: view.pillar,
          date: String(data.sessionDate ?? String(data.uploadedAt ?? "").slice(0, 10)),
        })
      : undefined;
  const texts = chunks.map((c) =>
    rebuildChunkText(String(c.get("text") ?? ""), String(c.get("tagsLine") ?? ""), line, header),
  );
  // Embed first: if it fails nothing has been written.
  const vectors = texts.length ? await deps.embedder.embed(texts) : [];

  for (let i = 0; i < chunks.length; i += 400) {
    const batch = db.batch();
    chunks.slice(i, i + 400).forEach((c, j) => {
      const k = i + j;
      batch.update(c.ref, {
        text: texts[k],
        embedding: FieldValue.vector(vectors[k]),
        tagsLine: line,
        tags: { custom },
        recordId: input.recordId,
        ...(view.kind === "document" ? { title, sessionName: title } : {}),
      });
    });
    await batch.commit();
  }

  const update: Record<string, unknown> = { tags: { custom }, editedAt: input.now, editedBy: input.by };
  if (view.kind === "document") Object.assign(update, { title, sessionName: title, titleKey: slugify(title) });
  await db.collection(RECORDS_COLLECTION).doc(input.recordId).update(update);
  return { ...view, title, customTags: custom };
}
