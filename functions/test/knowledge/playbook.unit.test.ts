// Client playbooks and answer lengths (17 Dec 2026 call with Luke): a playbook
// is split by pillar into one document record per pillar, re-uploads replace
// each pillar's record, and an ask can request a small, medium or large answer.

import { beforeEach, describe, expect, it } from "vitest";
import {
  LARGE_STYLE_RULE,
  LENGTH_MAX_TOKENS,
  MEDIUM_STYLE_RULE,
  promptFor,
  STYLE_RULE,
  styleRule,
} from "../../src/knowledge/answer";
import { RETRIEVE_LIMITS } from "../../src/knowledge/ask";
import { handleAsk, handleIngest, type Caller, type HandlerDeps } from "../../src/knowledge/handlers";
import { QUERIES_COLLECTION, UPLOADS_COLLECTION } from "../../src/knowledge/logs";
import { playbookRecordTitle, splitPlaybook } from "../../src/knowledge/playbook";
import { CHUNKS_COLLECTION, RECORDS_COLLECTION } from "../../src/knowledge/types";
import { FakeFirestore, hashingEmbedder, stubAnswerer, stubDescriber } from "./fakes";

const b64 = (s: string) => Buffer.from(s, "utf8").toString("base64");
const admin: Caller = { uid: "u-admin", role: "admin" };
const para = (label: string) =>
  `${label} detail. `.repeat(20) + "The client agreed the focus and the next step is a review in January.";

const PLAYBOOK = [
  "NORTHWIND ANALYTICS",
  "Commercial Growth Playbook",
  "Contents",
  "Executive overview",
  "1. Strategy, ICP and Market Positioning",
  "Roadmap, actions and ways of working",
  "Executive overview",
  para("Overview"),
  "Pillar | What has been delivered | Next focus\n1. Strategy | ICP | Validate",
  "Pillar 1: Strategy, ICP and Market Positioning",
  para("Ideal client profile"),
  "Size | 50 to 500 staff\nSector | Logistics",
  "Pillar 3: Demand Generation and Behavioural Drivers",
  para("Outbound sequence"),
  "Pillar 8: Partnerships and Channel Development",
  "Not yet started.",
  "Roadmap, actions and ways of working",
  para("Roadmap"),
].join("\n\n");

describe("splitPlaybook", () => {
  it("splits on pillar headings; front matter and the closing roadmap form the review part", () => {
    const parts = splitPlaybook(PLAYBOOK);
    expect(parts.map((p) => p.pillar)).toEqual(["review", "1", "3"]);
    const review = parts[0];
    expect(review.text).toContain("Overview detail.");
    expect(review.text).toContain("Roadmap detail.");
    expect(parts[1].heading).toBe("Pillar 1: Strategy, ICP and Market Positioning");
    expect(parts[1].text).toContain("Size | 50 to 500 staff");
    expect(parts[1].text).not.toContain("Outbound");
    // Pillar 3 ends where the roadmap starts.
    expect(parts[2].text).not.toContain("Roadmap detail.");
  });

  it("drops a pillar with almost nothing under it, and finds nothing without pillar headings", () => {
    expect(splitPlaybook(PLAYBOOK).some((p) => p.pillar === "8")).toBe(false);
    expect(splitPlaybook("Just some notes.\n\nNo headings here.")).toEqual([]);
  });

  it("titles each record by pillar, so a new playbook replaces it", () => {
    expect(playbookRecordTitle("Playbook", "3")).toBe("Playbook: Pillar 3: Demand Generation & Behavioural Drivers");
    expect(playbookRecordTitle("Playbook", "review")).toBe("Playbook: Overview and roadmap");
  });
});

let fake: FakeFirestore;
let answerer: ReturnType<typeof stubAnswerer>;
let deps: HandlerDeps;
let clock = 0;

beforeEach(() => {
  fake = new FakeFirestore();
  fake.col("orgs").set("org-nw", { name: "Northwind Analytics" });
  answerer = stubAnswerer();
  clock = 0;
  deps = {
    db: fake.asFirestore(),
    embedder: hashingEmbedder(),
    describer: stubDescriber(),
    answerer,
    clientAccess: false,
    now: () => new Date(Date.UTC(2026, 11, 17 + clock++, 9, 0, 0)),
  };
});

const upload = (text: string, extra: Record<string, unknown> = {}) =>
  handleIngest(deps, admin, { orgId: "org-nw", fileName: "Northwind playbook.txt", fileBase64: b64(text), kind: "playbook", ...extra });

