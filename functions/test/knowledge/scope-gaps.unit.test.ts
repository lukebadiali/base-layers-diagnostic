// Scope-gaps build (docs/client-knowledge-agent/SCOPE-GAPS-CONTRACT.md):
// tag library, general documents, version history, edit after upload, the
// internal BeDeveloped workspace and the knowledgeAdmin callable. Every test
// runs the real handlers against the in-memory Firestore.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { earlierLabel, EARLIER_VERSION_RULE, internalSystemPrompt, promptFor, systemPrompt, userPrompt } from "../../src/knowledge/answer";
import { NOTHING_YET } from "../../src/knowledge/ask";
import { documentHeader, insertTagsLine, rebuildChunkText, splitText } from "../../src/knowledge/chunker";
import { customTagRules, normaliseDocumentDescription, openrouterDescriber } from "../../src/knowledge/describer";
import { extensionOf, extractDocumentText, looksLike } from "../../src/knowledge/extract";
import { FormError } from "../../src/knowledge/form";
import {
  handleAdmin,
  handleAsk,
  handleCoverage,
  handleIngest,
  handleSetStatus,
  handleUploads,
  type Caller,
  type HandlerDeps,
} from "../../src/knowledge/handlers";
import { UPLOADS_COLLECTION } from "../../src/knowledge/logs";
import { MAX_SUPERSEDED_HITS, searchKnowledge } from "../../src/knowledge/retrieve";
import { documentRecordId, orgsWithKnowledge, slugify } from "../../src/knowledge/store";
import {
  BUILT_IN_TAGS,
  cleanLine,
  cleanText,
  normaliseCustomValues,
  tagNameProblem,
  tagsLine,
} from "../../src/knowledge/tags";
import {
  CHUNKS_COLLECTION,
  INTERNAL_ORG_ID,
  INTERNAL_ORG_NAME,
  RECORDS_COLLECTION,
  TAGS_COLLECTION,
} from "../../src/knowledge/types";
import { FakeFirestore, hashingEmbedder, stubAnswerer, stubDescriber, type StubDescriber } from "./fakes";

const fixture = (n: string) => readFileSync(join(__dirname, "fixtures", n));
const b64 = (s: string | Buffer) => (typeof s === "string" ? Buffer.from(s, "utf8") : s).toString("base64");

const admin: Caller = { uid: "u-admin", role: "admin" };
const internal: Caller = { uid: "u-int", role: "internal" };
const nwClient: Caller = { uid: "u-nw", role: "client", orgId: "org-nw" };
const rogueClient: Caller = { uid: "u-rogue", role: "client", orgId: INTERNAL_ORG_ID };

let fake: FakeFirestore;
let answerer: ReturnType<typeof stubAnswerer>;
let describer: StubDescriber;
let embedder: ReturnType<typeof hashingEmbedder>;
let deps: HandlerDeps;
let clock = 0;

beforeEach(() => {
  fake = new FakeFirestore();
  fake.col("orgs").set("org-nw", { name: "Northwind Analytics" });
  fake.col("orgs").set("org-bf", { name: "Bluefin Legal" });
  answerer = stubAnswerer();
  describer = stubDescriber();
  embedder = hashingEmbedder();
  clock = 0;
  deps = {
    db: fake.asFirestore(),
    embedder,
    describer,
    answerer,
    clientAccess: false,
    // A day apart per call, so versions have distinct dates.
    now: () => new Date(Date.UTC(2026, 10, 16 + clock++, 9, 0, 0)),
  };
});

const form = (orgId: string, file: string, who: Caller = admin) =>
  handleIngest(deps, who, { orgId, fileName: file, fileBase64: b64(fixture(file)) });
const doc = (orgId: string, text: string, extra: Record<string, unknown> = {}, who: Caller = admin) =>
  handleIngest(deps, who, { orgId, fileName: "notes.txt", fileBase64: b64(text), kind: "document", ...extra });
const chunks = (pred: (c: Record<string, unknown>) => boolean = () => true) =>
  [...fake.col(CHUNKS_COLLECTION).values()].filter(pred);
const adminCall = (who: Caller | null, data: unknown) => handleAdmin(deps, who, data);

// ── 1. Tag library ─────────────────────────────────────────────────────────

