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
