// tests/views/knowledge-tags.test.js
// @ts-check
// Agent tag library (27 Oct call): built-in tags read-only, custom tags added,
// edited, retired and reactivated by admins; staff see the list read-only.
import { describe, it, expect, vi } from "vitest";
import { createTagLibrary, sortTags, tagProblem } from "../../src/views/knowledge-tags.js";

const flush = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};

/** @returns {import("../../src/cloud/knowledge.js").KnowledgeTag[]} */
const TAGS = () => [
  {
    id: "pillar",
    name: "Pillar",
    description: "The pillar field.",
    builtIn: true,
    status: "active",
  },
  {
    id: "c1",
    name: "Funding stage",
    description: "Investor stage.",
    builtIn: false,
    status: "active",
  },
  { id: "c2", name: "Old tag", description: "No longer used.", builtIn: false, status: "retired" },
];

/** @param {Record<string, any>} [over] */
function setup(over = {}) {
  let tags = TAGS();
  const deps = {
    listTags: vi.fn(async () => tags),
    upsertTag: vi.fn(async (/** @type {*} */ i) => {
      const tag = { builtIn: false, status: "active", id: i.id ?? "c3", ...i };
      tags = [...tags.filter((t) => t.id !== tag.id), tag];
      return tag;
    }),
    setTagStatus: vi.fn(async (/** @type {*} */ i) => {
      tags = tags.map((t) => (t.id === i.id ? { ...t, status: i.status } : t));
      return tags.find((t) => t.id === i.id);
    }),
    isAdmin: true,
    ...over,
  };
  const el = createTagLibrary(/** @type {*} */ (deps));
  document.body.replaceChildren(el);
  return { el, deps };
}

const button = (/** @type {ParentNode} */ el, /** @type {string} */ label) =>
  /** @type {HTMLButtonElement | undefined} */ (
    [...el.querySelectorAll("button")].find((b) => b.textContent === label)
  );
const row = (/** @type {HTMLElement} */ el, /** @type {string} */ id) =>
  /** @type {HTMLElement} */ (el.querySelector(`tr[data-tag="${id}"]`));

describe("tagProblem / sortTags", () => {
  it("checks name and description lengths and duplicate names", () => {
    expect(tagProblem("", "d")).toMatch(/name/);
    expect(tagProblem("a".repeat(61), "d")).toMatch(/60/);
    expect(tagProblem("A", "")).toMatch(/Describe/);
    expect(tagProblem("A", "d".repeat(401))).toMatch(/400/);
    expect(tagProblem("funding STAGE", "d", TAGS())).toMatch(/already a tag/);
    expect(tagProblem("Funding stage", "d", TAGS(), "c1")).toBeNull();
    expect(tagProblem("New", "Something")).toBeNull();
  });

  it("lists active custom, then retired custom, then built-in", () => {
    expect(sortTags(TAGS()).map((t) => t.id)).toEqual(["c1", "c2", "pillar"]);
  });
});

describe("createTagLibrary", () => {
  it("lists built-in and custom tags with their type and status", async () => {
    const { el } = setup();
    await flush();
    expect(row(el, "pillar").textContent).toMatch(/Pillar.*Built-in.*Active/);
    expect(row(el, "c2").textContent).toMatch(/Old tag.*Custom.*Retired/);
    expect(row(el, "c2").className).toBe("is-replaced");
    // Built-in tags can't be changed.
    expect(row(el, "pillar").querySelector("button")).toBeNull();
    expect(button(row(el, "c1"), "Retire")).toBeTruthy();
    expect(button(row(el, "c2"), "Reactivate")).toBeTruthy();
  });

  it("staff see the list read-only", async () => {
    const { el } = setup({ isAdmin: false });
    await flush();
    expect(el.querySelectorAll("tbody button")).toHaveLength(0);
    expect(button(el, "Add a tag")).toBeUndefined();
    expect(el.textContent).toMatch(/Only an admin can add, edit or retire tags/);
  });

  it("admins add a tag, with checks first", async () => {
    const { el, deps } = setup();
    await flush();
    button(el, "Add a tag")?.click();
    const name = /** @type {HTMLInputElement} */ (el.querySelector(".knowledge-tag-name"));
    const desc = /** @type {HTMLTextAreaElement} */ (
      el.querySelector(".knowledge-tag-description")
    );
    button(el, "Add tag")?.click();
    expect(el.querySelector(".knowledge-tag-form .auth-error")?.textContent).toMatch(/name/);
    expect(deps.upsertTag).not.toHaveBeenCalled();
    name.value = "  Region ";
    desc.value = " Where the client sells. ";
    button(el, "Add tag")?.click();
    await flush();
    expect(deps.upsertTag).toHaveBeenCalledWith({
      name: "Region",
      description: "Where the client sells.",
    });
    expect(el.querySelector(".knowledge-ok")?.textContent).toMatch(/Added "Region"/);
    expect(row(el, "c3").textContent).toMatch(/Region/);
  });

  it("admins edit a custom tag in place", async () => {
    const { el, deps } = setup();
    await flush();
    button(row(el, "c1"), "Edit")?.click();
    const name = /** @type {HTMLInputElement} */ (el.querySelector(".knowledge-tag-name"));
    expect(name.value).toBe("Funding stage");
    name.value = "Funding round";
    button(el, "Save tag")?.click();
    await flush();
    expect(deps.upsertTag).toHaveBeenCalledWith({
      id: "c1",
      name: "Funding round",
      description: "Investor stage.",
    });
    expect(row(el, "c1").textContent).toMatch(/Funding round/);
  });

  it("admins retire and reactivate a custom tag", async () => {
    const { el, deps } = setup();
    await flush();
    button(row(el, "c1"), "Retire")?.click();
    await flush();
    expect(deps.setTagStatus).toHaveBeenCalledWith({ id: "c1", status: "retired" });
    expect(row(el, "c1").textContent).toMatch(/Retired/);
    button(row(el, "c1"), "Reactivate")?.click();
    await flush();
    expect(deps.setTagStatus).toHaveBeenLastCalledWith({ id: "c1", status: "active" });
    expect(row(el, "c1").textContent).toMatch(/Active/);
  });

  it("shows the server's reason when a change is refused", async () => {
    const { el } = setup({
      setTagStatus: vi.fn(async () => {
        throw new Error("Only an admin can do that.");
      }),
    });
    await flush();
    button(row(el, "c1"), "Retire")?.click();
    await flush();
    expect(el.querySelector(".auth-error")?.textContent).toBe("Only an admin can do that.");
  });

  it("says so when the list can't load", async () => {
    const { el } = setup({
      listTags: vi.fn(async () => {
        throw new Error("");
      }),
    });
    await flush();
    expect(el.textContent).toMatch(/Couldn't load the tag library/);
  });
});