describe("tag library", () => {
  it("lists the 36 built-in tags read-only, then custom tags", async () => {
    expect(BUILT_IN_TAGS).toHaveLength(36);
    expect(new Set(BUILT_IN_TAGS.map((t) => t.name)).size).toBe(36);
    await adminCall(admin, { action: "upsertTag", name: "Funding stage", description: "Seed, Series A and so on." });
    const r = (await adminCall(internal, { action: "listTags" })) as { tags: Array<{ builtIn: boolean; name: string; status: string }> };
    expect(r.tags.filter((t) => t.builtIn)).toHaveLength(36);
    expect(r.tags.at(-1)).toMatchObject({ name: "Funding stage", builtIn: false, status: "active" });
  });

  it("admins create, rename and retire custom tags; names stay unique, built-ins included", async () => {
    const { tag } = (await adminCall(admin, { action: "upsertTag", name: "  Funding\tstage ", description: "Stage\u0007 of funding." })) as {
      tag: { id: string; name: string; description: string; createdBy: string };
    };
    expect(tag).toMatchObject({ name: "Funding stage", description: "Stage of funding.", createdBy: "u-admin" });
    await expect(adminCall(admin, { action: "upsertTag", name: "funding STAGE", description: "x" })).rejects.toMatchObject({
      code: "already-exists",
    });
    await expect(adminCall(admin, { action: "upsertTag", name: "Competitors", description: "x" })).rejects.toMatchObject({
      code: "already-exists",
    });
    const renamed = (await adminCall(admin, { action: "upsertTag", id: tag.id, name: "Funding round", description: "Round." })) as {
      tag: { id: string; name: string };
    };
    expect(renamed.tag).toMatchObject({ id: tag.id, name: "Funding round" });
    const retired = (await adminCall(admin, { action: "setTagStatus", id: tag.id, status: "retired" })) as { tag: { status: string } };
    expect(retired.tag.status).toBe("retired");
    expect(fake.col(TAGS_COLLECTION).get(tag.id)).toMatchObject({ name: "Funding round", status: "retired" });
  });

  it("refuses bad names, over-long text, built-in edits and unknown ids", async () => {
    await expect(adminCall(admin, { action: "upsertTag", name: "a: b", description: "x" })).rejects.toMatchObject({ code: "invalid-argument" });
    await expect(adminCall(admin, { action: "upsertTag", name: "x".repeat(61), description: "x" })).rejects.toMatchObject({
      code: "invalid-argument",
    });
    await expect(adminCall(admin, { action: "upsertTag", name: "\u0000\u0001", description: "x" })).rejects.toMatchObject({
      code: "invalid-argument",
    });
    await expect(adminCall(admin, { action: "upsertTag", name: "ok", description: "x".repeat(401) })).rejects.toMatchObject({
      code: "invalid-argument",
    });
    await expect(adminCall(admin, { action: "upsertTag", id: "builtin:client", name: "Customer", description: "x" })).rejects.toMatchObject({
      code: "invalid-argument",
    });
    await expect(adminCall(admin, { action: "setTagStatus", id: "builtin:client", status: "retired" })).rejects.toMatchObject({
      code: "invalid-argument",
    });
    await expect(adminCall(admin, { action: "setTagStatus", id: "nope", status: "retired" })).rejects.toMatchObject({ code: "not-found" });
  });

  it("cleans user text and tag values", () => {
    expect(cleanLine("a\u202Eb\u2028c\r\nd")).toBe("a b c d");
    expect(cleanText("one\r\n\r\n\r\n\u0000two")).toBe("one\n\ntwo");
    expect(tagNameProblem("x|y")).toMatch(/may not contain/);
    expect(
      normaliseCustomValues(
        [
          { name: "funding stage", values: ["Seed", "seed", " Series\nA ", 3, ""] },
          { name: "Unknown", values: ["x"] },
        ],
        ["Funding stage"],
      ),
    ).toEqual({ "Funding stage": ["Seed", "Series A"] });
    expect(tagsLine({ B: ["2"], A: ["1", "x"] })).toBe("Tags: A: 1, x; B: 2");
    expect(tagsLine({})).toBe("");
  });

  it("ingest gives the describer active custom tags only and writes found values into chunks and record", async () => {
    await adminCall(admin, { action: "upsertTag", name: "Funding stage", description: "Stage of funding." });
    const { tag } = (await adminCall(admin, { action: "upsertTag", name: "Old tag", description: "Retired." })) as { tag: { id: string } };
    await adminCall(admin, { action: "setTagStatus", id: tag.id, status: "retired" });
    describer.customValues = { "Funding stage": ["Series B"], "Old tag": ["should not appear"] };

    await form("org-nw", "northwind-p1-v1.docx");
    expect(describer.tagCalls.at(-1)).toEqual([{ name: "Funding stage", description: "Stage of funding." }]);
    const live = chunks((c) => c.status === "current");
    expect(live.every((c) => String(c.text).split("\n\n")[1] === "Tags: Funding stage: Series B")).toBe(true);
    expect(live.every((c) => (c.tags as { custom: unknown }).custom && c.tagsLine === "Tags: Funding stage: Series B")).toBe(true);
    expect(fake.col(RECORDS_COLLECTION).get("org-nw__1")!.tags).toEqual({ custom: { "Funding stage": ["Series B"] } });
  });

  it("with no custom tags the describer is called exactly as before", async () => {
    await form("org-nw", "northwind-p1-v1.docx");
    expect(describer.tagCalls).toEqual([undefined]);
    expect(chunks().every((c) => !String(c.text).includes("Tags:"))).toBe(true);
  });

  it("the OpenRouter describer adds custom tags to the prompt and schema only when there are some", async () => {
    const bodies: Array<{ messages: Array<{ content: string }>; response_format: { json_schema: { schema: { required: string[] } } } }> = [];
    const empty = {
      jobTitles: [], targetOrganisations: [], competitors: [], positionChanges: [], proofPoints: [], mainPoints: [],
      keyTakeaways: [], commonThemes: [], keyDecisions: [], pillarKeyPoints: [], topicAreaKeyPoints: [], openQuestions: [],
      clientContext: "",
    };
    const fetchImpl = async (_url: string, init: RequestInit) => {
      bodies.push(JSON.parse(String(init.body)));
      const content = JSON.stringify({ ...empty, customTags: [{ name: "funding stage", values: ["Seed"] }, { name: "x", values: ["y"] }] });
      return new Response(JSON.stringify({ provider: "p", choices: [{ message: { content } }] }), { status: 200 });
    };
    const d = openrouterDescriber({ apiKey: "k", fetchImpl: fetchImpl as typeof fetch });
    const r = await d.describeDocument!({ title: "Plan", clientName: "C", text: "body" }, [{ name: "Funding stage", description: "Stage." }]);
    expect(r.customTags).toEqual({ "Funding stage": ["Seed"] });
    expect(bodies[0].messages[0].content).toContain("- Funding stage: Stage.");
    expect(bodies[0].response_format.json_schema.schema.required).toContain("customTags");
    await d.describeDocument!({ title: "Plan", clientName: "C", text: "body" });
    expect(bodies[1].messages[0].content).not.toContain("Custom tags");
    expect(bodies[1].response_format.json_schema.schema.required).not.toContain("customTags");
    expect(customTagRules([])).toEqual([]);
  });
});

