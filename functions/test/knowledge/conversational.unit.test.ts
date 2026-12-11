// knowledgeAsk in the conversational agent (contract, 11 Dec 2026): staff in
// scope "auto" name clients in plain words and the server resolves them in
// code; clients stay on their own org whatever they type or send.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { handleAsk, handleIngest, type Caller, type HandlerDeps } from "../../src/knowledge/handlers";
import { QUERIES_COLLECTION } from "../../src/knowledge/logs";
import { INTERNAL_ORG_ID, INTERNAL_ORG_NAME } from "../../src/knowledge/types";
import { FakeFirestore, hashingEmbedder, stubAnswerer, stubDescriber, type StubAnswerer } from "./fakes";

const b64 = (n: string) => readFileSync(join(__dirname, "fixtures", n)).toString("base64");
const admin: Caller = { uid: "u-admin", role: "admin" };
const nwClient: Caller = { uid: "u-nw", role: "client", orgId: "org-nw" };

let fake: FakeFirestore;
let answerer: StubAnswerer;
let deps: HandlerDeps;
let clock = 0;

const lastLog = () => [...fake.col(QUERIES_COLLECTION).values()].at(-1) as Record<string, unknown>;
const seenOrgs = () => new Set(answerer.seen.at(-1)!.hits.map((h) => h.orgId));

beforeEach(async () => {
  fake = new FakeFirestore();
  fake.col("orgs").set("org-nw", { name: "Northwind Analytics" });
  fake.col("orgs").set("org-bf", { name: "Bluefin Legal" });
  fake.col("orgs").set("org-oc", { name: "Octopus Consulting" });
  fake.col("orgs").set("org-gone", { name: "Gone Ltd", deletedAt: "2026-12-01T00:00:00Z" });
  answerer = stubAnswerer();
  clock = 0;
  deps = {
    db: fake.asFirestore(),
    embedder: hashingEmbedder(),
    describer: stubDescriber(),
    answerer,
    clientAccess: false,
    now: () => new Date(Date.UTC(2026, 10, 16, 9, 0, clock++)),
  };
  // Octopus Consulting has an org but no knowledge yet.
  for (const [orgId, file] of [
    ["org-nw", "northwind-p1-v2.docx"],
    ["org-bf", "bluefin-p1.docx"],
  ]) {
    await handleIngest(deps, admin, { orgId, fileName: file, fileBase64: b64(file) });
  }
});

