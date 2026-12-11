// tests/cloud/knowledge.test.js
// @ts-check
// Client Knowledge Agent callables: the single knowledgeAdmin callable and
// its typed helpers send the contract's request shapes and unwrap its
// response shapes (docs/client-knowledge-agent/SCOPE-GAPS-CONTRACT.md s7).
import { describe, it, expect, vi, beforeEach } from "vitest";

const { callableSpy } = vi.hoisted(() => ({ callableSpy: vi.fn() }));

vi.mock("../../src/firebase/functions.js", () => ({
  functions: {},
  httpsCallable:
    (/** @type {unknown} */ _f, /** @type {string} */ name) => (/** @type {unknown} */ input) =>
      callableSpy(name, input),
}));

import * as k from "../../src/cloud/knowledge.js";

beforeEach(() => callableSpy.mockReset());

/** @param {unknown} data */
const answer = (data) => callableSpy.mockResolvedValueOnce({ data });

describe("knowledgeAdmin helpers", () => {
  it("knowledgeAdmin calls the knowledgeAdmin callable and returns its data", async () => {
    answer({ tags: [] });
    expect(await k.knowledgeAdmin({ action: "listTags" })).toEqual({ tags: [] });
    expect(callableSpy).toHaveBeenCalledWith("knowledgeAdmin", { action: "listTags" });
  });

  it("listTags unwraps { tags }", async () => {
    const tag = { id: "t1", name: "Funding", description: "d", builtIn: false, status: "active" };
    answer({ tags: [tag] });
    expect(await k.listTags()).toEqual([tag]);
  });

  it("upsertTag and setTagStatus send their action and unwrap { tag }", async () => {
    answer({ tag: { id: "t1" } });
    expect(await k.upsertTag({ name: "A", description: "B" })).toEqual({ id: "t1" });
    expect(callableSpy).toHaveBeenLastCalledWith("knowledgeAdmin", {
      action: "upsertTag",
      name: "A",
      description: "B",
    });
    answer({ tag: { id: "t1", status: "retired" } });
    await k.setTagStatus({ id: "t1", status: "retired" });
    expect(callableSpy).toHaveBeenLastCalledWith("knowledgeAdmin", {
      action: "setTagStatus",
      id: "t1",
      status: "retired",
    });
  });

  it("updateDocument unwraps { record } and listVersions unwraps { versions }", async () => {
    answer({ record: { recordId: "r1", title: "New" } });
    expect(await k.updateDocument({ recordId: "r1", title: "New" })).toEqual({
      recordId: "r1",
      title: "New",
    });
    answer({ versions: [{ uploadId: "u1" }] });
    expect(await k.listVersions({ recordId: "r1" })).toEqual([{ uploadId: "u1" }]);
    expect(callableSpy).toHaveBeenLastCalledWith("knowledgeAdmin", {
      action: "listVersions",
      recordId: "r1",
    });
  });

  it("report settings round-trip", async () => {
    answer({ weeklyEmail: true, recipients: ["a@b.co"] });
    expect(await k.getReportSettings()).toEqual({ weeklyEmail: true, recipients: ["a@b.co"] });
    answer({ weeklyEmail: false, recipients: [] });
    await k.setReportSettings({ weeklyEmail: false, recipients: [] });
    expect(callableSpy).toHaveBeenLastCalledWith("knowledgeAdmin", {
      action: "setReportSettings",
      weeklyEmail: false,
      recipients: [],
    });
  });

  it("listWeeklyReports accepts a bare array or { reports }", async () => {
    answer([{ id: "2026-12-07" }]);
    expect(await k.listWeeklyReports({ limit: 5 })).toEqual([{ id: "2026-12-07" }]);
    answer({ reports: [{ id: "2026-11-30" }] });
    expect(await k.listWeeklyReports()).toEqual([{ id: "2026-11-30" }]);
  });

  it("getWeeklyReport accepts the stored report bare or wrapped", async () => {
    const stored = { from: "a", to: "b", createdAt: "c", emailedTo: [], report: { from: "a" } };
    answer(stored);
    expect(await k.getWeeklyReport({ id: "x" })).toEqual(stored);
    answer({ report: stored });
    expect(await k.getWeeklyReport({ id: "x" })).toEqual(stored);
  });

  it("knowledgeIngest passes document fields through", async () => {
    answer({
      uploadId: "u",
      chunks: 3,
      replacedChunks: 0,
      recordId: "o__doc__x",
      kind: "document",
    });
    await k.knowledgeIngest({
      orgId: "o",
      fileName: "x.pdf",
      fileBase64: "AA==",
      kind: "document",
      title: "X",
      pillar: "2",
    });
    expect(callableSpy).toHaveBeenLastCalledWith("knowledgeIngest", {
      orgId: "o",
      fileName: "x.pdf",
      fileBase64: "AA==",
      kind: "document",
      title: "X",
      pillar: "2",
    });
  });
});