// ── 2. General documents ───────────────────────────────────────────────────

describe("general documents", () => {
  it("ingests a .txt under a title, tagged and chunked, with recordId and kind in the result and the log", async () => {
    const r = await doc("org-nw", "Week one: discovery workshop with the sales leadership.\n\nAgree the ICP first.", {
      title: "Delivery Playbook",
      pillar: "3",
    });
    expect(r).toMatchObject({
      orgId: "org-nw",
      kind: "document",
      recordId: "org-nw__doc__delivery-playbook",
      pillar: "3",
      title: "Delivery Playbook",
      replacedChunks: 0,
    });
    const rec = fake.col(RECORDS_COLLECTION).get(r.recordId)!;
    expect(rec).toMatchObject({ documentType: "document", kind: "document", title: "Delivery Playbook", pillar: "3", status: "current" });
    const c = chunks();
    expect(c.map((x) => x.kind).sort()).toEqual(["document", "overview"]);
    expect(String(c[0].text).split("\n")[0]).toBe("Client: Northwind Analytics | Document: Delivery Playbook | Pillar 3: Demand Generation & Behavioural Drivers | Date: 2026-11-16");
    expect(describer.docs[0]).toMatchObject({ title: "Delivery Playbook", clientName: "Northwind Analytics", pillar: "3" });
    expect(fake.col(UPLOADS_COLLECTION).get(r.uploadId)).toMatchObject({ status: "succeeded", kind: "document", recordId: r.recordId, title: "Delivery Playbook" });
  });

  it("reads .md, .pdf and .docx; defaults the title to the file name; pillar is optional", async () => {
    const md = await handleIngest(deps, admin, { orgId: "org-nw", fileName: "Pricing notes.md", fileBase64: b64("# Pricing\n\nValue based."), kind: "document" });
    expect(md).toMatchObject({ title: "Pricing notes", pillar: null, recordId: "org-nw__doc__pricing-notes" });
    const pdf = await handleIngest(deps, admin, {
      orgId: "org-nw",
      fileName: "playbook.pdf",
      fileBase64: b64(fixture("delivery-playbook.pdf")),
      kind: "document",
      title: "Playbook",
    });
    expect(pdf.chunks).toBeGreaterThan(0);
    expect(chunks((c) => c.recordId === pdf.recordId).some((c) => String(c.text).includes("Agree the ICP before any outbound"))).toBe(true);
    const docx = await handleIngest(deps, admin, {
      orgId: "org-nw",
      fileName: "northwind.docx",
      fileBase64: b64(fixture("northwind-p1-v1.docx")),
      kind: "document",
    });
    expect(chunks((c) => c.recordId === docx.recordId).some((c) => String(c.text).includes("Northwind"))).toBe(true);
  });

  it("refuses unsupported types, content that does not match the extension, empty text and form-only fields", async () => {
    const send = (fileName: string, body: Buffer | string, extra: Record<string, unknown> = {}) =>
      handleIngest(deps, admin, { orgId: "org-nw", fileName, fileBase64: b64(body), kind: "document", ...extra });
    await expect(send("a.exe", "x")).rejects.toMatchObject({ code: "invalid-argument" });
    await expect(send("a.pdf", "not a pdf")).rejects.toMatchObject({ code: "invalid-argument", message: expect.stringMatching(/not a valid .pdf/) });
    await expect(send("a.docx", "%PDF-1.4")).rejects.toMatchObject({ code: "invalid-argument" });
    await expect(send("a.txt", Buffer.from([0x41, 0x00, 0x42]))).rejects.toMatchObject({ code: "invalid-argument" });
    await expect(send("a.txt", Buffer.from([0xff, 0xfe, 0x41]))).rejects.toMatchObject({ code: "invalid-argument" });
    await expect(send("a.txt", " \n\u0001 ")).rejects.toMatchObject({ code: "invalid-argument", message: expect.stringMatching(/No text/) });
    await expect(send("a.txt", "x", { title: "   " })).rejects.toMatchObject({ code: "invalid-argument" });
    await expect(send("a.txt", "x", { title: "x".repeat(201) })).rejects.toMatchObject({ code: "invalid-argument" });
    await expect(
      handleIngest(deps, admin, { orgId: "org-nw", fileName: "f.docx", fileBase64: b64(fixture("northwind-p1-v1.docx")), title: "T" }),
    ).rejects.toMatchObject({ code: "invalid-argument" });
    await expect(doc("org-nw", "text", {}, nwClient)).rejects.toMatchObject({ code: "permission-denied" });
    expect(fake.col(CHUNKS_COLLECTION).size).toBe(0);
  });

  it("the same title replaces the document (old chunks superseded); another title is kept alongside", async () => {
    await doc("org-nw", "Version one says target fintech.", { title: "ICP note" });
    const r = await doc("org-nw", "Version two says target logistics.", { title: "icp NOTE" });
    expect(r.recordId).toBe("org-nw__doc__icp-note");
    expect(r.replacedChunks).toBe(2);
    await doc("org-nw", "Unrelated.", { title: "Other note" });
    expect(fake.col(RECORDS_COLLECTION).size).toBe(2);
    expect(chunks((c) => c.recordId === r.recordId && c.status === "superseded" && c.kind === "document").every((c) => String(c.text).includes("fintech"))).toBe(true);
    expect(chunks((c) => c.recordId === r.recordId && c.status === "current").every((c) => !String(c.text).includes("fintech"))).toBe(true);
  });

  it("documents answer questions and appear as sources by title", async () => {
    await doc("org-nw", "The discovery workshop runs in week one with sales leadership.", { title: "Workshop plan" });
    const r = await handleAsk(deps, internal, { orgId: "org-nw", question: "When is the discovery workshop?" });
    expect(r.answered).toBe(true);
    expect(r.sources).toEqual([{ pillar: null, kind: "document", sessionName: "Workshop plan", sessionDate: "2026-11-16" }]);
  });

  it("text helpers: extension, content checks, splitting and headers", async () => {
    expect(extensionOf("A.PDF")).toBe(".pdf");
    expect(extensionOf("a.doc")).toBeNull();
    expect(looksLike(".docx", fixture("northwind-p1-v1.docx"))).toBe(true);
    expect(looksLike(".pdf", fixture("delivery-playbook.pdf"))).toBe(true);
    await expect(extractDocumentText(Buffer.from("%PDF-1.4 broken"), "x.pdf")).rejects.toThrow(FormError);
    const parts = splitText(Array.from({ length: 30 }, (_, i) => `Paragraph ${i} ${"word ".repeat(40)}`).join("\n\n"));
    expect(parts.length).toBeGreaterThan(3);
    expect(parts.every((p) => p.length <= 2000)).toBe(true);
    expect(splitText("x".repeat(5000)).every((p) => p.length <= 2000)).toBe(true);
    expect(documentHeader({ clientName: "C", title: "T", pillar: "review", date: "2026-01-01" })).toBe("Client: C | Document: T | Review | Date: 2026-01-01");
    expect(slugify("Ça va? 2026 Plan!")).toBe("ca-va-2026-plan");
    expect(documentRecordId("o", "A b")).toBe("o__doc__a-b");
    expect(normaliseDocumentDescription({
      jobTitles: [], targetOrganisations: [], competitors: [], positionChanges: [], proofPoints: [], mainPoints: [],
      keyTakeaways: [], commonThemes: [], keyDecisions: [], pillarKeyPoints: [], openQuestions: [], clientContext: "",
      topicAreaKeyPoints: [{ area: "abm & abs", points: ["p"] }],
    }, "3").topicAreaKeyPoints).toEqual([{ area: "ABM and ABS", points: ["p"] }]);
  });
});

