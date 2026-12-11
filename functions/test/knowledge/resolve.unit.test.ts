// Deterministic org resolution for staff questions (conversational contract,
// 11 Dec 2026): which client(s) a question is about, worked out in code.

import { describe, expect, it } from "vitest";
import {
  coreTokens,
  listNamedOrgs,
  mentionsInternal,
  orgsNamedIn,
  resolveScope,
  validContext,
  type OrgEntry,
} from "../../src/knowledge/resolve";
import { INTERNAL_ORG_ID, INTERNAL_ORG_NAME } from "../../src/knowledge/types";
import { FakeFirestore } from "./fakes";

const orgs: OrgEntry[] = [
  { id: "o-oct", name: "Octopus Consulting" },
  { id: "o-fos", name: "Fosway Group Ltd" },
  { id: "o-ins", name: "Inspiros" },
  { id: "o-bd", name: "BeDeveloped" },
  { id: "o-nw", name: "Northwind Analytics" },
  { id: "o-blue1", name: "Blue Harbour Partners" },
  { id: "o-blue2", name: "Blue Sky Legal" },
  { id: "o-grow", name: "The Growth Company" },
  { id: "o-amp", name: "Smith & Jones LLP" },
];

const named = (q: string, list = orgs) => orgsNamedIn(q, list).map((o) => o.id);
const resolve = (question: string, extra: Partial<Parameters<typeof resolveScope>[0]> = {}) =>
  resolveScope({ question, orgs, ...extra });

describe("names", () => {
  it("matches a full name, case and punctuation ignored, whole words only", () => {
    expect(named("What did INSPIROS agree on pricing?")).toEqual(["o-ins"]);
    expect(named("what did inspiros's board say")).toEqual(["o-ins"]);
    expect(named("Any notes on Inspirosity?")).toEqual([]);
    expect(named("Smith and Jones pricing")).toEqual(["o-amp"]);
    expect(named("Smith & Jones LLP pricing")).toEqual(["o-amp"]);
  });

  it("ignores suffix noise (Ltd, Group, Consulting, ...)", () => {
    expect(coreTokens("Fosway Group Ltd")).toEqual(["fosway"]);
    expect(coreTokens("Octopus Consulting")).toEqual(["octopus"]);
    expect(coreTokens("Consulting Group")).toEqual(["consulting"]);
    expect(named("What about Fosway?")).toEqual(["o-fos"]);
    expect(named("What about Fosway Group?")).toEqual(["o-fos"]);
    expect(named("What did Octopus agree on their ideal customer?")).toEqual(["o-oct"]);
  });

  it("takes a unique first word as the org ('Northwind' -> Northwind Analytics)", () => {
    expect(named("What did Northwind decide?")).toEqual(["o-nw"]);
  });

  it("does not guess an ambiguous first word or a generic one", () => {
    // Blue Harbour Partners and Blue Sky Legal both start with "Blue".
    expect(named("What did Blue agree?")).toEqual([]);
    expect(named("What did Blue Sky Legal agree?")).toEqual(["o-blue2"]);
    // "The Growth Company": "the" never stands for an org.
    expect(named("What is the plan?")).toEqual([]);
    expect(named("What did The Growth Company agree?")).toEqual(["o-grow"]);
  });

  it("does not guess when two orgs share a core name, but a full name still wins", () => {
    const list = [
      { id: "a", name: "Acme Ltd" },
      { id: "b", name: "Acme Group" },
    ];
    expect(named("What did Acme agree?", list)).toEqual([]);
    expect(named("What did Acme Ltd agree?", list)).toEqual(["a"]);
    const exact = [
      { id: "a", name: "Acme" },
      { id: "b", name: "Acme Group" },
    ];
    expect(named("What did Acme agree?", exact)).toEqual(["a"]);
    expect(named("What did Acme Group agree?", exact)).toEqual(["b"]);
  });

  it("a shorter name inside a longer matched one is not a second mention", () => {
    const list = [
      { id: "oct", name: "Octopus" },
      { id: "lab", name: "Octopus Labs" },
    ];
    expect(named("What did Octopus Labs agree?", list)).toEqual(["lab"]);
    expect(named("Compare Octopus and Octopus Labs", list)).toEqual(["oct", "lab"]);
  });

  it("finds several orgs in one question", () => {
    expect(named("Compare Fosway and Inspiros on pricing")).toEqual(["o-fos", "o-ins"]);
  });
});

describe("internal workspace vs the BeDeveloped org", () => {
  it("plain 'BeDeveloped' is the org named BeDeveloped, not the internal workspace", () => {
    expect(resolve("What did BeDeveloped agree on pricing?")).toEqual({
      mode: "client",
      orgs: [{ id: "o-bd", name: "BeDeveloped" }],
      from: "question",
    });
  });

  it("'BeDeveloped (internal)' and the internal keywords pick the internal workspace", () => {
    const internal = { mode: "internal", orgs: [{ id: INTERNAL_ORG_ID, name: INTERNAL_ORG_NAME }], from: "question" };
    expect(resolve("What does BeDeveloped (internal) say about onboarding?")).toEqual(internal);
    expect(resolve("What does our playbook say about discovery calls?")).toEqual(internal);
    expect(resolve("Summarise our delivery framework")).toEqual(internal);
    expect(resolve("What is our process for kick-off?")).toEqual(internal);
    expect(resolve("Anything internal on pricing workshops?")).toEqual(internal);
  });

  it("a client's 'internal comms' is not the internal workspace", () => {
    expect(mentionsInternal("Which clients have problems with internal comms?")).toBe(false);
    expect(resolve("Which clients have problems with internal comms?").mode).toBe("all");
  });

  it("a named client beats the internal keywords", () => {
    expect(resolve("How does our playbook apply to Inspiros?")).toMatchObject({ mode: "client", orgs: [{ id: "o-ins" }] });
  });
});

