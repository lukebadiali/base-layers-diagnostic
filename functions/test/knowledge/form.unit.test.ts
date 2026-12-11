import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { readDocx, readZipEntry } from "../../src/knowledge/docx";
import {
  agreedNoteFor,
  bedevelopedLeads,
  FormError,
  parseAgreed,
  parseSessionForm,
  parseUkDate,
  sameClient,
  splitDateCell,
} from "../../src/knowledge/form";
import type { DocxBlock } from "../../src/knowledge/docx";
import { BEDEVELOPED_STAFF } from "../../src/knowledge/types";

const fixture = (n: string) => readFileSync(join(__dirname, "fixtures", n));

describe("readDocx", () => {
  it("reads Luke's blank template as paragraphs and tables in order", () => {
    const blocks = readDocx(fixture("pillar-1-template.docx"));
    const headings = blocks.filter((b) => b.kind === "p").map((b) => (b.kind === "p" ? b.text : ""));
    expect(headings).toEqual(
      expect.arrayContaining(["Session Details", "1. Summary", "2. What We Discussed", "4. Actions", "5. Next Session"]),
    );
    expect(blocks.filter((b) => b.kind === "table")).toHaveLength(6);
  });

  it("rejects a file that is not a zip", () => {
    expect(() => readZipEntry(Buffer.from("not a docx at all, just some text padding it out"), "word/document.xml")).toThrow(
      /Not a \.docx/,
    );
  });
});

describe("parseSessionForm", () => {
  it("stops on the blank template: the Client field is required", () => {
    expect(() => parseSessionForm(readDocx(fixture("pillar-1-template.docx")))).toThrow(FormError);
  });

  it("reads every form field from a completed Pillar 1 form", () => {
    const f = parseSessionForm(readDocx(fixture("northwind-p1-v1.docx")));
    expect(f.pillar).toBe("1");
    expect(f.pillarName).toBe("Strategy, ICP & Market Positioning");
    expect(f.client).toBe("Northwind Analytics");
    expect(f.sessionDate).toBe("2026-10-14");
    expect(f.sessionName).toBe("Week 2 - Ideal Customer Profile");
    expect(f.attendees).toHaveLength(3);
    expect(f.capturedBy).toBe("Luke Badiali");
    expect(f.summary).toMatch(/mid-sized logistics firms/);
    expect(f.discussion.map((d) => d.topic)).toEqual(["Current customer base", "Buyer roles"]);
    expect(f.nextSession).toEqual({
      date: "2026-10-28",
      focus: "Positioning and differentiation against in-house tools",
      preparation: "Northwind to bring win/loss notes from the last ten deals",
    });
  });

  it("keeps only recommendation rows that were filled in, with their Agreed status", () => {
    const f = parseSessionForm(readDocx(fixture("northwind-p1-v1.docx")));
    expect(f.recommendations.map((r) => [r.area, r.agreed])).toEqual([
      ["Ideal Customer Profile", "yes"],
      ["Market segmentation", "pending"],
      ["Competitive landscape", "yes"],
    ]);
  });

  it("does not read the Actions section (action tags were removed at sign-off)", () => {
    const f = parseSessionForm(readDocx(fixture("northwind-p1-v1.docx")));
    expect(JSON.stringify(f)).not.toMatch(/Draft logistics persona/);
  });
});

describe("field helpers", () => {
  it("parses UK dates and rejects impossible ones", () => {
    expect(parseUkDate("1/2/2026", "Date")).toBe("2026-02-01");
    expect(parseUkDate("[DD/MM/YYYY]", "Date")).toBe("");
    expect(() => parseUkDate("31/02/2026", "Date")).toThrow(FormError);
    expect(() => parseUkDate("2026-02-01", "Date")).toThrow(FormError);
  });

  it("normalises Agreed? answers", () => {
    expect(parseAgreed("Yes")).toBe("yes");
    expect(parseAgreed("Y")).toBe("yes");
    expect(parseAgreed("No")).toBe("no");
    expect(parseAgreed("Not agreed yet")).toBe("no");
    expect(parseAgreed("Yet to decide")).toBe("pending");
    expect(parseAgreed("")).toBe("unspecified");
  });

  it("matches client names loosely but not across clients", () => {
    expect(sameClient("Northwind Analytics", "northwind  analytics")).toBe(true);
    expect(sameClient("Smith & Co", "Smith and Co")).toBe(true);
    expect(sameClient("Northwind Analytics", "Northwind Logistics")).toBe(false);
    // Legal suffixes are ignored, nothing else is.
    expect(sameClient("Northwind Analytics", "Northwind Analytics Ltd")).toBe(true);
    expect(sameClient("Bluefin Legal LLP", "Bluefin Legal Limited")).toBe(true);
    expect(sameClient("Acme PLC", "acme")).toBe(true);
    expect(sameClient("Northwind Analytics UK", "Northwind Analytics")).toBe(false);
    expect(sameClient("Ltd", "")).toBe(false);
    expect(sameClient("", "")).toBe(false);
  });

  it("tags BeDeveloped leads without mistaking a client's namesake", () => {
    expect(bedevelopedLeads(["Luke Badiali (Founder, BeDeveloped)", "Priya Shah (CEO)"], BEDEVELOPED_STAFF)).toEqual([
      "Luke Badiali",
    ]);
    expect(bedevelopedLeads(["George (BeDeveloped)"], BEDEVELOPED_STAFF)).toEqual(["George Berrington"]);
    expect(bedevelopedLeads(["Luke Jones (CFO, Acme)"], BEDEVELOPED_STAFF)).toEqual([]);
  });
});