// ── 3. Version history ─────────────────────────────────────────────────────

describe("version history", () => {
  it("records keep versions; listVersions returns them; coverage adds recordId, kind, title, versions and documents", async () => {
    const v1 = await form("org-nw", "northwind-p1-v1.docx");
    const v2 = await form("org-nw", "northwind-p1-v2.docx");
    await doc("org-nw", "Body.", { title: "Playbook" });
    const { versions } = (await adminCall(internal, { action: "listVersions", recordId: "org-nw__1" })) as {
      versions: Array<{ uploadId: string; supersededAt?: string; sessionDate?: string; chunkCount: number }>;
    };
    expect(versions.map((v) => v.uploadId)).toEqual([v1.uploadId, v2.uploadId]);
    expect(versions[0]).toMatchObject({ sessionDate: "2026-10-14", chunkCount: 8, supersededAt: expect.any(String) });
    expect(versions[1].supersededAt).toBeUndefined();

    const c = await handleCoverage(deps, internal, { orgId: "org-nw" });
    expect(c.pillars[0]).toMatchObject({ recordId: "org-nw__1", kind: "session_form", pillar: "1" });
    expect(c.pillars[0].versions).toHaveLength(2);
    expect(c.pillars[0].customTags).toEqual({});
    expect(c.documents).toEqual([
      expect.objectContaining({ recordId: "org-nw__doc__playbook", kind: "document", title: "Playbook", pillar: null, status: "current" }),
    ]);
    await expect(adminCall(internal, { action: "listVersions", recordId: "org-nw__9" })).rejects.toMatchObject({ code: "not-found" });
  });

  it("versions name the uploader from users/{uid} when known, and keep the id otherwise", async () => {
    await form("org-nw", "northwind-p1-v1.docx");
    const uid = (fake.col(RECORDS_COLLECTION).get("org-nw__1") as { uploadedBy: string }).uploadedBy;
    fake.col("users").set(uid, { name: "Jane Francis", email: "jane@example.com" });
    const { versions } = (await adminCall(internal, { action: "listVersions", recordId: "org-nw__1" })) as {
      versions: Array<{ uploadedBy: string; uploadedByName?: string }>;
    };
    expect(versions[0]).toMatchObject({ uploadedBy: uid, uploadedByName: "Jane Francis" });
    const c = await handleCoverage(deps, internal, { orgId: "org-nw" });
    expect(c.pillars[0].versions[0].uploadedByName).toBe("Jane Francis");
    fake.col("users").delete(uid);
    const again = (await adminCall(internal, { action: "listVersions", recordId: "org-nw__1" })) as {
      versions: Array<{ uploadedByName?: string }>;
    };
    expect(again.versions[0].uploadedByName).toBeUndefined();
  });

  it("a record written before versions existed is read as one version, and its chunks are superseded on replace", async () => {
    await form("org-nw", "northwind-p1-v1.docx");
    // Make it look like a pre-scope-gaps record: no versions, no recordId on chunks.
    const rec = fake.col(RECORDS_COLLECTION).get("org-nw__1")!;
    delete rec.versions;
    for (const ch of fake.col(CHUNKS_COLLECTION).values()) {
      delete ch.recordId;
      delete ch.uploadId;
    }
    const r = await form("org-nw", "northwind-p1-v2.docx");
    expect(r.replacedChunks).toBe(8);
    const versions = fake.col(RECORDS_COLLECTION).get("org-nw__1")!.versions as Array<{ uploadId: string }>;
    expect(versions).toHaveLength(2);
    expect(chunks((c) => c.status === "superseded").every((c) => c.recordId === "org-nw__1")).toBe(true);
  });

  it("retrieval adds at most 3 earlier-version chunks, labelled, after the current ones", async () => {
    await form("org-nw", "northwind-p1-v1.docx");
    await form("org-nw", "northwind-p1-v2.docx");
    const hits = await searchKnowledge(deps.db, embedder, { orgId: "org-nw", query: "ideal customer logistics", limit: 5, superseded: 10 });
    const earlier = hits.filter((h) => h.supersededAt !== undefined);
    expect(earlier.length).toBe(MAX_SUPERSEDED_HITS);
    expect(hits.slice(0, hits.length - earlier.length).every((h) => h.supersededAt === undefined)).toBe(true);
    expect(earlier.every((h) => h.sessionDate === "2026-10-14")).toBe(true);
    const plain = await searchKnowledge(deps.db, embedder, { orgId: "org-nw", query: "ideal customer", limit: 5 });
    expect(plain.every((h) => h.supersededAt === undefined)).toBe(true);
  });

  it("the answerer sees earlier versions labelled, with the current-wins rule; sources name current material only", async () => {
    await form("org-nw", "northwind-p1-v1.docx");
    await form("org-nw", "northwind-p1-v2.docx");
    const r = await handleAsk(deps, internal, { orgId: "org-nw", question: "What changed about the ideal customer?" });
    const seen = answerer.seen.at(-1)!;
    const earlier = seen.hits.filter((h) => h.supersededAt !== undefined);
    expect(earlier.length).toBeGreaterThan(0);
    expect(earlier.length).toBeLessThanOrEqual(3);
    expect(promptFor(seen)).toContain(EARLIER_VERSION_RULE);
    expect(userPrompt(seen.question, seen.hits)).toMatch(/\[Excerpt \d+\]\nEarlier version \(replaced 2026-11-17\)\n/);
    expect(r.sources?.every((s) => s.sessionDate === "2026-11-11")).toBe(true);
  });

  it("superseded chunks never cross orgs", async () => {
    await form("org-nw", "northwind-p1-v1.docx");
    await form("org-nw", "northwind-p1-v2.docx");
    await form("org-bf", "bluefin-p1.docx");
    const hits = await searchKnowledge(deps.db, embedder, { orgId: "org-bf", query: "ideal customer logistics freight", superseded: 3 });
    expect(hits.every((h) => h.orgId === "org-bf")).toBe(true);
    expect(hits.some((h) => h.supersededAt !== undefined)).toBe(false);
    deps.clientAccess = true;
    fake.col("orgs").set("org-bf", { name: "Bluefin Legal" });
    const bfClient: Caller = { uid: "u-bf", role: "client", orgId: "org-bf" };
    await handleAsk(deps, bfClient, { question: "What did we agree about logistics and freight firms?" });
    expect(answerer.seen.at(-1)!.hits.every((h) => h.orgId === "org-bf" && !h.text.startsWith("Client: Northwind"))).toBe(true);
  });

  it("fails closed if the earlier-version query ever returns another org's chunk", async () => {
    await form("org-nw", "northwind-p1-v1.docx");
    await form("org-nw", "northwind-p1-v2.docx");
    await form("org-bf", "bluefin-p1.docx");
    // Simulate an index bug: the superseded query drops its orgId filter.
    const real = fake.query.bind(fake);
    type Q = Parameters<typeof real>;
    (fake as unknown as { query: (...a: Q) => ReturnType<typeof real> }).query = (collection, filters = [], order, max) =>
      real(
        collection,
        filters.some((f) => f.field === "status" && f.value === "superseded") ? filters.filter((f) => f.field !== "orgId") : filters,
        order,
        max,
      );
    await expect(searchKnowledge(deps.db, embedder, { orgId: "org-bf", query: "ideal customer", superseded: 3 })).rejects.toThrow(
      /another client's material/,
    );
  });

  it("archive covers superseded chunks; restore returns them to superseded, not current", async () => {
    await form("org-nw", "northwind-p1-v1.docx");
    await form("org-nw", "northwind-p1-v2.docx");
    await handleSetStatus(deps, admin, { orgId: "org-nw", status: "archived" });
    expect(chunks((c) => c.orgId === "org-nw").every((c) => c.status === "archived")).toBe(true);
    expect(await searchKnowledge(deps.db, embedder, { orgId: "org-nw", query: "customer", superseded: 3 })).toEqual([]);
    // Archiving twice keeps what each chunk was.
    await handleSetStatus(deps, admin, { orgId: "org-nw", status: "archived" });
    await handleSetStatus(deps, admin, { orgId: "org-nw", status: "current" });
    expect(chunks((c) => c.status === "current").every((c) => c.sessionDate === "2026-11-11")).toBe(true);
    expect(chunks((c) => c.status === "superseded")).toHaveLength(8);
    expect(chunks((c) => c.status === "superseded").every((c) => c.sessionDate === "2026-10-14")).toBe(true);
  });

  it("prompt pieces: the rule and label appear only when earlier versions are sent", () => {
    expect(systemPrompt("Acme", ["1"], "short")).not.toContain("Earlier version");
    expect(systemPrompt("Acme", ["1"], "short", false, true)).toContain(EARLIER_VERSION_RULE);
    expect(earlierLabel({})).toBe("");
    expect(earlierLabel({ supersededAt: "2026-11-20T09:00:00.000Z" })).toBe("Earlier version (replaced 2026-11-20)\n");
  });
});

