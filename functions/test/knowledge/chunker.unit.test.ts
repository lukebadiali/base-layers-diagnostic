import { describe, expect, it } from "vitest";

import { buildChunks } from "../../src/knowledge/chunker";
import { TOPIC_AREAS, type Description, type ParsedForm, type PillarKey } from "../../src/knowledge/types";

const form: ParsedForm = {
  pillar: "1",
  pillarName: "Proposition",
  client: "Acme Ltd",
  sessionDate: "2026-11-11",
  sessionName: "Kick-off",
  attendees: ["Jo Bloggs (CEO)"],
  capturedBy: "",
  summary: "Agreed the core proposition.",
  discussion: [],
  recommendations: [
    { area: "Market segmentation", recommendation: "Lead with outcomes.", agreed: "yes" },
    { area: "Channels", recommendation: "Do not run paid LinkedIn ads.", agreed: "no" },
    { area: "Pricing", recommendation: "Move to fixed fees.", agreed: "pending" },
    { area: "Proof", recommendation: "Publish two case studies.", agreed: "unspecified" },
  ],
  nextSession: { date: "", focus: "", preparation: "" },
};

const desc: Description = {
  jobTitles: [], targetOrganisations: [], competitors: [], positionChanges: [], proofPoints: [],
  mainPoints: ["Outcome-led messaging"], keyTakeaways: [], commonThemes: [], keyDecisions: [],
  pillarKeyPoints: [], topicAreaKeyPoints: [],
  openQuestions: ["Whether the 40% target is realistic in year one"],
  clientContext: "", discussion: [], recommendationAreas: [],
};

const chunks = buildChunks(form, desc, ["Luke"]);
const recs = chunks.filter((c) => c.kind === "recommendation").map((c) => c.text);
const overview = chunks.find((c) => c.kind === "overview")!.text;

describe("buildChunks", () => {
  it("never embeds the describer's openQuestions", () => {
    expect(chunks.some((c) => c.text.includes("40% target"))).toBe(false);
    expect(overview).not.toContain("Open questions");
  });

  it("lists pending items from the form's own Pending rows", () => {
    expect(overview).toContain("Still pending:\n- Pricing: Move to fixed fees.");
    expect(overview).not.toContain("Lead with outcomes");
  });

  it("states each recommendation's agreed status unambiguously", () => {
    expect(recs[0]).toContain("Recommendation on Market segmentation. Status: AGREED (the client accepted this).\nLead with outcomes.");
    expect(recs[1]).toContain("Status: NOT AGREED (the client rejected this; it is not in force).\nDo not run paid LinkedIn ads.");
    expect(recs[2]).toContain("Status: PENDING (not yet decided).");
    expect(recs[3]).toContain("Status: status not recorded.");
  });
});

describe("buildChunks with the form's own Agreed? wording and a date note", () => {
  const noted = buildChunks(
    {
      ...form,
      recommendations: [
        { area: "Pricing", recommendation: "Move to fixed fees.", agreed: "pending", agreedNote: "Partly. Floor not yet proven" },
      ],
      nextSession: { date: "2026-12-02", focus: "Review results", preparation: "", dateNote: "(monthly call)" },
    },
    desc,
    ["Luke"],
  );

  it("puts the wording beside the status label, and in the pending list", () => {
    const rec = noted.find((c) => c.kind === "recommendation")!.text;
    expect(rec).toContain(
      'Status: PENDING (not yet decided). The form\'s Agreed? column says: "Partly. Floor not yet proven".\nMove to fixed fees.',
    );
    expect(noted.find((c) => c.kind === "overview")!.text).toContain(
      '- Pricing: Move to fixed fees. (form says: "Partly. Floor not yet proven")',
    );
  });

  it("keeps the date note in the next-session chunk", () => {
    expect(noted.find((c) => c.kind === "next_session")!.text).toContain("Next session date: 2026-12-02 (monthly call)");
  });
});

describe("every pillar's form areas tag their own rows", () => {
  const noAreas: Description = { ...desc, recommendationAreas: [] };
  const pillars = Object.keys(TOPIC_AREAS) as PillarKey[];

  it.each(pillars)("pillar %s: each Area row keeps its own label, with no help from the describer", (p) => {
    const areas = TOPIC_AREAS[p];
    const chunks = buildChunks(
      {
        ...form,
        pillar: p,
        recommendations: areas.map((area, i) => ({ area, recommendation: `Row ${i}.`, agreed: "yes" as const })),
      },
      noAreas,
      [],
    );
    expect(chunks.filter((c) => c.kind === "recommendation").map((c) => c.tags.topicArea)).toEqual(areas);
  });

  it("matches a typed '&' to the template's 'and', and leaves Other to the describer", () => {
    const chunks = buildChunks(
      {
        ...form,
        pillar: "3",
        recommendations: [
          { area: "ABM & ABS", recommendation: "Pick 20 accounts.", agreed: "yes" },
          { area: "Other", recommendation: "Run a webinar.", agreed: "pending" },
        ],
      },
      { ...desc, recommendationAreas: [{ index: 1, topicArea: "Event and community demand" }] },
      [],
    );
    expect(chunks.filter((c) => c.kind === "recommendation").map((c) => c.tags.topicArea)).toEqual([
      "ABM and ABS",
      "Event and community demand",
    ]);
  });

  it("labels a Review form's rows as findings, tagged with the Base Layer they cover", () => {
    const chunks = buildChunks(
      {
        ...form,
        pillar: "review",
        pillarName: "30-Day Commercial Audit",
        recommendations: [
          { area: "4. Sales Execution & Enablement", recommendation: "No shared qualification.", agreed: "yes" },
        ],
      },
      noAreas,
      [],
    );
    const rec = chunks.find((c) => c.kind === "recommendation")!;
    expect(rec.tags.topicArea).toBe("4. Sales Execution & Enablement");
    expect(rec.text).toContain("Review: 30-Day Commercial Audit");
    expect(rec.text).toContain("Review finding or recommendation on 4. Sales Execution & Enablement.");
  });
});
