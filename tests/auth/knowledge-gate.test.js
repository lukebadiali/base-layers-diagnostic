// tests/auth/knowledge-gate.test.js
// @ts-check
// Who sees the agent surfaces: the Agent chat page (admins, flag on) and the
// dashboard "Ask about your sessions" box (staff preview vs real clients).
import { describe, it, expect } from "vitest";
import { agentPageVisible, knowledgeWidgetVisible } from "../../src/auth/knowledge-gate.js";

describe("agentPageVisible", () => {
  it.each([
    ["admin", "1", true],
    ["admin", "0", false],
    ["admin", undefined, false],
    ["internal", "1", false],
    ["client", "1", false],
  ])("role=%s flag=%s -> %s", (role, flag, shown) => {
    expect(agentPageVisible({ role }, flag)).toBe(shown);
  });

  it("is hidden with no user", () => {
    expect(agentPageVisible(null, "1")).toBe(false);
  });
});

describe("knowledgeWidgetVisible", () => {
  it.each([
    // clientView, staff, adminFlag, clientFlag, shown
    [true, false, "1", "0", false], // real client before release
    [true, false, "1", "1", true], // real client after release
    [true, false, "0", "1", true],
    [true, true, "1", "0", true], // staff previewing the client view
    [true, true, "0", "1", false], // staff preview needs the admin flag
    [false, true, "1", "1", false], // internal view never shows it
  ])("clientView=%s staff=%s admin=%s client=%s -> %s", (clientView, staff, a, c, shown) => {
    expect(knowledgeWidgetVisible({ clientView, staff, adminFlag: a, clientFlag: c })).toBe(shown);
  });
});
