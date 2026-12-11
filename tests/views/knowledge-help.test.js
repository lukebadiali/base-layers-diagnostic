// tests/views/knowledge-help.test.js
// @ts-check
// The "?" help: opens the bundled guides in a dialog (tabs when there are
// several), rendered from text, and the guides themselves cover what the
// scope asks for (req 15, 27 Oct call).
import { describe, it, expect, vi } from "vitest";
import { helpButton, helpDialogContent } from "../../src/views/knowledge-help.js";
import { STAFF_HELP_DOCS } from "../../src/views/knowledge-admin.js";
import { CLIENT_HELP_DOCS } from "../../src/views/knowledge-widget.js";

/** A stand-in for ui/modal.js: renders into a box and records close. */
function fakeModal() {
  const box = document.createElement("div");
  box.className = "modal";
  document.body.replaceChildren(box);
  const close = vi.fn(() => box.remove());
  const open = vi.fn((/** @type {Array<HTMLElement | string | null | false>} */ content) => {
    for (const c of content) if (c) box.append(c);
    return { close };
  });
  return { box, open, close };
}

describe("helpButton", () => {
  it("is a labelled ? button that opens the guides in a wide dialog", () => {
    const m = fakeModal();
    const btn = helpButton({
      label: "Help: test",
      docs: [
        { title: "One", markdown: "# One\n\nFirst guide." },
        { title: "Two", markdown: "# Two\n\n- a\n- b" },
      ],
      modal: m.open,
    });
    expect(btn.textContent).toBe("?");
    expect(btn.getAttribute("aria-label")).toBe("Help: test");
    btn.click();
    expect(m.open).toHaveBeenCalledOnce();
    expect(m.box.querySelector("h3")?.textContent).toBe("Help: test");
    expect(m.box.classList.contains("modal-wide")).toBe(true);
    const tabs = [...m.box.querySelectorAll(".help-tab")];
    expect(tabs.map((t) => t.textContent)).toEqual(["One", "Two"]);
    expect(m.box.querySelector(".help-doc")?.textContent).toContain("First guide.");
    /** @type {HTMLButtonElement} */ (tabs[1]).click();
    expect([...m.box.querySelectorAll(".help-doc li")].map((l) => l.textContent)).toEqual([
      "a",
      "b",
    ]);
    expect(tabs[1].getAttribute("aria-selected")).toBe("true");
    const close = /** @type {HTMLButtonElement} */ (
      [...m.box.querySelectorAll("button")].find((b) => b.textContent === "Close")
    );
    close.click();
    expect(m.close).toHaveBeenCalled();
  });

  it("shows no tabs for a single guide", () => {
    const nodes = helpDialogContent([{ title: "Only", markdown: "Text" }], () => {});
    const box = document.createElement("div");
    box.append(...nodes);
    expect(box.querySelector(".help-tabs")).toBeNull();
    expect(box.querySelector(".help-doc")?.textContent).toBe("Text");
  });
});

describe("bundled guides", () => {
  it("staff help carries the admin guide and the uploader cheat sheet", () => {
    expect(STAFF_HELP_DOCS.map((d) => d.title)).toEqual(["Admin guide", "Uploader cheat sheet"]);
    const [admin, cheat] = STAFF_HELP_DOCS.map((d) => d.markdown);
    for (const topic of [
      /Session Capture Form/,
      /Other document/,
      /replace-by-name/i,
      /Tags/,
      /Edit a record/,
      /History/,
      /Archive and restore/,
      /BeDeveloped \(internal\)/,
      /Usage report/,
      /Weekly email/,
    ]) {
      expect(admin).toMatch(topic);
    }
    expect(cheat).toMatch(/Right client/);
    expect(cheat).toMatch(/Right pillar/);
    expect(cheat).toMatch(/within one week of delivering/);
  });

  it("the client widget carries only the client prompting guide", () => {
    expect(CLIENT_HELP_DOCS).toHaveLength(1);
    const md = CLIENT_HELP_DOCS[0].markdown;
    expect(md).toMatch(/Good questions/);
    expect(md).toMatch(/What it will not do/);
    // Nothing staff-only leaks into the client guide.
    expect(md).not.toMatch(/internal workspace|Admin page|tag library/i);
  });
});