describe("playbook upload", () => {
  it("stores one current document record per pillar, each chunk carrying its pillar", async () => {
    const r = await upload(PLAYBOOK);
    expect(r.kind).toBe("playbook");
    const recs = [...fake.col(RECORDS_COLLECTION).values()];
    expect(recs.map((x) => [x.pillar, x.title]).sort()).toEqual([
      ["1", "Playbook: Pillar 1: Strategy, ICP & Market Positioning"],
      ["3", "Playbook: Pillar 3: Demand Generation & Behavioural Drivers"],
      ["review", "Playbook: Overview and roadmap"],
    ]);
    expect(recs.every((x) => x.documentType === "document" && x.status === "current")).toBe(true);
    const chunks = [...fake.col(CHUNKS_COLLECTION).values()];
    expect(chunks.filter((c) => c.pillar === "1").every((c) => String(c.text).includes("Pillar 1"))).toBe(true);
    expect(fake.col(UPLOADS_COLLECTION).get(r.uploadId)).toMatchObject({ status: "succeeded", kind: "playbook", title: "Playbook" });
  });

  it("next month's playbook replaces each pillar's record and keeps the old chunks as superseded", async () => {
    await upload(PLAYBOOK);
    const before = fake.col(RECORDS_COLLECTION).size;
    const r = await upload(PLAYBOOK.replaceAll("Outbound sequence", "Workshop campaign"), { fileName: "Northwind playbook Jan.txt" });
    expect(fake.col(RECORDS_COLLECTION).size).toBe(before);
    expect(r.replacedChunks).toBeGreaterThan(0);
    const live = [...fake.col(CHUNKS_COLLECTION).values()].filter((c) => c.status === "current");
    expect(live.some((c) => String(c.text).includes("Workshop campaign"))).toBe(true);
    expect(live.some((c) => String(c.text).includes("Outbound sequence"))).toBe(false);
  });

  it("refuses a file with no pillar headings, and a pillar sent with a playbook", async () => {
    await expect(upload("Some notes with no headings.")).rejects.toMatchObject({ code: "invalid-argument" });
    await expect(upload(PLAYBOOK, { pillar: "3" })).rejects.toMatchObject({ code: "invalid-argument" });
  });
});

describe("answer lengths", () => {
  it("small is the unchanged default; medium and large get their own style and cap", () => {
    const base = { question: "q", clientName: "Northwind Analytics", hits: [], coveredPillars: [] };
    expect(styleRule()).toBe(STYLE_RULE);
    expect(promptFor(base)).toContain(STYLE_RULE);
    expect(promptFor({ ...base, length: "medium" })).toContain(MEDIUM_STYLE_RULE);
    expect(promptFor({ ...base, length: "large", scope: "all" })).toContain(LARGE_STYLE_RULE);
    expect(LENGTH_MAX_TOKENS.large).toBeGreaterThan(LENGTH_MAX_TOKENS.medium);
    expect(LENGTH_MAX_TOKENS.medium).toBeGreaterThan(LENGTH_MAX_TOKENS.small);
  });

  it("an ask passes the length to the answerer, reads more for longer answers and logs it", async () => {
    await upload(PLAYBOOK);
    await handleAsk(deps, admin, { orgId: "org-nw", question: "What is the ideal client profile?" });
    await handleAsk(deps, admin, { orgId: "org-nw", question: "What is the ideal client profile?", length: "large" });
    const [small, large] = answerer.seen;
    expect(small.length).toBeUndefined();
    expect(large.length).toBe("large");
    expect(large.hits.length).toBeGreaterThanOrEqual(small.hits.length);
    expect(RETRIEVE_LIMITS.large).toBeGreaterThan(RETRIEVE_LIMITS.small);
    const logs = [...fake.col(QUERIES_COLLECTION).values()];
    expect(logs.map((l) => l.length)).toEqual([undefined, "large"]);
  });

  it("a staff ask that resolves the client from the question keeps the length", async () => {
    await upload(PLAYBOOK);
    await handleAsk(deps, admin, { question: "What did Northwind agree on their ICP?", scope: "auto", length: "medium" });
    expect(answerer.seen.at(-1)?.length).toBe("medium");
  });

  it("refuses an unknown length", async () => {
    await expect(handleAsk(deps, admin, { orgId: "org-nw", question: "q", length: "huge" })).rejects.toMatchObject({
      code: "invalid-argument",
    });
  });
});
