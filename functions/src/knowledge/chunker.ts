// Splits one described form into retrieval chunks. Every chunk opens with
// a context line (client, pillar, session, date, BeDeveloped lead) so a
// chunk read on its own still says where it came from.

import { tagsLine } from "./tags";
import { canonicalArea, TOPIC_AREAS, type Chunk, type CustomTagValues, type Description, type ParsedForm, type PillarKey } from "./types";

// Spelled out so the answerer cannot blur them: on 17 Nov "Not agreed" was
// read as a ban in force and "Pending" as "agreed in principle".
export const AGREED_LABEL = {
  yes: "AGREED (the client accepted this)",
  no: "NOT AGREED (the client rejected this; it is not in force)",
  pending: "PENDING (not yet decided)",
  unspecified: "status not recorded",
};

function bullets(title: string, items: string[]): string {
  return items.length ? `${title}:\n${items.map((i) => `- ${i}`).join("\n")}` : "";
}

function join(...parts: string[]): string {
  return parts.filter((p) => p && p.trim()).join("\n\n");
}

/**
 * The custom-tags line goes straight after the context line, so it is part of
 * every chunk's embedded text. Chunks are "header\n\nbody"; the line becomes
 * its own paragraph and is stored on the chunk (tagsLine) so an edit can find
 * and replace exactly that paragraph later.
 */
export function insertTagsLine(text: string, line: string): string {
  if (!line) return text;
  const cut = text.indexOf("\n\n");
  return cut < 0 ? `${text}\n\n${line}` : `${text.slice(0, cut)}\n\n${line}${text.slice(cut)}`;
}

/**
 * A chunk's text after an edit: a new context line (when given) and the old
 * tags paragraph swapped for the new one. Everything else is kept as written.
 */
export function rebuildChunkText(text: string, oldTagsLine: string, newTagsLine: string, newHeader?: string): string {
  const parts = text.split("\n\n");
  const header = newHeader ?? parts[0];
  let rest = parts.slice(1);
  if (oldTagsLine && rest[0] === oldTagsLine) rest = rest.slice(1);
  return [header, newTagsLine, ...rest].filter((p) => p && p.trim()).join("\n\n");
}

export function buildChunks(form: ParsedForm, desc: Description, leads: string[], custom: CustomTagValues = {}): Chunk[] {
  const line = tagsLine(custom);
  return buildFormChunks(form, desc, leads).map((c) => (line ? { ...c, text: insertTagsLine(c.text, line) } : c));
}

function buildFormChunks(form: ParsedForm, desc: Description, leads: string[]): Chunk[] {
  const isReview = form.pillar === "review";
  const pillarLabel = isReview
    ? `Review${form.pillarName && form.pillarName !== "Review" ? `: ${form.pillarName}` : ""}`
    : `Pillar ${form.pillar}: ${form.pillarName}`;
  const header = [
    `Client: ${form.client}`,
    pillarLabel,
    form.sessionName && `Session: ${form.sessionName}`,
    `Date: ${form.sessionDate}`,
    leads.length ? `With: ${leads.join(", ")}` : "",
  ]
    .filter(Boolean)
    .join(" | ");

  const chunks: Chunk[] = [];

  chunks.push({
    kind: "session",
    text: join(
      header,
      form.summary && `Session summary: ${form.summary}`,
      form.attendees.length ? `Attendees: ${form.attendees.join("; ")}` : "",
      desc.clientContext && `Client context: ${desc.clientContext}`,
    ),
    tags: {},
  });

  chunks.push({
    kind: "overview",
    text: join(
      header,
      bullets("Main points", desc.mainPoints),
      bullets(`${form.pillarName || "Pillar"} key points`, desc.pillarKeyPoints),
      ...desc.topicAreaKeyPoints.map((t) => bullets(`${t.area} key points`, t.points)),
      bullets("Key decisions", desc.keyDecisions),
      bullets("Key takeaways", desc.keyTakeaways),
      bullets("Common themes", desc.commonThemes),
      // Taken from the form's own Pending rows, never from the describer's
      // openQuestions (which it invented for every record on 17 Nov).
      bullets(
        "Still pending",
        form.recommendations
          .filter((r) => r.agreed === "pending")
          .map((r) => {
            const text = r.area ? `${r.area}: ${r.recommendation}` : r.recommendation;
            return r.agreedNote ? `${text} (form says: "${r.agreedNote}")` : text;
          }),
      ),
    ),
    tags: {},
  });

  form.discussion.forEach((d, i) => {
    const extra = desc.discussion.find((x) => x.index === i);
    chunks.push({
      kind: "discussion",
      text: join(
        header,
        `Discussion topic: ${d.topic || "(untitled)"}`,
        d.keyPoints,
        bullets("Client views", extra?.clientViews ?? []),
        bullets("Challenges raised", extra?.challengesRaised ?? []),
      ),
      tags: {
        discussionTopic: d.topic,
        keyPoint: d.keyPoints,
        clientView: extra?.clientViews ?? [],
        challengeRaised: extra?.challengesRaised ?? [],
        topicArea: extra?.topicArea ?? "Other",
      },
    });
  });

  // The row's own Area label is the tag whenever it is one of this form's
  // areas; only a typed-in or "Other" row is left to the describer.
  form.recommendations.forEach((r, i) => {
    const area =
      canonicalArea(form.pillar, r.area) ||
      (desc.recommendationAreas.find((x) => x.index === i)?.topicArea ?? "Other");
    chunks.push({
      kind: "recommendation",
      // The form's own Agreed? wording goes in beside the label: "Partly. Trading
      // name still open" says what is and is not settled, which the label alone loses.
      text: join(
        header,
        `${isReview ? "Review finding or recommendation" : "Recommendation"} on ${area}. Status: ${AGREED_LABEL[r.agreed]}.` +
          (r.agreedNote ? ` The form's Agreed? column says: "${r.agreedNote}".` : "") +
          `\n${r.recommendation}`,
      ),
      tags: { topicArea: area, recommendation: r.recommendation, agreedStatus: r.agreed },
    });
  });

  const n = form.nextSession;
  if (n.date || n.dateNote || n.focus || n.preparation) {
    chunks.push({
      kind: "next_session",
      text: join(
        header,
        n.date || n.dateNote ? `Next session date: ${[n.date, n.dateNote].filter(Boolean).join(" ")}` : "",
        n.focus && `Next session focus: ${n.focus}`,
        n.preparation && `Preparation needed: ${n.preparation}`,
      ),
      tags: { nextSessionDate: n.date, nextSessionFocus: n.focus, preparationNeeded: n.preparation },
    });
  }

  // A chunk that is only the context line (e.g. an empty overview) carries nothing to retrieve.
  return chunks.filter((c) => c.text.trim() !== header);
}

