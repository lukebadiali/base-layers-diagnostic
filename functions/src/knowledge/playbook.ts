// Client playbooks (Luke, 16 and 17 Dec 2026): one long document per client
// covering the review and the ten Base Layers pillars, re-uploaded every month
// in place of the eleven Session Capture Forms.
//
// A playbook is split on its "Pillar N: <name>" headings. Text before the first
// pillar (about, executive overview, pillars at a glance, progress) and any
// closing "Roadmap, actions and ways of working" section become the Review
// record. Each part is then ingested like an "Other document" with its pillar
// set, so the describer tags it with that pillar's topic areas and every chunk
// carries the pillar. Records are kept under a fixed title per pillar
// ("Playbook: Pillar 3: ..."), so next month's playbook replaces each pillar's
// record (overwrite rule) whatever the file is called, and History keeps the
// earlier version.

import { buildDocumentChunks, pillarTitle } from "./chunker";
import { extractDocumentText } from "./extract";
import { FormError } from "./form";
import { MAX_DOCUMENT_CHUNKS, type IngestDeps, type IngestResult } from "./ingest";
import { replaceDocumentRecord, resolveDocumentRecordId } from "./store";
import type { Description, PillarKey, UploadMeta } from "./types";

export interface PlaybookSection {
  pillar: PillarKey;
  /** The heading as written in the playbook ("Pillar 3: Demand Generation and Behavioural Drivers"), or "Overview and roadmap". */
  heading: string;
  text: string;
}

/** A section shorter than this (after its heading) holds nothing worth a record. */
export const MIN_SECTION_CHARS = 200;
/** Describer calls in flight at once; a playbook has up to eleven sections. */
export const DESCRIBE_CONCURRENCY = 4;

const PILLAR_HEADING = /^Pillar\s+(10|[1-9])\s*[:.\-–—]\s*(.+)$/i;
const ROADMAP_HEADING = /^Roadmap\b.*$/i;

/**
 * Split a playbook's text (paragraphs separated by blank lines) into the
 * Review part and one part per pillar heading. Headings must be a paragraph
 * of their own; a pillar named twice keeps both parts, joined.
 */
export function splitPlaybook(text: string): PlaybookSection[] {
  const paras = text.split(/\n{2,}/).map((p) => p.trim());
  const heads: Array<{ at: number; pillar: PillarKey; heading: string }> = [];
  paras.forEach((p, i) => {
    const m = PILLAR_HEADING.exec(p);
    if (m && p.length <= 120) heads.push({ at: i, pillar: m[1] as PillarKey, heading: p });
  });
  if (!heads.length) return [];

  // A closing roadmap section after the last pillar belongs to the overview.
  const lastHead = heads[heads.length - 1].at;
  let roadmapAt = -1;
  for (let i = paras.length - 1; i > lastHead; i--) {
    if (ROADMAP_HEADING.test(paras[i]) && paras[i].length <= 120) {
      roadmapAt = i;
      break;
    }
  }
  const end = roadmapAt >= 0 ? roadmapAt : paras.length;
  const body = (from: number, to: number) => paras.slice(from, to).filter(Boolean).join("\n\n");

  const byPillar = new Map<PillarKey, PlaybookSection>();
  const add = (s: PlaybookSection) => {
    const prev = byPillar.get(s.pillar);
    byPillar.set(s.pillar, prev ? { ...prev, text: `${prev.text}\n\n${s.text}` } : s);
  };

  const overview = [body(0, heads[0].at), roadmapAt >= 0 ? body(roadmapAt, paras.length) : ""].filter(Boolean).join("\n\n");
  if (overview) add({ pillar: "review", heading: "Overview and roadmap", text: overview });
  heads.forEach((hd, k) => {
    const to = k + 1 < heads.length ? heads[k + 1].at : end;
    add({ pillar: hd.pillar, heading: hd.heading, text: body(hd.at, to) });
  });

  return [...byPillar.values()].filter((s) => s.text.length - s.heading.length >= MIN_SECTION_CHARS);
}

/** The record title for one part: fixed per pillar, so a new playbook replaces it. */
export function playbookRecordTitle(base: string, pillar: PillarKey): string {
  return `${base}: ${pillar === "review" ? "Overview and roadmap" : pillarTitle(pillar)}`;
}

const ORDER: PillarKey[] = ["review", "1", "2", "3", "4", "5", "6", "7", "8", "9", "10"];

async function inBatches<T, R>(items: T[], size: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  for (let i = 0; i < items.length; i += size) out.push(...(await Promise.all(items.slice(i, i + size).map(fn))));
  return out;
}

export interface PlaybookIngestResult extends IngestResult {
  sections: Array<{ pillar: PillarKey; title: string; chunks: number; recordId: string }>;
}

export async function ingestPlaybook(
  deps: IngestDeps,
  file: Buffer,
  meta: UploadMeta,
  opts: { title?: string } = {},
): Promise<PlaybookIngestResult> {
  const text = await extractDocumentText(file, meta.sourceFileName);
  const sections = splitPlaybook(text).sort((a, b) => ORDER.indexOf(a.pillar) - ORDER.indexOf(b.pillar));
  if (!sections.length) {
    throw new FormError('No pillar headings were found. A playbook needs headings such as "Pillar 1: Strategy, ICP and Market Positioning".');
  }
  const base = opts.title?.trim() || "Playbook";
  const customTags = deps.customTags ?? [];
  const date = meta.uploadedAt.slice(0, 10);

  // Describe and chunk every part first, so a failure stores nothing.
  const prepared = await inBatches(sections, DESCRIBE_CONCURRENCY, async (s) => {
    const title = playbookRecordTitle(base, s.pillar);
    const described = deps.describer.describeDocument
      ? await deps.describer.describeDocument(
          { title, clientName: meta.clientName, text: s.text, pillar: s.pillar },
          customTags.length ? customTags : undefined,
        )
      : null;
    const description: Description = described?.description ?? emptyDescription();
    const custom = described?.customTags ?? {};
    const chunks = buildDocumentChunks({ clientName: meta.clientName, title, pillar: s.pillar, date, text: s.text, description, custom });
    if (chunks.length > MAX_DOCUMENT_CHUNKS) {
      throw new FormError(`${title} is too long (${chunks.length} passages; at most ${MAX_DOCUMENT_CHUNKS}).`);
    }
    const vectors = await deps.embedder.embed(chunks.map((c) => c.text));
    return { s, title, description, custom, chunks, vectors, provider: described?.provider ?? "" };
  });

  const done: PlaybookIngestResult["sections"] = [];
  let written = 0;
  let deleted = 0;
  for (const p of prepared) {
    const id = await resolveDocumentRecordId(deps.db, meta.orgId, p.title);
    const r = await replaceDocumentRecord(deps.db, {
      meta: { ...meta, documentType: "document" },
      recordId: id,
      title: p.title,
      pillar: p.s.pillar,
      description: p.description,
      custom: p.custom,
      chunks: p.chunks,
      vectors: p.vectors,
      embeddingModel: deps.embedder.model,
      describerModel: deps.describer.model,
      describerProvider: p.provider,
    });
    written += r.written;
    deleted += r.deleted;
    done.push({ pillar: p.s.pillar, title: p.title, chunks: r.written, recordId: id });
  }

  return {
    orgId: meta.orgId,
    pillar: null,
    sessionDate: date,
    chunks: written,
    replacedChunks: deleted,
    recordId: done[0].recordId,
    kind: "playbook",
    title: base,
    sections: done,
  };
}

function emptyDescription(): Description {
  return {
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
}
