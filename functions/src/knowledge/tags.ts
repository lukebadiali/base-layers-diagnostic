// Tag library (27 Oct call: admins add tags with a name and a description,
// without a developer).
//
//   - The 36 signed-off tags are built in: listed read-only, served from code.
//   - Custom tags live in knowledgeTags/{tagId} (server-only collection) and are
//     managed by admins through the knowledgeAdmin callable.
//   - At ingest the describer is given every ACTIVE custom tag and returns the
//     values it finds for each. Values are stored on the record and chunks as
//     tags.custom = { [tagName]: string[] } and written into the chunk text as a
//     "Tags: <name>: <values>; ..." line so retrieval benefits.
//
// Tag names and descriptions are user input: control characters are stripped,
// lengths are capped, and names may not hold the header's own separators.

import { FieldValue, type Firestore } from "firebase-admin/firestore";
import { TAGS_COLLECTION, type CustomTagValues } from "./types";

export type TagStatus = "active" | "retired";

export interface Tag {
  id: string;
  name: string;
  description: string;
  builtIn: boolean;
  status: TagStatus;
  createdBy?: string;
  createdAt?: string;
  updatedAt?: string;
}

/** What the describer is told about a custom tag. */
export interface CustomTagDef {
  name: string;
  description: string;
}

export const MAX_TAG_NAME = 60;
export const MAX_TAG_DESCRIPTION = 400;
/** Per tag, per record. */
export const MAX_TAG_VALUES = 20;
export const MAX_TAG_VALUE_CHARS = 200;
/** Custom tags given to the describer at once (prompt size). */
export const MAX_ACTIVE_CUSTOM_TAGS = 50;

/** The 36 signed-off tags (Luke, 9 Nov 2026), by stored field, with what each holds. */
export const BUILT_IN_TAGS: ReadonlyArray<{ key: string; name: string; description: string }> = [
  { key: "client", name: "Client", description: "The client the material belongs to." },
  { key: "documentType", name: "Document type", description: "Session Capture Form or other document." },
  { key: "uploadedBy", name: "Uploaded by", description: "Who uploaded it." },
  { key: "uploadedAt", name: "Upload date", description: "When it was uploaded." },
  { key: "status", name: "Status", description: "Current, superseded by a later upload, or archived." },
  { key: "pillar", name: "Pillar", description: "The Base Layers pillar, or the Review." },
  { key: "sessionDate", name: "Session date", description: "Date of the session, from the form." },
  { key: "sessionName", name: "Session name", description: "Name of the session, from the form." },
  { key: "attendees", name: "Attendees", description: "Who attended the session." },
  { key: "bedevelopedLeads", name: "BeDeveloped lead", description: "BeDeveloped staff who led the session." },
  { key: "capturedBy", name: "Captured by", description: "Who filled in the form." },
  { key: "sessionSummary", name: "Session summary", description: "The form's summary of the session." },
  { key: "discussionTopic", name: "Discussion topic", description: "Topic of a discussion row." },
  { key: "keyPoint", name: "Key point", description: "Key points of a discussion row." },
  { key: "clientView", name: "Client view", description: "Views or positions the client stated." },
  { key: "challengeRaised", name: "Challenge raised", description: "Objections, risks or concerns raised." },
  { key: "topicArea", name: "Topic area", description: "The pillar's topic area the item falls under." },
  { key: "recommendation", name: "Recommendation", description: "A recommendation BeDeveloped made." },
  { key: "agreedStatus", name: "Agreed status", description: "Whether the client agreed the recommendation." },
  { key: "nextSessionDate", name: "Next session date", description: "When the next session is." },
  { key: "nextSessionFocus", name: "Next session focus", description: "What the next session will cover." },
  { key: "preparationNeeded", name: "Preparation needed", description: "What to prepare for the next session." },
  { key: "jobTitles", name: "Job titles", description: "Job titles or buyer roles named as targets." },
  { key: "targetOrganisations", name: "Target organisations", description: "Organisations or segments named as targets." },
  { key: "competitors", name: "Competitors", description: "Competitors or alternatives named." },
  { key: "positionChanges", name: "Position change", description: "A new position replacing an old one." },
  { key: "proofPoints", name: "Proof points", description: "Figures, outcomes, case studies or references." },
  { key: "associatedTerms", name: "Associated terms", description: "Terms from the BeDeveloped term library." },
  { key: "mainPoints", name: "Main points", description: "The most important points (AI overview)." },
  { key: "keyTakeaways", name: "Key takeaways", description: "What the client should remember or do (AI overview)." },
  { key: "commonThemes", name: "Common themes", description: "Ideas recurring across topics (AI overview)." },
  { key: "keyDecisions", name: "Key decisions", description: "Decisions made (AI overview)." },
  { key: "pillarKeyPoints", name: "Pillar key points", description: "Main points for the pillar (AI overview)." },
  { key: "topicAreaKeyPoints", name: "Topic area key points", description: "Main points per topic area (AI overview)." },
  { key: "openQuestions", name: "Open questions", description: "Questions the material says are unresolved." },
  { key: "clientContext", name: "Client context", description: "Background on the client's business (AI overview)." },
];