// ── General documents ──────────────────────────────────────────────────────

/** Target and hard maximum characters of document body per chunk. */
export const DOC_CHUNK_TARGET = 1500;
export const DOC_CHUNK_MAX = 2000;

/** "Pillar 3: Demand Generation & Behavioural Drivers", or "Review", from the Review form's area list. */
export function pillarTitle(p: PillarKey): string {
  if (p === "review") return "Review";
  const name = TOPIC_AREAS.review[Number(p) - 1]?.replace(/^\d+\.\s*/, "") ?? "";
  return name ? `Pillar ${p}: ${name}` : `Pillar ${p}`;
}

export function documentHeader(d: { clientName: string; title: string; pillar?: PillarKey | null; date: string }): string {
  return [`Client: ${d.clientName}`, `Document: ${d.title}`, d.pillar ? pillarTitle(d.pillar) : "", `Date: ${d.date}`]
    .filter(Boolean)
    .join(" | ");
}

/**
 * Splits text into passages of about DOC_CHUNK_TARGET characters on paragraph
 * boundaries; a paragraph longer than DOC_CHUNK_MAX is cut on sentence ends,
 * then on spaces, then hard.
 */
export function splitText(text: string, target = DOC_CHUNK_TARGET, max = DOC_CHUNK_MAX): string[] {
  const pieces: string[] = [];
  const cut = (p: string) => {
    let rest = p.trim();
    while (rest.length > max) {
      const window = rest.slice(0, max);
      const at = Math.max(window.lastIndexOf(". ", max - 1), window.lastIndexOf("\n"));
      const space = window.lastIndexOf(" ");
      const end = at > target / 2 ? at + 1 : space > target / 2 ? space : max;
      pieces.push(rest.slice(0, end).trim());
      rest = rest.slice(end).trim();
    }
    if (rest) pieces.push(rest);
  };
  text.split(/\n{2,}/).forEach(cut);

  const out: string[] = [];
  let cur = "";
  for (const p of pieces) {
    if (cur && cur.length + 2 + p.length > target) {
      out.push(cur);
      cur = p;
    } else {
      cur = cur ? `${cur}\n\n${p}` : p;
    }
  }
  if (cur) out.push(cur);
  return out;
}

export interface DocumentChunkInput {
  clientName: string;
  title: string;
  pillar?: PillarKey | null;
  /** YYYY-MM-DD: the upload date, so "later Date wins" works across uploads. */
  date: string;
  text: string;
  description: Description;
  custom?: CustomTagValues;
}

/** An overview chunk (when the describer found anything) then the body in order. */
export function buildDocumentChunks(input: DocumentChunkInput): Chunk[] {
  const header = documentHeader(input);
  const line = tagsLine(input.custom ?? {});
  const d = input.description;
  const chunks: Chunk[] = [];
  const overview = join(
    bullets("Main points", d.mainPoints),
    bullets("Key points", d.pillarKeyPoints),
    ...d.topicAreaKeyPoints.map((t) => bullets(`${t.area} key points`, t.points)),
    bullets("Key decisions", d.keyDecisions),
    bullets("Key takeaways", d.keyTakeaways),
    bullets("Common themes", d.commonThemes),
    d.clientContext && `Context: ${d.clientContext}`,
  );
  if (overview) chunks.push({ kind: "overview", text: join(header, line, overview), tags: {} });
  const parts = splitText(input.text);
  parts.forEach((p, i) => {
    chunks.push({
      kind: "document",
      text: join(header, line, parts.length > 1 ? `Part ${i + 1} of ${parts.length}\n${p}` : p),
      tags: { part: String(i + 1) },
    });
  });
  return chunks;
}
