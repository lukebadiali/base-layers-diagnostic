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