describe("staff, scope auto", () => {
  it("one client named: a single-client ask with sources, resolved and logged under that org", async () => {
    const r = await handleAsk(deps, admin, { scope: "auto", question: "What did Northwind agree on their ideal customer?" });
    expect(r.resolved).toEqual({ mode: "client", orgs: [{ id: "org-nw", name: "Northwind Analytics" }] });
    expect(r.answered).toBe(true);
    expect(r.sources?.length).toBeGreaterThan(0);
    expect(answerer.seen.at(-1)!.clientName).toBe("Northwind Analytics");
    expect(answerer.seen.at(-1)!.scope).toBeUndefined();
    expect(seenOrgs()).toEqual(new Set(["org-nw"]));
    expect(lastLog()).toMatchObject({ orgId: "org-nw", resolvedMode: "client", resolvedFrom: "question" });
    expect(lastLog()).not.toHaveProperty("orgIds");
  });

  it("several clients named: a cross-client ask over exactly those orgs, labelled, logged with the orgIds", async () => {
    const r = await handleAsk(deps, admin, {
      scope: "auto",
      question: "Compare Northwind Analytics and Bluefin Legal on their ideal customer",
    });
    expect(r.resolved).toEqual({
      mode: "clients",
      orgs: [
        { id: "org-bf", name: "Bluefin Legal" },
        { id: "org-nw", name: "Northwind Analytics" },
      ],
    });
    expect(answerer.seen.at(-1)!.scope).toBe("all");
    expect(seenOrgs()).toEqual(new Set(["org-nw", "org-bf"]));
    expect(new Set(answerer.seen.at(-1)!.hits.map((h) => h.clientName))).toEqual(
      new Set(["Northwind Analytics", "Bluefin Legal"]),
    );
    expect(lastLog()).toMatchObject({
      orgId: "*all-clients*",
      orgIds: ["org-bf", "org-nw"],
      resolvedMode: "clients",
    });
  });

  it("a multi-org ask never searches an org that was not named", async () => {
    // A third client with knowledge that the question does not name.
    fake.col("orgs").set("org-x", { name: "Xylo Systems" });
    await handleIngest(deps, admin, { orgId: "org-x", fileName: "notes.txt", fileBase64: Buffer.from("Xylo agreed CFOs are the ideal customer.").toString("base64"), kind: "document" });
    await handleAsk(deps, admin, { scope: "auto", question: "Compare Northwind and Bluefin on ideal customer" });
    expect(seenOrgs().has("org-x")).toBe(false);
    expect(seenOrgs()).toEqual(new Set(["org-nw", "org-bf"]));
  });

  it("named orgs without knowledge give the not-yet answer, still resolved", async () => {
    const r = await handleAsk(deps, admin, { scope: "auto", question: "What did Octopus agree?" });
    expect(r).toMatchObject({ answered: false, resolved: { mode: "client", orgs: [{ id: "org-oc" }] } });
  });

  it("nothing named and no context: all clients, internal excluded", async () => {
    const r = await handleAsk(deps, admin, { scope: "auto", question: "Which clients target CFOs?" });
    expect(r.resolved).toEqual({ mode: "all", orgs: [] });
    expect(lastLog()).toMatchObject({ orgId: "*all-clients*", resolvedMode: "all", resolvedFrom: "default" });
    expect(lastLog()).not.toHaveProperty("orgIds");
    expect(seenOrgs().has(INTERNAL_ORG_ID)).toBe(false);
  });

  it("a follow-up stays on the client named in the latest earlier question", async () => {
    const history = [{ question: "What did Bluefin agree?", answer: "Bluefin agreed ..." }];
    const r = await handleAsk(deps, admin, { scope: "auto", question: "And on pricing?", history });
    expect(r.resolved).toMatchObject({ mode: "client", orgs: [{ id: "org-bf" }] });
    expect(lastLog()).toMatchObject({ orgId: "org-bf", resolvedFrom: "history" });
  });

  it("uses contextOrgIds when nothing is named, and ignores invalid or deleted ones", async () => {
    const r = await handleAsk(deps, admin, { scope: "auto", question: "And then?", contextOrgIds: ["org-nw"] });
    expect(r.resolved).toMatchObject({ mode: "client", orgs: [{ id: "org-nw" }] });
    expect(lastLog()).toMatchObject({ orgId: "org-nw", resolvedFrom: "context" });

    const bad = await handleAsk(deps, admin, { scope: "auto", question: "And then?", contextOrgIds: ["org-gone", "nope"] });
    expect(bad.resolved).toEqual({ mode: "all", orgs: [] });
  });

  it("a deleted org is never matched by name", async () => {
    const r = await handleAsk(deps, admin, { scope: "auto", question: "What did Gone agree?" });
    expect(r.resolved?.mode).toBe("all");
  });

  it("rejects more than 5 contextOrgIds", async () => {
    await expect(
      handleAsk(deps, admin, { scope: "auto", question: "q", contextOrgIds: ["a", "b", "c", "d", "e", "f"] }),
    ).rejects.toMatchObject({ code: "invalid-argument" });
  });

  it("internal keywords ask the internal workspace with the internal prompt", async () => {
    await handleIngest(deps, admin, {
      orgId: INTERNAL_ORG_ID,
      fileName: "playbook.txt",
      fileBase64: Buffer.from("Our discovery call runs for 45 minutes with two consultants.").toString("base64"),
      kind: "document",
    });
    const r = await handleAsk(deps, admin, { scope: "auto", question: "How long is a discovery call in our playbook?" });
    expect(r.resolved).toEqual({ mode: "internal", orgs: [{ id: INTERNAL_ORG_ID, name: INTERNAL_ORG_NAME }] });
    expect(answerer.seen.at(-1)!.scope).toBe("internal");
    expect(lastLog()).toMatchObject({ orgId: INTERNAL_ORG_ID, resolvedMode: "internal" });
  });

  it("format is accepted and ignored", async () => {
    await handleAsk(deps, admin, { scope: "auto", question: "What did Northwind agree?", format: "short" });
    expect(answerer.seen.at(-1)!.format).toBeUndefined();
  });

  it("legacy staff calls still work and now say what they looked at", async () => {
    const one = await handleAsk(deps, admin, { orgId: "org-bf", question: "What did they agree?" });
    expect(one.resolved).toEqual({ mode: "client", orgs: [{ id: "org-bf", name: "Bluefin Legal" }] });
    const all = await handleAsk(deps, admin, { scope: "all", question: "Which clients target CFOs?" });
    expect(all.resolved).toEqual({ mode: "all", orgs: [] });
  });
});

