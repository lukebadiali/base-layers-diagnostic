// Ask pipeline: question -> retrieve from one client's current knowledge ->
// short answer. Retrieval is filtered by orgId inside the vector query
// (retrieve.ts), so another client's material is never a candidate.

import type { Firestore } from "firebase-admin/firestore";
import type { AnswerFormat, Answerer, AnswerLength, Turn } from "./answer";
import type { Embedder } from "./embedder";
import type { OrgEntry, ResolvedMode } from "./resolve";
import { MAX_SUPERSEDED_HITS, rerankByKeywords, searchKnowledge, type SearchHit } from "./retrieve";
import { liveKnowledge, orgsWithKnowledge } from "./store";
import { INTERNAL_ORG_ID, type PillarKey } from "./types";

export interface AskDeps {
  db: Firestore;
  embedder: Embedder;
  answerer: Answerer;
}

export interface AskInput {
  orgId: string;
  clientName: string;
  question: string;
  pillar?: PillarKey;
  /** Accepted and ignored: one answer style since 11 Dec 2026. */
  format?: AnswerFormat;
  /** Staff only: return which sessions the answer drew on. Clients do not get sources (27 Oct call). */
  includeSources?: boolean;
  /** Earlier turns of this conversation, oldest first. See standaloneQuestion. */
  history?: Turn[];
  /** Answer length (answer.ts AnswerLength). Omitted = "small". Longer answers also retrieve more. */
  length?: AnswerLength;
  /**
   * Staff only (the handler checks the role). Asking the internal BeDeveloped
   * workspace (orgId INTERNAL_ORG_ID) requires it; askKnowledge refuses that
   * workspace otherwise, as a second line behind the handler.
   */
  staff?: boolean;
}

export interface AskSource {
  /** Cross-client staff questions only: which client this session belongs to. */
  clientName?: string;
  /** null for a document uploaded without a pillar. */
  pillar: PillarKey | null;
  /** "document" when the source is a general document; sessionName is then its title. */
  kind?: "document";
  sessionName: string;
  sessionDate: string;
}

/** Which orgs a staff answer looked at (conversational contract). */
export interface ResolvedScope {
  mode: ResolvedMode;
  orgs: OrgEntry[];
}

export interface AskResult {
  answer: string;
  /** False when nothing was retrieved, or the model found the excerpts did not answer the question. */
  answered: boolean;
  hitCount: number;
  model: string;
  provider: string;
  sources?: AskSource[];
  /**
   * The question retrieval ran on, when a follow-up was rewritten to stand on
   * its own. For the question log only: handlers.ts removes it from the reply.
   */
  standaloneQuestion?: string;
  /** Staff replies only (handlers.ts): which orgs were looked at. */
  resolved?: ResolvedScope;
}

/**
 * A follow-up ("and what about the second one?") rewritten into a question
 * that stands on its own, for retrieval. History is user-supplied text: it only
 * changes the search wording. It never selects an org (the caller's orgId is
 * fixed before this runs and retrieval stays filtered by it) and it bypasses
 * nothing. No history, no model call. Any failure or empty reply falls back to
 * the question as typed: a rewrite never fails the ask.
 */
export async function standaloneQuestion(
  answerer: Answerer,
  input: { question: string; history?: Turn[]; clientName: string; scope?: "client" | "all" },
): Promise<string> {
  const history = input.history ?? [];
  if (!history.length || !answerer.rewrite) return input.question;
  try {
    const rewritten = (await answerer.rewrite({ ...input, history })).trim();
    return rewritten || input.question;
  } catch {
    return input.question;
  }
}

/**
 * Whether a question is about what changed or what was said before. Only then
 * are earlier (superseded) versions retrieved; otherwise the agent sees the
 * current material alone.
 */