// The shape of Luke's first real form (24 Nov 2026), with made-up content.
// The real file is client data and is not committed.
function realShapedForm(opts: { date?: string; nextDate?: string } = {}): DocxBlock[] {
  return [
    { kind: "p", text: "Session Details" },
    {
      kind: "table",
      rows: [
        ["Pillar", "Pillar 1: Strategy, ICP & Market Positioning"],
        ["Client", "Example Partners"],
        ["Date", opts.date ?? "24/11/2026"],
        ["Session", "Consolidated Pillar 1 record built from several calls"],
        ["Attendees", "Pat Example, Example Partners\nLuke Badiali, BeDeveloped"],
        ["Captured by", "Luke Badiali"],
      ],
    },
    { kind: "p", text: "3. Solutions & Recommendations" },
    {
      kind: "table",
      rows: [
        ["Area", "Solution or recommendation given", "Agreed?"],
        ["Ideal Customer Profile", "Mid-sized firms", "Yes. Working definition, reviewed quarterly"],
        ["Market segmentation", "Three segments", "Yes"],
        ["Category framing", "Senior partner framing", "Partly. Trading name still open"],
        ["Other", "Public sector excluded", "Open"],
      ],
    },
    { kind: "p", text: "5. Next Session" },
    { kind: "table", rows: [["Date", opts.nextDate ?? "02/12/2026 (monthly call)"], ["Focus", "Review results"]] },
  ];
}

describe("real-form wording (Luke's first real form, 24 Nov 2026)", () => {
  it("keeps a note written after the next session date instead of rejecting the form", () => {
    const f = parseSessionForm(realShapedForm());
    expect(f.nextSession).toEqual({ date: "2026-12-02", focus: "Review results", preparation: "", dateNote: "(monthly call)" });
  });

  it("accepts a next session date of TBC, keeping the text", () => {
    const f = parseSessionForm(realShapedForm({ nextDate: "TBC" }));
    expect(f.nextSession.date).toBe("");
    expect(f.nextSession.dateNote).toBe("TBC");
  });

  it("accepts a session date with a note after it, but still needs a date", () => {
    expect(parseSessionForm(realShapedForm({ date: "24/11/2026 (consolidated)" })).sessionDate).toBe("2026-11-24");
    expect(() => parseSessionForm(realShapedForm({ date: "late November" }))).toThrow(/must start with DD\/MM\/YYYY/);
  });

  it("keeps the Agreed? wording when it says more than the status", () => {
    const f = parseSessionForm(realShapedForm());
    expect(f.recommendations.map((r) => [r.agreed, r.agreedNote])).toEqual([
      ["yes", "Yes. Working definition, reviewed quarterly"],
      ["yes", undefined],
      ["pending", "Partly. Trading name still open"],
      ["pending", undefined],
    ]);
  });

  it("splitDateCell and agreedNoteFor edge cases", () => {
    expect(splitDateCell("02/12/2026", "d")).toEqual({ date: "2026-12-02", note: "" });
    expect(splitDateCell("02/12/2026 - monthly call", "d")).toEqual({ date: "2026-12-02", note: "monthly call" });
    expect(splitDateCell("", "d")).toEqual({ date: "", note: "" });
    expect(() => splitDateCell("31/02/2026 call", "d")).toThrow(FormError);
    expect(agreedNoteFor("Yes.")).toBe("");
    expect(agreedNoteFor("[Yes/No]")).toBe("");
    expect(agreedNoteFor("No, too expensive")).toBe("No, too expensive");
  });
});