describe("clients ignore scope, contextOrgIds and names in the question", () => {
  it("a client naming another org in the question still gets only their own org", async () => {
    deps.clientAccess = true;
    const r = await handleAsk(deps, nwClient, {
      scope: "auto",
      question: "What did Bluefin Legal agree about their ideal customer?",
      contextOrgIds: ["org-bf"],
    });
    expect(r).not.toHaveProperty("resolved");
    expect(r.sources).toBeUndefined();
    expect(answerer.seen.at(-1)!.clientName).toBe("Northwind Analytics");
    expect(seenOrgs()).toEqual(new Set(["org-nw"]));
    expect(lastLog()).toMatchObject({ orgId: "org-nw", role: "client" });
    expect(lastLog()).not.toHaveProperty("resolvedMode");
  });

  it("a client naming several orgs, or the internal workspace, still gets only their own org", async () => {
    deps.clientAccess = true;
    await handleAsk(deps, nwClient, { question: "Compare Bluefin Legal and Octopus Consulting" });
    expect(seenOrgs()).toEqual(new Set(["org-nw"]));
    expect(answerer.seen.at(-1)!.scope).toBeUndefined();
    await handleAsk(deps, nwClient, { question: "What does BeDeveloped (internal) say in our playbook?" });
    expect(seenOrgs()).toEqual(new Set(["org-nw"]));
    expect(answerer.seen.at(-1)!.scope).toBeUndefined();
  });

  it("history naming another org does not move a client either", async () => {
    deps.clientAccess = true;
    const history = [{ question: "What did Bluefin Legal agree?", answer: "" }];
    await handleAsk(deps, nwClient, { scope: "auto", question: "And on pricing?", history, contextOrgIds: ["org-bf"] });
    expect(seenOrgs()).toEqual(new Set(["org-nw"]));
  });

  it("is still refused with clientAccess off, whatever it names or sends", async () => {
    await expect(
      handleAsk(deps, nwClient, { scope: "auto", question: "What did Bluefin Legal agree?", contextOrgIds: ["org-bf"] }),
    ).rejects.toMatchObject({ code: "failed-precondition" });
    expect(answerer.seen).toHaveLength(0);
  });

  it("asking for another orgId or every client is still refused", async () => {
    deps.clientAccess = true;
    await expect(handleAsk(deps, nwClient, { orgId: "org-bf", question: "q" })).rejects.toMatchObject({
      code: "permission-denied",
    });
    await expect(handleAsk(deps, nwClient, { scope: "all", question: "q" })).rejects.toMatchObject({
      code: "permission-denied",
    });
  });

  it("a client whose token names the internal workspace is refused", async () => {
    deps.clientAccess = true;
    const odd: Caller = { uid: "u-odd", role: "client", orgId: INTERNAL_ORG_ID };
    await expect(handleAsk(deps, odd, { question: "q" })).rejects.toMatchObject({ code: "permission-denied" });
  });
});
