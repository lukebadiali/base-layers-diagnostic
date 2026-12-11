// The demo clients' forms (demo/content -> demo/build.py -> .docx) read back
// through the same parser an upload uses, field for field. No model, no network.
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { readDocx } from "../../../src/knowledge/docx";
import { parseSessionForm } from "../../../src/knowledge/form";

const HERE = __dirname;
const CONTENT = join(HERE, "content");
const OUT = join(HERE, "out");

interface Content {
  client: string;
  clientField: string;
  pillar: string;
  date: string;
  sessionName: string;
  attendees: string[];
  discussion: Array<{ topic: string }>;
  recommendations: Array<{ area: string; recommendation: string; agreed: string }>;
  nextFocus: string;
}

const files = readdirSync(CONTENT).filter((f) => f.endsWith(".content.json")).sort();

describe("demo client forms parse exactly as uploads", () => {
  beforeAll(() => {
    execFileSync("python3", ["-I", join(HERE, "build.py")]);
  });

  it("has 22 forms for two clients", () => {
    expect(files).toHaveLength(22);
  });

  it.each(files)("%s", (f) => {
    const c = JSON.parse(readFileSync(join(CONTENT, f), "utf8")) as Content;
    const form = parseSessionForm(readDocx(readFileSync(join(OUT, f.replace(".content.json", ".docx")))));
    const [d, m, y] = c.date.split("/");
    expect(form.pillar).toBe(c.pillar);
    expect(form.client).toBe(c.clientField);
    expect(form.sessionDate).toBe(`${y}-${m}-${d}`);
    expect(form.sessionName).toBe(c.sessionName);
    expect(form.attendees).toEqual(c.attendees);
    expect(form.discussion.map((x) => x.topic)).toEqual(c.discussion.map((x) => x.topic));
    expect(form.recommendations.map((r) => r.area)).toEqual(c.recommendations.map((r) => r.area));
    expect(form.recommendations.map((r) => r.recommendation)).toEqual(c.recommendations.map((r) => r.recommendation));
    expect(form.nextSession.focus).toBe(c.nextFocus);
  });
});
