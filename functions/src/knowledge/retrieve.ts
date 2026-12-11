// Retrieval: Firestore KNN (findNearest) over one client's current chunks.
// The orgId filter is applied inside the vector query, so another client's
// chunks are never candidates.
//
// The nearest candidates are then re-ranked with a small keyword bonus. On the
// 17 Nov eval, Pillar 1 rows ("£3m to £15m revenue", "tickets of £15m to
// £40m", "10-week completion commitment") ranked 14th-18th: later sessions
// restate the same strategy in near-identical vectors, so the row that holds
// the agreed figure lost on embedding alone. The question's rarer words
// (revenue, ticket, completion) pick it out again.

import type { Firestore } from "firebase-admin/firestore";
import type { Embedder } from "./embedder";
import { CHUNKS_COLLECTION, type ChunkKind, type PillarKey } from "./types";

export interface SearchHit {
  id: string;
  orgId: string;
  distance: number;
  kind: ChunkKind;
  /** null for a document uploaded without a pillar. */
  pillar: PillarKey | null;
  sessionDate: string;
  sessionName: string;
  text: string;
  topicArea?: string;
  agreedStatus?: string;
  /** Set only for cross-client staff questions, from the orgs collection. */
  clientName?: string;
  /** Set only on a chunk from an earlier version of a record: when it was replaced (ISO). */
  supersededAt?: string;
  /** "document" for a general document; absent for a Session Capture Form. */
  documentType?: string;
}

export interface SearchOptions {
  orgId: string;
  query: string;
  pillar?: PillarKey;
  limit?: number;
  /**
   * Also return up to this many chunks from earlier versions (status
   * "superseded") of this org's records, after the current ones. Same orgId
   * filter inside the vector query and the same fail-closed check.
   */
  superseded?: number;
}

/** Most earlier-version chunks one question may draw on (scope gaps, section 3). */
export const MAX_SUPERSEDED_HITS = 3;

/** Candidates fetched per hit returned, for the keyword re-rank to choose from. */
const CANDIDATE_FACTOR = 3;
/** Cosine-distance credit for a chunk holding all of the question's terms (IDF-weighted). */
export const KEYWORD_WEIGHT = 0.1;
const STOP = new Set(
  ("a an the and or of to for in on at by with we our us you your did do does is are was were be been what which who " +
    "whom how when where why that this these those it its from as any yet agree agreed decide decided there have has had " +
    "about should will can").split(" "),
);

/** Lower-case word set, stop words out, a plural "s" dropped (tickets ~ ticket). */
export function keywordTerms(s: string): Set<string> {
  const words = s.toLowerCase().match(/[a-z0-9£%][a-z0-9£%.-]*[a-z0-9%]|[a-z0-9]/g) ?? [];
  return new Set(words.filter((w) => !STOP.has(w)).map((w) => (w.length > 3 && w.endsWith("s") ? w.slice(0, -1) : w)));
}

/**
 * Re-orders candidates by distance minus KEYWORD_WEIGHT x the IDF-weighted
 * share of question terms in the chunk body. IDF is over the candidates, so a
 * word every candidate shares (the client's own jargon) counts for little.
 * The context line is skipped: it names the client and session, not content.
 */
export function rerankByKeywords<T extends { distance: number; text: string }>(query: string, hits: T[]): T[] {
  const q = [...keywordTerms(query)];
  if (!q.length || hits.length < 2) return hits;
  const bodies = hits.map((h) => keywordTerms(h.text.slice(h.text.indexOf("\n") + 1)));
  const idf = q.map((t) => Math.log((hits.length + 1) / (1 + bodies.filter((b) => b.has(t)).length)));
  const total = idf.reduce((a, b) => a + b, 0);
  if (total <= 0) return hits;
  const score = (i: number) => hits[i].distance - (KEYWORD_WEIGHT * q.reduce((a, t, k) => a + (bodies[i].has(t) ? idf[k] : 0), 0)) / total;
  return hits
    .map((h, i) => ({ h, s: score(i) }))
    .sort((a, b) => a.s - b.s)
    .map((x) => x.h);
}

/**
 * Fail closed. The orgId filter is inside the vector query, so this should
 * never fire; if a chunk for any other client ever comes back (an index or
 * query bug), the question is refused rather than answered from it.
 */
export function assertOneClient(orgId: string, hits: Array<{ orgId: string }>): void {
  if (hits.some((h) => h.orgId !== orgId)) {
    throw new Error("Retrieval returned another client's material; refusing to answer.");
  }
}

type Snap = { id: string; get(field: string): unknown };

function toHit(d: Snap): SearchHit {
  const hit: SearchHit = {
    id: d.id,
    orgId: d.get("orgId") as string,
    distance: d.get("distance") as number,
    kind: d.get("kind") as ChunkKind,
    pillar: (d.get("pillar") as PillarKey | null | undefined) ?? null,
    sessionDate: d.get("sessionDate") as string,
    sessionName: d.get("sessionName") as string,
    text: d.get("text") as string,
    topicArea: d.get("topicArea") as string | undefined,
    agreedStatus: d.get("agreedStatus") as string | undefined,
  };
  if (d.get("documentType") === "document") hit.documentType = "document";
  if (d.get("status") === "superseded") hit.supersededAt = String(d.get("supersededAt") ?? "");
  return hit;
}

async function nearest(
  db: Firestore,
  opts: { orgId: string; status: "current" | "superseded"; pillar?: PillarKey; queryVector: number[]; limit: number },
): Promise<SearchHit[]> {
  let q = db.collection(CHUNKS_COLLECTION).where("orgId", "==", opts.orgId).where("status", "==", opts.status);
  if (opts.pillar) q = q.where("pillar", "==", opts.pillar);
  const snap = await q
    .findNearest({
      vectorField: "embedding",
      queryVector: opts.queryVector,
      limit: opts.limit,
      distanceMeasure: "COSINE",
      distanceResultField: "distance",
    })
    .get();
  return snap.docs.map(toHit);
}

export async function searchKnowledge(db: Firestore, embedder: Embedder, opts: SearchOptions): Promise<SearchHit[]> {
  if (!opts.orgId) throw new Error("orgId is required");
  const [queryVector] = await embedder.embed([opts.query]);
  const limit = Math.min(opts.limit ?? 8, 50);
  const hits = await nearest(db, {
    orgId: opts.orgId,
    status: "current",
    pillar: opts.pillar,
    queryVector,
    limit: Math.min(limit * CANDIDATE_FACTOR, 50),
  });
  assertOneClient(opts.orgId, hits);
  const current = rerankByKeywords(opts.query, hits).slice(0, limit);
  const want = Math.min(Math.max(opts.superseded ?? 0, 0), MAX_SUPERSEDED_HITS);
  if (!want || !current.length) return current;
  // Uses the same vector indexes as current chunks: only the status value differs.
  const earlier = await nearest(db, { orgId: opts.orgId, status: "superseded", pillar: opts.pillar, queryVector, limit: want });
  assertOneClient(opts.orgId, earlier);
  if (earlier.some((h) => !h.supersededAt)) throw new Error("Retrieval returned a live chunk as an earlier version; refusing to answer.");
  return [...current, ...earlier];
}
