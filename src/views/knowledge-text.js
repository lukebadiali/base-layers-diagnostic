// src/views/knowledge-text.js
// @ts-check
// Client Knowledge Agent: answer text helpers shared by the staff panel
// (knowledge-admin.js), the Agent tab and the client widget. Kept apart so
// the client widget's chunk carries none of the staff-only code or guides.

/**
 * Split an answer into bullet items when every non-empty line is a "- " bullet;
 * otherwise null (render as a paragraph).
 * @param {string} answer
 * @returns {string[] | null}
 */
export function bulletItems(answer) {
  const lines = answer
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  if (!lines.length || !lines.every((l) => /^[-•*]\s+/.test(l))) return null;
  return lines.map((l) => l.replace(/^[-•*]\s+/, ""));
}

/**
 * One "Drew on" source: "Pillar 1 · ICP refresh · 2026-11-11", prefixed with
 * the client's name in the all-clients mode. Staff only: clients never see
 * sources. Lives here (not in knowledge-admin.js) so the Agent page and the
 * floating widget can label sources without carrying the staff panel.
 * @param {import("../cloud/knowledge.js").AskSource} s
 * @returns {string}
 */
export function sourceLabel(s) {
  const p = s.pillar;
  return (
    (s.clientName ? `${s.clientName} · ` : "") +
    // Documents may have no pillar (live check, 11 Dec 2026: "Pillar null").
    `${p ? (p === "review" ? "Review" : `Pillar ${p}`) : "Document"} · ${s.sessionName || "session"} · ${s.sessionDate}`
  );
}

/**
 * @typedef {{ kind: "p", text: string } | { kind: "h", text: string } | { kind: "ul", items: string[] }} AnswerBlock
 */

/**
 * An answer as blocks for the conversational agent: the lead sentence(s) as
 * paragraphs and any "- " lines as one bullet list, in the order they come
 * (the server writes a lead answer plus at most four short bullets). Medium
 * answers have more bullets; large ones also "### " headings ({ kind: "h" }).
 * @param {string} answer
 * @returns {AnswerBlock[]}
 */
export function answerBlocks(answer) {
  /** @type {AnswerBlock[]} */
  const out = [];
  for (const raw of String(answer ?? "").split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    // Large answers organise detail under "### " headings; bold markers are dropped (text only).
    const heading = /^#{1,4}\s+(.+)$/.exec(line);
    if (heading) {
      out.push({ kind: "h", text: heading[1].replace(/\*\*(.+?)\*\*/g, "$1").trim() });
      continue;
    }
    const bullet = /^[-•*]\s+/.test(line) && !/^\*\*/.test(line);
    const last = out[out.length - 1];
    if (bullet) {
      const item = line.replace(/^[-•*]\s+/, "").replace(/\*\*(.+?)\*\*/g, "$1");
      if (last && last.kind === "ul") last.items.push(item);
      else out.push({ kind: "ul", items: [item] });
    } else {
      out.push({ kind: "p", text: line.replace(/\*\*(.+?)\*\*/g, "$1") });
    }
  }
  return out;
}

/**
 * The quiet line above a staff answer saying what the agent looked at
 * (server `resolved`). Display only. Empty when there is nothing to say.
 * @param {import("../cloud/knowledge.js").AskResolved | undefined} resolved
 * @returns {string}
 */
export function resolvedLabel(resolved) {
  if (!resolved || typeof resolved !== "object") return "";
  const names = (Array.isArray(resolved.orgs) ? resolved.orgs : [])
    .map((o) => (o && typeof o.name === "string" ? o.name : ""))
    .filter(Boolean);
  switch (resolved.mode) {
    case "client":
      return names.length ? `Looked at: ${names.join(", ")}` : "";
    case "clients":
      return names.length ? `Compared: ${names.join(", ")}` : "";
    case "all":
      return "Across all clients";
    case "internal":
      return "BeDeveloped internal";
    default:
      return "";
  }
}
