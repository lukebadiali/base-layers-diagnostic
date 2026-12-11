// Which clients a staff question is about, worked out in code (conversational
// agent contract, 11 Dec 2026). No model is asked: the answer decides which
// orgs are searched, so it must be deterministic and testable.
//
// Order: the question itself -> the latest earlier question in the
// conversation -> the orgs the page says the conversation was last about
// (contextOrgIds, validated against the org list) -> all clients.
//
// Staff only. A client's org always comes from their token (handlers.ts);
// nothing here is ever run for a client caller.

import type { Firestore } from "firebase-admin/firestore";
import { INTERNAL_ORG_ID, INTERNAL_ORG_NAME } from "./types";

export interface OrgEntry {
  id: string;
  name: string;
}

export type ResolvedMode = "client" | "clients" | "all" | "internal";

export interface Resolution {
  mode: ResolvedMode;
  /** Empty for "all"; the internal workspace for "internal". */
  orgs: OrgEntry[];
  /** Where the orgs came from. For the question log. */
  from: "question" | "history" | "context" | "default";
}

export interface ResolveInput {
  question: string;
  /** Earlier questions of the conversation, oldest first. Only the latest is used. */
  historyQuestions?: string[];
  /** The orgs the conversation was last about, as the page sends them back. Untrusted. */
  contextOrgIds?: string[];
  /** Every org a question may name: live (not deleted) orgs with a name. */
  orgs: OrgEntry[];
}

/** At most this many ids are taken from contextOrgIds (the handler also caps the input). */
export const MAX_CONTEXT_ORGS = 5;

/**
 * Words that often trail a company name and are left off in speech
 * ("Octopus" for "Octopus Consulting", "Acme" for "Acme Ltd").
 */
const SUFFIX_NOISE = new Set([
  "ltd",
  "limited",
  "plc",
  "llp",
  "lp",
  "inc",
  "incorporated",
  "llc",
  "corp",
  "corporation",
  "co",
  "company",
  "group",
  "holdings",
  "consulting",
  "consultancy",
  "consultants",
  "uk",
]);

/**
 * A first word that is too common to stand for one org on its own
 * ("The Growth Company" is not "the").
 */
const GENERIC_FIRST_WORDS = new Set([
  "the",
  "a",
  "an",
  "and",
  "of",
  "for",
  "in",
  "on",
  "to",
  "my",
  "our",
  "your",
  "new",
  "global",
  "first",
  "best",
  "all",
  "client",
  "clients",
  "team",
  "uk",
  "group",
  "what",
  "which",
  "who",
  "how",
  "did",
  "does",
  "do",
  "is",
  "are",
]);

/**
 * BeDeveloped's internal workspace. "BeDeveloped" on its own is a real org
 * (BeDeveloped as a client of itself) and matches that org, not this.
 */
const INTERNAL_PHRASES: RegExp[] = [
  /\bbedeveloped\s*\(\s*internal\s*\)/i,
  /\bbedeveloped internal\b/i,
  // "internal" alone, but not a client's "internal comms" or "internal hiring".
  /\binternal(ly)?\b(?!\s+(comms?|communications?|hires?|hiring|recruitment|teams?|politics|stakeholders?|champions?|audits?|systems?|it|staff|culture|marketing|sales)\b)/i,
  /\bour (own )?(playbooks?|delivery (framework|process|model|method|methodology|approach)|frameworks?|process(es)?|methodology|methods?|templates?|approach|way of working|ways of working)\b/i,
];

/** Lower case, "&" as "and", anything else not a letter or digit as a space; tokens. */
export function tokens(s: string): string[] {
  return s
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(" ")
    .filter(Boolean);
}

/**
 * Labels put in front of an org's name to mark it ("DEMO - Ottermead Capital
 * Partners"), never said when asking about it. Live check, 11 Dec 2026: with
 * the label in place "Ottermead" matched nothing.
 */
const PREFIX_NOISE = new Set(["demo", "test", "testing", "sandbox", "example", "pilot", "trial", "dummy"]);

/** The name without leading labels or trailing suffix noise; the full name if that would leave nothing. */
export function coreTokens(name: string): string[] {
  const t = tokens(name);
  let start = 0;
  while (start < t.length - 1 && PREFIX_NOISE.has(t[start])) start++;
  let end = t.length;
  while (end > start + 1 && SUFFIX_NOISE.has(t[end - 1])) end--;
  return t.slice(start, end);
}

/** Whether the question asks about BeDeveloped's internal workspace. */
export function mentionsInternal(text: string): boolean {
  return INTERNAL_PHRASES.some((re) => re.test(text));
}

/** Strip the internal workspace's own name so it never also matches the "BeDeveloped" org. */
function withoutInternalName(text: string): string {
  return text.replace(/\bbedeveloped\s*\(\s*internal\s*\)/gi, " ").replace(/\bbedeveloped internal\b/gi, " ");
}

interface Match {
  orgId: string;
  start: number;
  end: number;
  exact: boolean;
}

function findAll(hay: string[], needle: string[]): number[] {
  const out: number[] = [];
  if (!needle.length || needle.length > hay.length) return out;
  for (let i = 0; i + needle.length <= hay.length; i++) {
    let ok = true;
    for (let j = 0; j < needle.length; j++) {
      if (hay[i + j] !== needle[j]) {
        ok = false;
        break;
      }
    }
    if (ok) out.push(i);
  }
  return out;
}

/**
 * Orgs named in one piece of text, in the order the org list gives them.
 * Whole words only, case and punctuation ignored. A span that could be two
 * orgs is not guessed: it names neither (unless it is one org's full name).
 * A shorter span inside a longer matched one is ignored ("Octopus" inside
 * "Octopus Labs").
 */