// ── 4. Edit after upload ───────────────────────────────────────────────────

describe("updateDocument", () => {
  beforeEach(async () => {
    await adminCall(admin, { action: "upsertTag", name: "Funding stage", description: "Stage." });
  });

  it("renames a document and sets its tags: record, current chunks' header and Tags line, re-embedded", async () => {
    const r = await doc("org-nw", "Discovery runs in week one.", { title: "Old title" });
    const before = chunks((c) => c.recordId === r.recordId).map((c) => c.embedding);
    const embedCalls = embedder.calls.length;
    const { record } = (await adminCall(admin, {
      action: "updateDocument",
      recordId: r.recordId,
      title: " New\u0007 title ",
      customTags: { "funding stage": ["Seed"] },
    })) as { record: { title: string; customTags: Record<string, string[]> } };
    expect(record).toMatchObject({ title: "New title", customTags: { "Funding stage": ["Seed"] } });
    expect(embedder.calls.length).toBe(embedCalls + 1);
    const after = chunks((c) => c.recordId === r.recordId);
    expect(after.every((c) => /^Client: Northwind Analytics \| Document: New title \| Date: 2026-11-\d\d\n\nTags: Funding stage: Seed\n\n/.test(String(c.text)))).toBe(true);
    expect(after.map((c) => c.embedding)).not.toEqual(before);
    expect(fake.col(RECORDS_COLLECTION).get(r.recordId)).toMatchObject({ title: "New title", titleKey: "new-title", tags: { custom: { "Funding stage": ["Seed"] } } });

    // Clearing the tags removes the line again.
    await adminCall(admin, { action: "updateDocument", recordId: r.recordId, customTags: {} });
    expect(chunks((c) => c.recordId === r.recordId).every((c) => !String(c.text).includes("Tags:"))).toBe(true);

    // Uploading under the new title replaces the renamed record.
    const again = await doc("org-nw", "Discovery now runs in week two.", { title: "New title" });
    expect(again.recordId).toBe(r.recordId);
    expect(again.replacedChunks).toBe(after.length);
  });

  it("sets tags on a form; a form's title cannot be edited; superseded chunks are untouched", async () => {
    await form("org-nw", "northwind-p1-v1.docx");
    await form("org-nw", "northwind-p1-v2.docx");
    const oldTexts = chunks((c) => c.status === "superseded").map((c) => c.text);
    await adminCall(admin, { action: "updateDocument", recordId: "org-nw__1", customTags: { "Funding stage": ["Series A"] } });
    expect(chunks((c) => c.status === "current").every((c) => String(c.text).split("\n\n")[1] === "Tags: Funding stage: Series A")).toBe(true);
    expect(chunks((c) => c.status === "superseded").map((c) => c.text)).toEqual(oldTexts);
    await expect(adminCall(admin, { action: "updateDocument", recordId: "org-nw__1", title: "X" })).rejects.toMatchObject({
      code: "invalid-argument",
    });
  });

  it("refuses unknown tags, title clashes, empty edits, missing records, archived clients and non-admins", async () => {
    const a = await doc("org-nw", "A.", { title: "Alpha" });
    await doc("org-nw", "B.", { title: "Beta" });
    await expect(adminCall(admin, { action: "updateDocument", recordId: a.recordId, customTags: { Nope: ["x"] } })).rejects.toMatchObject({
      code: "invalid-argument",
    });
    await expect(adminCall(admin, { action: "updateDocument", recordId: a.recordId, title: "beta" })).rejects.toMatchObject({
      code: "already-exists",
    });
    await expect(adminCall(admin, { action: "updateDocument", recordId: a.recordId })).rejects.toMatchObject({ code: "invalid-argument" });
    await expect(adminCall(admin, { action: "updateDocument", recordId: "org-nw__doc__zzz", title: "Z" })).rejects.toMatchObject({
      code: "not-found",
    });
    await expect(adminCall(internal, { action: "updateDocument", recordId: a.recordId, title: "Z" })).rejects.toMatchObject({
      code: "permission-denied",
    });
    await handleSetStatus(deps, admin, { orgId: "org-nw", status: "archived" });
    await expect(adminCall(admin, { action: "updateDocument", recordId: a.recordId, title: "Z" })).rejects.toMatchObject({
      code: "failed-precondition",
    });
  });

  it("chunk text helpers keep the body and swap only the tags paragraph", () => {
    expect(insertTagsLine("H\n\nbody", "Tags: a: 1")).toBe("H\n\nTags: a: 1\n\nbody");
    expect(insertTagsLine("H", "Tags: a: 1")).toBe("H\n\nTags: a: 1");
    expect(rebuildChunkText("H\n\nTags: a: 1\n\nbody", "Tags: a: 1", "Tags: b: 2", "H2")).toBe("H2\n\nTags: b: 2\n\nbody");
    // A body that happens to start "Tags:" but is not the stored line is kept.
    expect(rebuildChunkText("H\n\nTags: mine\n\nbody", "", "")).toBe("H\n\nTags: mine\n\nbody");
  });
});