export function asksAboutHistory(question: string): boolean {
  return /\b(chang\w*|(said|was|were|had|did|agreed|thought) (it )?before|before (that|this|then|the (change|update|new))|earlier (version|form|document|session|position|view|advice)|previous\w*|prior (version|position|advice)|history|historic\w*|used to|original\w*|old version|updated|revised|versions?|difference|differ|evolv\w*|replaced|superseded|first session|last time|initially|at first|since the)\b/i.test(
    question,
  );
}

/** 8 let overview chunks crowd out specific rows (eval, 17 Nov 2026). */
export const RETRIEVE_LIMIT = 12;
/**
 * Passages retrieved per answer length. A large answer is meant to cover close
 * to everything a playbook says on the question, so it reads far more.
 */
export const RETRIEVE_LIMITS: Record<AnswerLength, number> = { small: RETRIEVE_LIMIT, medium: 18, large: 30 };
export const NOTHING_YET =
  "There's no delivered material for this yet. Your BeDeveloped account manager can help in the meantime.";

export async function askKnowledge(deps: AskDeps, input: AskInput): Promise<AskResult> {
  const question = input.question.trim();
  if (!question) throw new Error("question is required");

  const internal = input.orgId === INTERNAL_ORG_ID;
  if (internal && !input.staff) throw new Error("The internal workspace is for BeDeveloped staff only");

  const live = await liveKnowledge(deps.db, input.orgId);
  const covered = live.pillars;
  const pillarMissing = input.pillar !== undefined && !covered.includes(input.pillar);
  if (!live.any || pillarMissing) {
    return { answer: NOTHING_YET, answered: false, hitCount: 0, model: "", provider: "" };
  }

  const history = input.history ?? [];
  const query = await standaloneQuestion(deps.answerer, { question, history, clientName: input.clientName });
  const hits = await searchKnowledge(deps.db, deps.embedder, {
    orgId: input.orgId,
    query,
    pillar: input.pillar,
    limit: RETRIEVE_LIMITS[input.length ?? "small"],
    // Earlier versions only when the question asks about change or history
    // (live check, 11 Dec: the model brought them up unasked otherwise).
    superseded: asksAboutHistory(query) || asksAboutHistory(question) ? MAX_SUPERSEDED_HITS : 0,
  });
  const rewritten = query !== question ? { standaloneQuestion: query } : {};
  if (!hits.some((h) => h.supersededAt === undefined)) {
    return { answer: NOTHING_YET, answered: false, hitCount: 0, model: "", provider: "", ...rewritten };
  }

  // The model sees the question as typed plus the earlier turns, so it answers
  // what the user asked; the excerpts were found with the standalone question.
  const { answer, answered, provider } = await deps.answerer.answer({
    question,
    clientName: input.clientName,
    hits,
    coveredPillars: covered,
    ...(internal ? { scope: "internal" as const } : {}),
    ...(history.length ? { history } : {}),
    ...(input.length && input.length !== "small" ? { length: input.length } : {}),
  });

  const result: AskResult = {
    answer,
    answered,
    hitCount: hits.length,
    model: deps.answerer.model,
    provider,
    ...rewritten,
  };
  if (input.includeSources && answered) {
    // Sources name the current material only; earlier versions are history, not sources.
    const seen = new Map<string, AskSource>();
    for (const h of hits.filter((x) => x.supersededAt === undefined)) {
      const key = `${h.pillar}|${h.sessionDate}|${h.sessionName}`;
      if (!seen.has(key)) seen.set(key, sourceOf(h));
    }
    result.sources = [...seen.values()];
  }
  return result;
}

function sourceOf(h: SearchHit): AskSource {
  return {
    ...(h.clientName ? { clientName: h.clientName } : {}),
    pillar: h.pillar,
    ...(h.documentType === "document" ? { kind: "document" as const } : {}),
    sessionName: h.sessionName,
    sessionDate: h.sessionDate,
  };
}

