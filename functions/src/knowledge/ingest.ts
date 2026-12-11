// Ingest pipelines.
//   Session Capture Form: .docx -> parse -> describe -> chunk -> embed -> store.
//   General document:     .docx/.pdf/.txt/.md -> text -> describe -> chunk by size -> embed -> store.
// Both keep the previous version's chunks as "superseded" (store.ts).

import type { Firestore } from "firebase-admin/firestore";
import type { Describer } from "./describer";
import { readDocx } from "./docx";
import type { Embedder } from "./embedder";
import { extractDocumentText } from "./extract";
import { bedevelopedLeads, FormError, parseSessionForm, sameClient } from "./form";
import { buildChunks, buildDocumentChunks } from "./chunker";
import { recordId, replaceDocumentRecord, replaceRecord, resolveDocumentRecordId } from "./store";
import type { CustomTagDef } from "./tags";
import {
  BEDEVELOPED_STAFF,
  INTERNAL_ORG_ID,
  type Description,
  type IngestKind,
  type PillarKey,
  type UploadMeta,
} from "./types";

export interface IngestDeps {
  db: Firestore;
  describer: Describer;
  embedder: Embedder;
  staff?: string[];
  /** George's term library, once supplied: returns matching associated terms for a text. */
  matchTerms?: (text: string) => string[];
  /** The ACTIVE custom tags, for the describer. Absent or empty: no custom tags. */
  customTags?: CustomTagDef[];
}

export interface IngestResult {
  orgId: string;
  /** null for a document uploaded without a pillar. */
  pillar: PillarKey | null;
  /** The form's session date; a document's upload date. */
  sessionDate: string;
  chunks: number;
  /** Chunks of the previous version, now kept as superseded. */
  replacedChunks: number;
  recordId: string;
  kind: IngestKind;
  /** Documents only. */
  title?: string;
}

/** Most chunks one document may produce (store transaction cap is 400). */
export const MAX_DOCUMENT_CHUNKS = 300;

const EMPTY_DESCRIPTION: Description = {
  jobTitles: [],
  targetOrganisations: [],
  competitors: [],
  positionChanges: [],
  proofPoints: [],
  mainPoints: [],
  keyTakeaways: [],
  commonThemes: [],
  keyDecisions: [],
  pillarKeyPoints: [],
  topicAreaKeyPoints: [],
  openQuestions: [],
  clientContext: "",
  discussion: [],
  recommendationAreas: [],
};

/**
 * The internal workspace holds BeDeveloped's own forms, whose Client field
 * names BeDeveloped. Every real client's form must name that client.
 */
function formIsFor(formClient: string, meta: UploadMeta): boolean {
  if (meta.orgId === INTERNAL_ORG_ID) return sameClient(formClient, "BeDeveloped") || sameClient(formClient, meta.clientName);
  return sameClient(formClient, meta.clientName);
}

export async function ingestSessionForm(deps: IngestDeps, file: Buffer, meta: UploadMeta): Promise<IngestResult> {
  const form = parseSessionForm(readDocx(file));
  if (!formIsFor(form.client, meta)) {
    throw new FormError(`Form is for "${form.client}" but was uploaded to "${meta.clientName}". Upload stopped.`);
  }
  const leads = bedevelopedLeads(form.attendees, deps.staff ?? BEDEVELOPED_STAFF);
  const customTags = deps.customTags ?? [];
  const { description, provider, customTags: custom = {} } = await deps.describer.describe(
    form,
    customTags.length ? customTags : undefined,
  );
  const chunks = buildChunks(form, description, leads, custom);
  const vectors = await deps.embedder.embed(chunks.map((c) => c.text));
  const associatedTerms = deps.matchTerms ? [...new Set(chunks.flatMap((c) => deps.matchTerms!(c.text)))] : [];

  const { written, deleted } = await replaceRecord(deps.db, {
    meta,
    form,
    description,
    custom,
    leads,
    associatedTerms,
    chunks,
    vectors,
    embeddingModel: deps.embedder.model,
    describerModel: deps.describer.model,
    describerProvider: provider,
  });
  return {
    orgId: meta.orgId,
    pillar: form.pillar,
    sessionDate: form.sessionDate,
    chunks: written,
    replacedChunks: deleted,
    recordId: recordId(meta.orgId, form.pillar),
    kind: "session_form",
  };
}

export async function ingestDocument(
  deps: IngestDeps,
  file: Buffer,
  meta: UploadMeta,
  doc: { title: string; pillar?: PillarKey },
): Promise<IngestResult> {
  const text = await extractDocumentText(file, meta.sourceFileName);
  const customTags = deps.customTags ?? [];
  const described = deps.describer.describeDocument
    ? await deps.describer.describeDocument(
        { title: doc.title, clientName: meta.clientName, text, ...(doc.pillar ? { pillar: doc.pillar } : {}) },
        customTags.length ? customTags : undefined,
      )
    : { description: EMPTY_DESCRIPTION, provider: "" };
  const custom = described.customTags ?? {};
  const date = meta.uploadedAt.slice(0, 10);
  const chunks = buildDocumentChunks({
    clientName: meta.clientName,
    title: doc.title,
    pillar: doc.pillar ?? null,
    date,
    text,
    description: described.description,
    custom,
  });
  if (chunks.length > MAX_DOCUMENT_CHUNKS) {
    throw new FormError(`The document is too long (${chunks.length} passages; at most ${MAX_DOCUMENT_CHUNKS}). Split it and upload the parts.`);
  }
  const vectors = await deps.embedder.embed(chunks.map((c) => c.text));
  const id = await resolveDocumentRecordId(deps.db, meta.orgId, doc.title);
  const { written, deleted } = await replaceDocumentRecord(deps.db, {
    meta: { ...meta, documentType: "document" },
    recordId: id,
    title: doc.title,
    pillar: doc.pillar ?? null,
    description: described.description,
    custom,
    chunks,
    vectors,
    embeddingModel: deps.embedder.model,
    describerModel: deps.describer.model,
    describerProvider: described.provider,
  });
  return {
    orgId: meta.orgId,
    pillar: doc.pillar ?? null,
    sessionDate: date,
    chunks: written,
    replacedChunks: deleted,
    recordId: id,
    kind: "document",
    title: doc.title,
  };
}
