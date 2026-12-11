// Source labels under staff answers (live check, 11 Dec 2026: documents with
// no pillar showed "Pillar null").
import { describe, expect, it } from "vitest";
import { sourceLabel } from "../../src/views/knowledge-admin.js";

describe("sourceLabel", () => {
  it("names the pillar for a session form", () => {
    expect(sourceLabel({ pillar: "2", sessionName: "Messaging", sessionDate: "2026-11-11" })).toBe(
      "Pillar 2 · Messaging · 2026-11-11",
    );
  });
  it("says Document when a source has no pillar", () => {
    expect(sourceLabel({ pillar: null, sessionName: "Playbook", sessionDate: "2026-12-11" })).toBe(
      "Document · Playbook · 2026-12-11",
    );
  });
  it("puts the client first in all-clients answers", () => {
    expect(
      sourceLabel({
        clientName: "Fosway",
        pillar: "review",
        sessionName: "Audit",
        sessionDate: "2026-12-01",
      }),
    ).toMatch(/^Fosway · .* · Audit · 2026-12-01$/);
  });
});