// ── 5. Internal workspace ──────────────────────────────────────────────────

describe("internal BeDeveloped workspace", () => {
  it("staff ingest documents and forms there and ask it with the internal prompt", async () => {
    const r = await doc(INTERNAL_ORG_ID, "Always run the ICP workshop before any outbound work.", { title: "Delivery rules" }, internal);
    expect(r.recordId).toBe(`${INTERNAL_ORG_ID}__doc__delivery-rules`);
    expect(String(chunks()[0].text)).toContain(`Client: ${INTERNAL_ORG_NAME}`);
    const a = await handleAsk(deps, internal, { orgId: INTERNAL_ORG_ID, question: "When do we run the ICP workshop?" });
    expect(a.answered).toBe(true);
    const seen = answerer.seen.at(-1)!;
    expect(seen.scope).toBe("internal");
    expect(seen.clientName).toBe(INTERNAL_ORG_NAME);
    expect(promptFor(seen)).toBe(internalSystemPrompt("bullets"));
    expect(promptFor(seen)).toContain("internal delivery guidance for BeDeveloped staff");
    const cov = await handleCoverage(deps, internal, { orgId: INTERNAL_ORG_ID });
    expect(cov.documents).toHaveLength(1);
    const ups = await handleUploads(deps, internal, { orgId: INTERNAL_ORG_ID });
    expect(ups.uploads).toHaveLength(1);
  });

  it("a client can never ask it: not with a payload orgId, not even with a token naming it, not with access on", async () => {
    await doc(INTERNAL_ORG_ID, "Internal pricing guidance.", { title: "Pricing" }, admin);
    deps.clientAccess = true;
    await expect(handleAsk(deps, nwClient, { orgId: INTERNAL_ORG_ID, question: "Pricing?" })).rejects.toMatchObject({
      code: "permission-denied",
    });
    await expect(handleAsk(deps, rogueClient, { question: "Pricing?" })).rejects.toMatchObject({ code: "permission-denied" });
    await expect(handleAsk(deps, rogueClient, { orgId: INTERNAL_ORG_ID, question: "Pricing?" })).rejects.toMatchObject({
      code: "permission-denied",
    });
    expect(answerer.seen).toHaveLength(0);
    await expect(doc(INTERNAL_ORG_ID, "x", { title: "X" }, nwClient)).rejects.toMatchObject({ code: "permission-denied" });
  });

  it("is never part of scope all", async () => {
    await doc(INTERNAL_ORG_ID, "Internal: target logistics firms first.", { title: "Targets" });
    await form("org-nw", "northwind-p1-v2.docx");
    expect(await orgsWithKnowledge(deps.db)).toEqual(["org-nw"]);
    await handleAsk(deps, admin, { scope: "all", question: "Who should we target first?" });
    const seen = answerer.seen.at(-1)!;
    expect(seen.scope).toBe("all");
    expect(seen.hits.every((h) => h.orgId === "org-nw")).toBe(true);
    // With only internal material, scope all has nothing to say.
    fake.col(RECORDS_COLLECTION).delete("org-nw__1");
    const r = await handleAsk(deps, admin, { scope: "all", question: "Who should we target first?" });
    expect(r.answer).toBe(NOTHING_YET);
  });
});