/** Per client, then overall, for staff questions across every client. */
export const CROSS_CLIENT_PER_CLIENT = 6;
export const CROSS_CLIENT_LIMIT = 16;
/** The same per answer length. */
export const CROSS_CLIENT_LIMITS: Record<AnswerLength, { perClient: number; total: number }> = {
  small: { perClient: CROSS_CLIENT_PER_CLIENT, total: CROSS_CLIENT_LIMIT },
  medium: { perClient: 9, total: 24 },
  large: { perClient: 14, total: 40 },
};

export interface AskAllInput {
  question: string;
  /** Accepted and ignored: one answer style since 11 Dec 2026. */
  format?: AnswerFormat;
  history?: Turn[];
  /**
   * Restrict the question to exactly these orgs (staff naming several clients,
   * resolve.ts). Omitted = every client with live knowledge. The internal
   * workspace is dropped either way.
   */
  orgIds?: string[];
  /** Answer length. Omitted = "small". */
  length?: AnswerLength;
}

/**
 * BeDeveloped staff only (the handler checks the role): one question across
 * every client with live knowledge, or only the orgs in input.orgIds. Each client is searched on its own, with
 * the same orgId filter and fail-closed check as a single-client question, and
 * every hit is labelled with that client's name from the orgs collection. The
 * model never decides which client material belongs to.
 */
export async function askAcrossClients(deps: AskDeps, input: AskAllInput): Promise<AskResult> {
  const question = input.question.trim();
  if (!question) throw new Error("question is required");
  // orgsWithKnowledge never returns the internal workspace; filtered again here.
  const wanted = input.orgIds ? new Set(input.orgIds) : null;
  const orgIds = (await orgsWithKnowledge(deps.db)).filter(
    (o) => o !== INTERNAL_ORG_ID && (!wanted || wanted.has(o)),
  );
  if (!orgIds.length) return { answer: NOTHING_YET, answered: false, hitCount: 0, model: "", provider: "" };
  const history = input.history ?? [];
  const query = await standaloneQuestion(deps.answerer, {
    question,
    history,
    clientName: wanted ? "the clients named" : "all clients",
    scope: "all",
  });
  const rewritten = query !== question ? { standaloneQuestion: query } : {};

  const perClient = await Promise.all(
    orgIds.map(async (orgId): Promise<SearchHit[]> => {
      const org = await deps.db.collection("orgs").doc(orgId).get();
      const name = org.exists ? (org.get("name") as unknown) : undefined;
      // A deleted org's knowledge is archived by knowledgeOnOrgDelete; until that
      // runs, skip it rather than answer under an unknown name.
      if (typeof name !== "string" || !name.trim()) return [];
      const hits = await searchKnowledge(deps.db, deps.embedder, {
        orgId,
        query,
        limit: CROSS_CLIENT_LIMITS[input.length ?? "small"].perClient,
      });
      return hits.map((h) => ({ ...h, clientName: name }));
    }),
  );
  const hits = rerankByKeywords(query, perClient.flat()).slice(0, CROSS_CLIENT_LIMITS[input.length ?? "small"].total);
  if (!hits.length) {
    return { answer: NOTHING_YET, answered: false, hitCount: 0, model: "", provider: "", ...rewritten };
  }

  const { answer, answered, provider } = await deps.answerer.answer({
    question,
    clientName: wanted ? "the clients named" : "all clients",
    hits,
    coveredPillars: [],
    scope: "all",
    ...(history.length ? { history } : {}),
    ...(input.length && input.length !== "small" ? { length: input.length } : {}),
  });
  const result: AskResult = {
    answer,
    answered,
    hitCount: hits.length,
    model: deps.answerer.model,
    provider,
    ...rewritten,
  };
  if (answered) {
    const seen = new Map<string, AskSource>();
    for (const h of hits) {
      const key = `${h.clientName}|${h.pillar}|${h.sessionDate}|${h.sessionName}`;
      if (!seen.has(key)) seen.set(key, sourceOf(h));
    }
    result.sources = [...seen.values()];
  }
  return result;
}
