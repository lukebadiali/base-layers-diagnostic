// tests/ui/markdown.test.js
// @ts-check
// The help-guide Markdown renderer builds DOM from text only: markup in the
// source shows as literal text, and only https:/mailto: links survive.
import { describe, it, expect } from "vitest";
import { renderMarkdown, inlineNodes } from "../../src/ui/markdown.js";

/** @param {string} md */
function render(md) {
  const box = document.createElement("div");
  box.append(...renderMarkdown(md));
  return box;
}

describe("renderMarkdown", () => {
  it("renders headings (shifted under the dialog title), paragraphs and lists", () => {
    const box = render(
      "# Title\n\nFirst line\ncontinues.\n\n## Part\n\n- one\n- **two**\n\n1. first\n2. `second`\n",
    );
    expect(box.querySelector("h3")?.textContent).toBe("Title");
    expect(box.querySelector("h4")?.textContent).toBe("Part");
    expect(box.querySelector("p")?.textContent).toBe("First line continues.");
    expect([...box.querySelectorAll("ul li")].map((li) => li.textContent)).toEqual(["one", "two"]);
    expect(box.querySelector("ul strong")?.textContent).toBe("two");
    expect([...box.querySelectorAll("ol li")].map((li) => li.textContent)).toEqual([
      "first",
      "second",
    ]);
    expect(box.querySelector("ol code")?.textContent).toBe("second");
  });

  it("never parses HTML: tags show as text", () => {
    const box = render(
      '<img src=x onerror="alert(1)"> and <script>alert(2)</script>\n\n- <b>x</b>',
    );
    expect(box.querySelector("img")).toBeNull();
    expect(box.querySelector("script")).toBeNull();
    expect(box.querySelector("b")).toBeNull();
    expect(box.textContent).toContain("<script>alert(2)</script>");
  });

  it("keeps https and mailto links, drops javascript: and other targets to text", () => {
    const box = render(
      "[safe](https://example.com) [mail](mailto:a@b.co) [bad](javascript:alert(1)) [rel](/x)",
    );
    const links = [...box.querySelectorAll("a")];
    expect(links.map((a) => a.getAttribute("href"))).toEqual([
      "https://example.com",
      "mailto:a@b.co",
    ]);
    expect(links[0].getAttribute("rel")).toBe("noopener noreferrer");
    expect(box.textContent).toContain("bad");
    expect(box.textContent).not.toContain("javascript:");
  });

  it("renders rules and notes", () => {
    const box = render("Above\n\n---\n\n> A note");
    expect(box.querySelector("hr")).toBeTruthy();
    expect(box.querySelector("blockquote")?.textContent).toBe("A note");
  });

  it("leaves unclosed markers as text", () => {
    expect(inlineNodes("a **b c").join("")).toBe("a **b c");
  });
});