export function orgsNamedIn(text: string, orgs: OrgEntry[]): OrgEntry[] {
  const hay = tokens(withoutInternalName(text));
  if (!hay.length) return [];

  // How many orgs share each core name and each first word.
  const coreCount = new Map<string, number>();
  const firstCount = new Map<string, number>();
  const cores = new Map<string, string[]>();
  for (const o of orgs) {
    const core = coreTokens(o.name);
    cores.set(o.id, core);
    if (!core.length) continue;
    coreCount.set(core.join(" "), (coreCount.get(core.join(" ")) ?? 0) + 1);
    firstCount.set(core[0], (firstCount.get(core[0]) ?? 0) + 1);
  }

  const matches: Match[] = [];
  for (const o of orgs) {
    const full = tokens(o.name);
    const core = cores.get(o.id) ?? [];
    if (!full.length) continue;
    for (const i of findAll(hay, full)) matches.push({ orgId: o.id, start: i, end: i + full.length, exact: true });
    if (core.length < full.length) {
      for (const i of findAll(hay, core)) matches.push({ orgId: o.id, start: i, end: i + core.length, exact: false });
    }
    // A unique first word stands for the org ("Octopus" -> "Octopus Consulting").
    const first = core[0];
    if (
      core.length > 1 &&
      first.length >= 3 &&
      !GENERIC_FIRST_WORDS.has(first) &&
      firstCount.get(first) === 1 &&
      !coreCount.has(first)
    ) {
      for (const i of findAll(hay, [first])) matches.push({ orgId: o.id, start: i, end: i + 1, exact: false });
    }
  }

  // One owner per span: an exact full-name match beats partial ones; otherwise
  // a span claimed by two orgs is ambiguous and dropped.
  const bySpan = new Map<string, Match[]>();
  for (const m of matches) {
    const key = `${m.start}:${m.end}`;
    bySpan.set(key, [...(bySpan.get(key) ?? []), m]);
  }
  const owned: Match[] = [];
  for (const group of bySpan.values()) {
    const ids = new Set(group.map((m) => m.orgId));
    if (ids.size === 1) {
      owned.push(group[0]);
      continue;
    }
    const exactIds = new Set(group.filter((m) => m.exact).map((m) => m.orgId));
    if (exactIds.size === 1) owned.push(group.find((m) => m.exact)!);
  }
  // Drop spans that sit inside a longer matched span, ambiguous ones included,
  // so "Octopus Labs" never also counts as a mention of "Octopus".
  const allSpans = [...bySpan.keys()].map((k) => k.split(":").map(Number) as [number, number]);
  const kept = owned.filter(
    (m) => !allSpans.some(([s, e]) => s <= m.start && e >= m.end && e - s > m.end - m.start),
  );

  const ids = new Set(kept.map((m) => m.orgId));
  return orgs.filter((o) => ids.has(o.id));
}

function fromText(text: string, orgs: OrgEntry[]): Omit<Resolution, "from"> | null {
  const named = orgsNamedIn(text, orgs);
  if (named.length === 1) return { mode: "client", orgs: named };
  if (named.length > 1) return { mode: "clients", orgs: named };
  if (mentionsInternal(text)) return { mode: "internal", orgs: [{ id: INTERNAL_ORG_ID, name: INTERNAL_ORG_NAME }] };
  return null;
}

/**
 * contextOrgIds, kept only where they name a known org (or the internal
 * workspace on its own). Unknown, deleted or duplicate ids are dropped.
 */
export function validContext(ids: string[] | undefined, orgs: OrgEntry[]): OrgEntry[] {
  if (!ids?.length) return [];
  const unique = [...new Set(ids)].slice(0, MAX_CONTEXT_ORGS);
  if (unique.length === 1 && unique[0] === INTERNAL_ORG_ID) return [{ id: INTERNAL_ORG_ID, name: INTERNAL_ORG_NAME }];
  const byId = new Map(orgs.map((o) => [o.id, o]));
  return unique.map((id) => byId.get(id)).filter((o): o is OrgEntry => !!o);
}

/** Which orgs a staff question is about. Pure: the org list is passed in. */
export function resolveScope(input: ResolveInput): Resolution {
  const orgs = input.orgs.filter((o) => o.id !== INTERNAL_ORG_ID && o.name.trim());

  const own = fromText(input.question, orgs);
  if (own) return { ...own, from: "question" };

  const latest = input.historyQuestions?.at(-1);
  if (latest) {
    const earlier = fromText(latest, orgs);
    if (earlier) return { ...earlier, from: "history" };
  }

  const context = validContext(input.contextOrgIds, orgs);
  if (context.length === 1 && context[0].id === INTERNAL_ORG_ID) {
    return { mode: "internal", orgs: context, from: "context" };
  }
  if (context.length === 1) return { mode: "client", orgs: context, from: "context" };
  if (context.length > 1) return { mode: "clients", orgs: context, from: "context" };

  return { mode: "all", orgs: [], from: "default" };
}

/**
 * Live orgs a question may name: every orgs/ doc with a name that is not
 * soft-deleted (deletedAt set). The internal workspace has no org doc.
 */
export async function listNamedOrgs(db: Firestore): Promise<OrgEntry[]> {
  const snap = await db.collection("orgs").get();
  const out: OrgEntry[] = [];
  for (const d of snap.docs) {
    const name = d.get("name") as unknown;
    const deletedAt = d.get("deletedAt") as unknown;
    const deleted = d.get("deleted") as unknown;
    if (typeof name !== "string" || !name.trim()) continue;
    if ((deletedAt !== undefined && deletedAt !== null) || deleted === true) continue;
    if (d.id === INTERNAL_ORG_ID) continue;
    out.push({ id: d.id, name: name.trim() });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}