export const BUILT_IN_PREFIX = "builtin:";

export function builtInTags(): Tag[] {
  return BUILT_IN_TAGS.map((t) => ({
    id: `${BUILT_IN_PREFIX}${t.key}`,
    name: t.name,
    description: t.description,
    builtIn: true,
    status: "active" as const,
  }));
}

// C0 and C1 control characters, plus the Unicode line/paragraph separators and bidi overrides.
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g;

/** One line of user text: control characters become spaces, runs of spaces collapse. */
export function cleanLine(s: string): string {
  return s.replace(CONTROL, " ").replace(/\s+/g, " ").trim();
}

/** Multi-line user text: newlines kept (at most one blank line), other control characters dropped. */
export function cleanText(s: string): string {
  return s
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((l) => cleanLine(l))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Comparison key: case and spacing do not matter. */
export function tagKey(name: string): string {
  return cleanLine(name).toLowerCase();
}

/** Why a cleaned tag name is unusable, or "" when it is fine. */
export function tagNameProblem(name: string): string {
  if (!name) return "Tag name is required";
  if (name.length > MAX_TAG_NAME) return `Tag name must be at most ${MAX_TAG_NAME} characters`;
  // ":" ";" "|" separate names and values in the chunk's Tags line and header.
  if (/[:;|]/.test(name)) return "Tag name may not contain : ; or |";
  return "";
}

/**
 * Tag values from the describer or an admin edit, made safe: only names in
 * `allowed` (matched case-insensitively, stored under the allowed spelling),
 * cleaned, de-duplicated, capped. Tags with no values are left out.
 */
export function normaliseCustomValues(raw: unknown, allowed: string[]): CustomTagValues {
  const byKey = new Map(allowed.map((n) => [tagKey(n), n]));
  const out: CustomTagValues = {};
  const entries: Array<[string, unknown]> = Array.isArray(raw)
    ? raw
        .filter((e): e is { name: unknown; values: unknown } => !!e && typeof e === "object")
        .map((e) => [String(e.name ?? ""), e.values])
    : raw && typeof raw === "object"
      ? Object.entries(raw as Record<string, unknown>)
      : [];
  for (const [name, values] of entries) {
    const canonical = byKey.get(tagKey(name));
    if (!canonical || !Array.isArray(values)) continue;
    const seen = new Set<string>();
    const clean: string[] = [];
    for (const v of values) {
      if (typeof v !== "string") continue;
      const c = cleanLine(v).slice(0, MAX_TAG_VALUE_CHARS);
      if (!c || seen.has(c.toLowerCase())) continue;
      seen.add(c.toLowerCase());
      clean.push(c);
      if (clean.length >= MAX_TAG_VALUES) break;
    }
    if (clean.length) out[canonical] = [...(out[canonical] ?? []), ...clean].slice(0, MAX_TAG_VALUES);
  }
  return out;
}

/** The chunk-text line for custom tags, or "" when there are none. */
export function tagsLine(custom: CustomTagValues): string {
  const parts = Object.entries(custom)
    .filter(([, v]) => v.length)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, values]) => `${name}: ${values.join(", ")}`);
  return parts.length ? `Tags: ${parts.join("; ")}` : "";
}