// ── 7. knowledgeAdmin access ───────────────────────────────────────────────

describe("knowledgeAdmin access", () => {
  const actions = [
    { action: "listTags" },
    { action: "upsertTag", name: "X", description: "Y" },
    { action: "setTagStatus", id: "t", status: "retired" },
    { action: "updateDocument", recordId: "org-nw__1", title: "T" },
    { action: "listVersions", recordId: "org-nw__1" },
    { action: "getReportSettings" },
    { action: "setReportSettings", weeklyEmail: true, recipients: [] },
    { action: "listWeeklyReports" },
    { action: "getWeeklyReport", id: "2026-11-09" },
  ];

  it("refuses clients on every action, even with client access on, and signed-out callers", async () => {
    deps.clientAccess = true;
    for (const a of actions) {
      await expect(adminCall(nwClient, a)).rejects.toMatchObject({ code: "permission-denied" });
      await expect(adminCall(rogueClient, a)).rejects.toMatchObject({ code: "permission-denied" });
      await expect(adminCall({ uid: "u-x", role: "" }, a)).rejects.toMatchObject({ code: "permission-denied" });
      await expect(adminCall(null, a)).rejects.toMatchObject({ code: "unauthenticated" });
    }
    expect(fake.col(TAGS_COLLECTION).size).toBe(0);
  });

  it("internal staff read but cannot write", async () => {
    for (const a of actions.filter((x) => ["upsertTag", "setTagStatus", "updateDocument", "setReportSettings"].includes(x.action))) {
      await expect(adminCall(internal, a)).rejects.toMatchObject({ code: "permission-denied" });
    }
    await expect(adminCall(internal, { action: "listTags" })).resolves.toBeTruthy();
    await expect(adminCall(internal, { action: "getReportSettings" })).resolves.toEqual({ weeklyEmail: false, recipients: [] });
  });

  it("rejects unknown actions and bad input", async () => {
    await expect(adminCall(admin, { action: "dropTables" })).rejects.toMatchObject({ code: "invalid-argument" });
    await expect(adminCall(admin, {})).rejects.toMatchObject({ code: "invalid-argument" });
    await expect(adminCall(admin, { action: "listWeeklyReports", limit: 27 })).rejects.toMatchObject({ code: "invalid-argument" });
    await expect(adminCall(admin, { action: "getWeeklyReport", id: "../x" })).rejects.toMatchObject({ code: "invalid-argument" });
  });
});