describe("modes and fallbacks", () => {
  it("one org -> client, several -> clients, none -> all", () => {
    expect(resolve("What did Octopus agree?")).toMatchObject({ mode: "client", orgs: [{ id: "o-oct" }] });
    expect(resolve("Compare Fosway and Inspiros on pricing")).toMatchObject({
      mode: "clients",
      orgs: [{ id: "o-fos" }, { id: "o-ins" }],
    });
    expect(resolve("Which clients still have decisions pending?")).toEqual({ mode: "all", orgs: [], from: "default" });
  });

  it("falls back to the latest history question, not older ones", () => {
    const r = resolve("And on pricing?", { historyQuestions: ["What did Fosway agree?", "What did Inspiros agree?"] });
    expect(r).toMatchObject({ mode: "client", orgs: [{ id: "o-ins" }], from: "history" });
    const none = resolve("And on pricing?", { historyQuestions: ["What did Fosway agree?", "Anything else?"] });
    expect(none).toEqual({ mode: "all", orgs: [], from: "default" });
  });

  it("the question wins over history and context", () => {
    const r = resolve("What did Octopus agree?", {
      historyQuestions: ["What did Fosway agree?"],
      contextOrgIds: ["o-ins"],
    });
    expect(r).toMatchObject({ orgs: [{ id: "o-oct" }], from: "question" });
  });

  it("history wins over context", () => {
    const r = resolve("And then?", { historyQuestions: ["What did Fosway agree?"], contextOrgIds: ["o-ins"] });
    expect(r).toMatchObject({ orgs: [{ id: "o-fos" }], from: "history" });
  });

  it("uses valid contextOrgIds when nothing is named", () => {
    expect(resolve("And then?", { contextOrgIds: ["o-ins"] })).toMatchObject({
      mode: "client",
      orgs: [{ id: "o-ins", name: "Inspiros" }],
      from: "context",
    });
    expect(resolve("And then?", { contextOrgIds: ["o-ins", "o-fos"] })).toMatchObject({
      mode: "clients",
      from: "context",
    });
    expect(resolve("And then?", { contextOrgIds: [INTERNAL_ORG_ID] })).toMatchObject({
      mode: "internal",
      orgs: [{ id: INTERNAL_ORG_ID }],
    });
  });
});

describe("contextOrgIds validation", () => {
  it("drops unknown ids and duplicates, and ignores context that is all invalid", () => {
    expect(validContext(["o-ins", "o-ins", "nope"], orgs)).toEqual([{ id: "o-ins", name: "Inspiros" }]);
    expect(resolve("And then?", { contextOrgIds: ["nope", "../orgs/x"] })).toEqual({
      mode: "all",
      orgs: [],
      from: "default",
    });
  });

  it("never mixes the internal workspace with clients", () => {
    expect(validContext([INTERNAL_ORG_ID, "o-ins"], orgs)).toEqual([{ id: "o-ins", name: "Inspiros" }]);
  });

  it("takes at most 5 ids", () => {
    const ids = orgs.map((o) => o.id);
    expect(validContext(ids, orgs)).toHaveLength(5);
  });

  it("an org passed in the list as the internal id is never a client", () => {
    const list = [...orgs, { id: INTERNAL_ORG_ID, name: "Sneaky" }];
    expect(resolveScope({ question: "What did Sneaky agree?", orgs: list }).mode).toBe("all");
  });
});

describe("listNamedOrgs", () => {
  it("skips deleted and unnamed orgs", async () => {
    const fake = new FakeFirestore();
    fake.col("orgs").set("a", { name: "Acme" });
    fake.col("orgs").set("b", { name: "Bravo", deletedAt: "2026-12-01T00:00:00Z" });
    fake.col("orgs").set("c", { name: "  " });
    fake.col("orgs").set("d", { name: "Delta", deletedAt: null });
    expect(await listNamedOrgs(fake.asFirestore())).toEqual([
      { id: "a", name: "Acme" },
      { id: "d", name: "Delta" },
    ]);
  });
});

describe("labelled org names (live check, 11 Dec 2026)", () => {
  const orgs = [
    { id: "o1", name: "DEMO - Ottermead Capital Partners" },
    { id: "o2", name: "DEMO - Wrenfold Pell Consulting" },
    { id: "o3", name: "Octopus Consulting" },
  ];
  it("ignores a leading DEMO label when matching", () => {
    expect(orgsNamedIn("Which segments is Ottermead targeting?", orgs).map((o) => o.id)).toEqual(["o1"]);
    expect(orgsNamedIn("What does Wrenfold Pell charge?", orgs).map((o) => o.id)).toEqual(["o2"]);
    expect(orgsNamedIn("Compare Ottermead and Wrenfold Pell", orgs).map((o) => o.id)).toEqual(["o1", "o2"]);
  });
  it("still matches the full labelled name, and the word demo alone names nobody", () => {
    expect(orgsNamedIn("DEMO - Ottermead Capital Partners", orgs).map((o) => o.id)).toEqual(["o1"]);
    expect(orgsNamedIn("show me a demo answer", orgs)).toEqual([]);
  });
});