function rowOf(id: string, d: Record<string, unknown>): Tag {
  return {
    id,
    name: String(d.name ?? ""),
    description: String(d.description ?? ""),
    builtIn: false,
    status: d.status === "retired" ? "retired" : "active",
    ...(typeof d.createdBy === "string" ? { createdBy: d.createdBy } : {}),
    ...(typeof d.createdAt === "string" ? { createdAt: d.createdAt } : {}),
    ...(typeof d.updatedAt === "string" ? { updatedAt: d.updatedAt } : {}),
  };
}

export async function listCustomTags(db: Firestore): Promise<Tag[]> {
  const snap = await db.collection(TAGS_COLLECTION).get();
  return snap.docs
    .map((d) => rowOf(d.id, (d.data() ?? {}) as Record<string, unknown>))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** Built-in first (in the signed-off order), then custom tags by name. */
export async function listTags(db: Firestore): Promise<Tag[]> {
  return [...builtInTags(), ...(await listCustomTags(db))];
}

/** What the describer is given at ingest. */
export async function activeCustomTags(db: Firestore): Promise<CustomTagDef[]> {
  return (await listCustomTags(db))
    .filter((t) => t.status === "active")
    .slice(0, MAX_ACTIVE_CUSTOM_TAGS)
    .map((t) => ({ name: t.name, description: t.description }));
}

export class TagError extends Error {
  constructor(
    readonly code: "invalid-argument" | "not-found" | "already-exists",
    message: string,
  ) {
    super(message);
  }
}

/** Create (no id) or rename / re-describe (id) a custom tag. Names are unique, built-in names included. */
export async function upsertTag(
  db: Firestore,
  input: { id?: string; name: string; description: string; by: string; now: string },
): Promise<Tag> {
  const name = cleanLine(input.name);
  const description = cleanText(input.description);
  const problem = tagNameProblem(name);
  if (problem) throw new TagError("invalid-argument", problem);
  if (!description || description.length > MAX_TAG_DESCRIPTION) {
    throw new TagError("invalid-argument", `Tag description must be 1 to ${MAX_TAG_DESCRIPTION} characters`);
  }
  if (input.id?.startsWith(BUILT_IN_PREFIX)) throw new TagError("invalid-argument", "Built-in tags cannot be edited");
  const key = tagKey(name);
  if (BUILT_IN_TAGS.some((t) => tagKey(t.name) === key)) {
    throw new TagError("already-exists", `"${name}" is a built-in tag`);
  }
  const existing = await listCustomTags(db);
  if (existing.some((t) => t.id !== input.id && tagKey(t.name) === key)) {
    throw new TagError("already-exists", `A tag called "${name}" already exists`);
  }
  const col = db.collection(TAGS_COLLECTION);
  if (input.id) {
    const ref = col.doc(input.id);
    const snap = await ref.get();
    if (!snap.exists) throw new TagError("not-found", "Tag not found");
    await ref.update({ name, description, updatedAt: input.now, updatedBy: input.by, serverUpdatedAt: FieldValue.serverTimestamp() });
    return rowOf(input.id, { ...(snap.data() ?? {}), name, description, updatedAt: input.now });
  }
  const ref = col.doc();
  const row = {
    name,
    description,
    builtIn: false,
    status: "active" as TagStatus,
    createdBy: input.by,
    createdAt: input.now,
    updatedAt: input.now,
  };
  await ref.set({ ...row, serverUpdatedAt: FieldValue.serverTimestamp() });
  return rowOf(ref.id, row);
}

export async function setTagStatus(
  db: Firestore,
  input: { id: string; status: TagStatus; by: string; now: string },
): Promise<Tag> {
  if (input.id.startsWith(BUILT_IN_PREFIX)) throw new TagError("invalid-argument", "Built-in tags cannot be retired");
  const ref = db.collection(TAGS_COLLECTION).doc(input.id);
  const snap = await ref.get();
  if (!snap.exists) throw new TagError("not-found", "Tag not found");
  await ref.update({ status: input.status, updatedAt: input.now, updatedBy: input.by });
  return rowOf(input.id, { ...(snap.data() ?? {}), status: input.status, updatedAt: input.now });
}
