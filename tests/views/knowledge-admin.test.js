// tests/views/knowledge-admin.test.js
// @ts-check
// Client Knowledge Agent staff preview panel: hidden unless the build flag is
// set, client-side file checks, upload + log + test-question flows, and
// answers rendered as text, never HTML.
import { describe, it, expect, vi } from "vitest";
import {
  bulletItems,
  uploadStates,
  checkFormFile,
  createKnowledgeAdminPanel,
  knowledgeAdminEnabled,
  MAX_UPLOAD_BYTES,
  toBase64,
  checkDocumentFile,
  titleProblem,
  titleFromFileName,
  parseTagValues,
  withInternal,
  versionsTable,
  INTERNAL_ORG_ID,
} from "../../src/views/knowledge-admin.js";

// Microtask flush: the root test setup installs fake timers, so setTimeout never fires.
const flush = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};
const ORGS = [
  { id: "org-nw", name: "Northwind Analytics" },
  { id: "org-bf", name: "Bluefin Legal" },
];

/** @param {Record<string, any>} [over] partial KnowledgeAdminDeps; loosely typed so mocks need no casts */
function setup(over = {}) {
  const deps = {
    orgs: ORGS,
    ingest: vi.fn(async () => ({
      pillar: "1",
      sessionDate: "2026-11-11",
      chunks: 8,
      replacedChunks: 8,
    })),
    ask: vi.fn(async () => ({
      answer: "- Target cold-chain firms\n- Price per site",
      answered: true,
      hitCount: 8,
      model: "m",
      provider: "p",
      sources: [{ pillar: "1", sessionName: "ICP refresh", sessionDate: "2026-11-11" }],
    })),
    listUploads: vi.fn(async () => [
      {
        id: "u1",
        orgId: "org-nw",
        clientName: "Northwind Analytics",
        fileName: "p1.docx",
        uploadedBy: "a",
        status: /** @type {const} */ ("failed"),
        startedAt: "2026-11-16T09:00:00.000Z",
        error: "Form is for Bluefin",
      },
    ]),
    getCoverage: vi.fn(async () => ({ status: /** @type {const} */ ("none"), pillars: [] })),
    setStatus: vi.fn(async () => ({ updated: 9 })),
    isAdmin: true,
    notify: vi.fn(),
    ...over,
  };
  const el = createKnowledgeAdminPanel(/** @type {*} */ (deps));
  document.body.replaceChildren(el);
  return { el, deps };
}

/** @param {HTMLElement} el @param {File} file */
function chooseFile(el, file) {
  const input = /** @type {HTMLInputElement} */ (el.querySelector('input[type="file"]'));
  Object.defineProperty(input, "files", { value: [file], configurable: true });
}

const button = (/** @type {HTMLElement} */ el, /** @type {string} */ label) =>
  /** @type {HTMLButtonElement} */ (
    [...el.querySelectorAll("button")].find((b) => b.textContent === label)
  );

describe("knowledgeAdminEnabled", () => {
  it("is on only when the build flag is exactly 1", () => {
    expect(knowledgeAdminEnabled({ VITE_KNOWLEDGE_ADMIN: "1" })).toBe(true);
    expect(knowledgeAdminEnabled({ VITE_KNOWLEDGE_ADMIN: "0" })).toBe(false);
    expect(knowledgeAdminEnabled({})).toBe(false);
    expect(knowledgeAdminEnabled()).toBe(false);
  });
});

describe("checkFormFile", () => {
  it("accepts a .docx under 5 MB only", () => {
    expect(checkFormFile(null)).toMatch(/Choose/);
    expect(checkFormFile({ name: "notes.pdf", size: 10 })).toMatch(/\.docx/);
    expect(checkFormFile({ name: "Form.DOCX", size: MAX_UPLOAD_BYTES + 1 })).toMatch(/5 MB/);
    expect(checkFormFile({ name: "Form.docx", size: 10 })).toBeNull();
  });
});

describe("toBase64", () => {
  it("round-trips bytes, including large buffers", () => {
    const bytes = new Uint8Array(100_000).map((_, i) => i % 256);
    const back = Uint8Array.from(atob(toBase64(bytes.buffer)), (c) => c.charCodeAt(0));
    expect(back).toEqual(bytes);
  });
});

describe("createKnowledgeAdminPanel", () => {
  it("asks for an organisation when there are none", () => {
    const { el, deps } = setup({ orgs: [] });
    expect(el.textContent).toMatch(/Create an organisation first/);
    expect(deps.listUploads).not.toHaveBeenCalled();
  });

  it("labels itself staff-only and loads the first client's upload log", async () => {
    const { el, deps } = setup();
    await flush();
    expect(el.textContent).toMatch(/Staff only/);
    expect(el.textContent).toMatch(/follow each upload/);
    expect(deps.listUploads).toHaveBeenCalledWith({ orgId: "org-nw" });
    expect(el.querySelector(".knowledge-table")?.textContent).toMatch(
      /p1\.docx.*Failed.*Form is for Bluefin/,
    );
  });

  it("reloads the log when the client changes", async () => {
    const { el, deps } = setup();
    const select = /** @type {HTMLSelectElement} */ (el.querySelector("select"));
    select.value = "org-bf";
    select.dispatchEvent(new Event("change"));
    await flush();
    expect(deps.listUploads).toHaveBeenLastCalledWith({ orgId: "org-bf" });
  });

  it("refuses a non-docx file without calling the server", async () => {
    const { el, deps } = setup();
    chooseFile(el, new File(["x"], "notes.pdf"));
    button(el, "Upload form").click();
    await flush();
    expect(deps.ingest).not.toHaveBeenCalled();
    expect(el.querySelector(".knowledge-msg")?.textContent).toMatch(/\.docx/);
  });

  it("uploads a form for the selected client and refreshes the log", async () => {
    const { el, deps } = setup();
    await flush();
    chooseFile(el, new File([new Uint8Array([0x50, 0x4b, 3, 4])], "Pillar 1.docx"));
    button(el, "Upload form").click();
    await vi.waitFor(() => expect(deps.ingest).toHaveBeenCalled());
    expect(deps.ingest).toHaveBeenCalledWith({
      orgId: "org-nw",
      fileName: "Pillar 1.docx",
      fileBase64: "UEsDBA==",
    });
    await vi.waitFor(() => expect(el.querySelector(".knowledge-ok")).toBeTruthy());
    expect(el.querySelector(".knowledge-ok")?.textContent).toMatch(
      /Pillar 1 form from 2026-11-11 .*replaced the previous one/,
    );
    // Loaded on open, again when the job starts (shows "Processing"), and after it finishes.
    await vi.waitFor(() => expect(deps.listUploads).toHaveBeenCalledTimes(3));
  });

  it("shows the server's reason when an upload fails", async () => {
    const { el } = setup({
      ingest: vi.fn(async () => {
        throw new Error(
          'Form is for "Northwind Analytics" but was uploaded to "Bluefin Legal". Upload stopped.',
        );
      }),
    });
    chooseFile(el, new File(["PK"], "f.docx"));
    button(el, "Upload form").click();
    await vi.waitFor(() =>
      expect(el.querySelector(".knowledge-msg .auth-error")?.textContent).toMatch(/Upload stopped/),
    );
    expect(button(el, "Upload form").disabled).toBe(false);
  });

  it("asks the selected client's agent and shows the answer with sources", async () => {
    const { el, deps } = setup();
    const q = /** @type {HTMLInputElement} */ (el.querySelector("#knowledge-test-question"));
    q.value = "  Who is our ideal customer?  ";
    button(el, "Ask").click();
    await vi.waitFor(() => expect(el.querySelector(".knowledge-answer-text")).toBeTruthy());
    expect(deps.ask).toHaveBeenCalledWith({
      orgId: "org-nw",
      question: "Who is our ideal customer?",
    });
    expect(
      [...el.querySelectorAll(".knowledge-answer-text li")].map((li) => li.textContent),
    ).toEqual(["Target cold-chain firms", "Price per site"]);
    expect(el.querySelector(".knowledge-sources")?.textContent).toBe(
      "Drew on: Pillar 1 · ICP refresh · 2026-11-11",
    );
  });

  it("ignores an empty question", async () => {
    const { el, deps } = setup();
    button(el, "Ask").click();
    await flush();
    expect(deps.ask).not.toHaveBeenCalled();
  });

  it("renders the answer as text, never as HTML", async () => {
    const { el } = setup({
      ask: vi.fn(async () => ({
        answer: '<img src=x onerror="alert(1)">',
        answered: true,
        hitCount: 1,
        model: "",
        provider: "",
      })),
    });
    /** @type {HTMLInputElement} */ (el.querySelector("#knowledge-test-question")).value = "q";
    button(el, "Ask").click();
    await vi.waitFor(() => expect(el.querySelector(".knowledge-answer-text")).toBeTruthy());
    expect(el.querySelector(".knowledge-answer img")).toBeNull();
    expect(el.querySelector(".knowledge-answer-text")?.textContent).toContain("<img");
  });

  it("shows a plain error when the agent fails", async () => {
    const { el } = setup({
      ask: vi.fn(async () => Promise.reject(new Error("The agent couldn't answer just now."))),
    });
    /** @type {HTMLInputElement} */ (el.querySelector("#knowledge-test-question")).value = "q";
    button(el, "Ask").click();
    await vi.waitFor(() =>
      expect(el.querySelector(".knowledge-answer .auth-error")?.textContent).toMatch(
        /couldn't answer/,
      ),
    );
  });
});

describe("uploadStates", () => {
  it("marks the newest successful upload per pillar live and older ones replaced", () => {
    const row = (/** @type {*} */ o) => ({
      id: "x",
      orgId: "o",
      clientName: "c",
      fileName: "f",
      uploadedBy: "u",
      startedAt: "",
      ...o,
    });
    expect(
      uploadStates([
        row({ status: "succeeded", pillar: "2" }),
        row({ status: "failed" }),
        row({ status: "succeeded", pillar: "1" }),
        row({ status: "processing" }),
        row({ status: "succeeded", pillar: "1" }),
      ]),
    ).toEqual(["live", "failed", "live", "processing", "replaced"]);
  });
});

describe("bulletItems", () => {
  it("splits an all-bullet answer and leaves prose alone", () => {
    expect(bulletItems("- one\n\n- two")).toEqual(["one", "two"]);
    expect(bulletItems("• a\n* b")).toEqual(["a", "b"]);
    expect(bulletItems("Not covered yet.")).toBeNull();
    expect(bulletItems("- one\nplain")).toBeNull();
  });
});

describe("panel behaviour after the local walkthrough", () => {
  it("starts on the org open in the top bar", async () => {
    const { el, deps } = setup({ activeOrgId: "org-bf" });
    await flush();
    expect(/** @type {HTMLSelectElement} */ (el.querySelector("select")).value).toBe("org-bf");
    expect(deps.listUploads).toHaveBeenCalledWith({ orgId: "org-bf" });
  });

  it("flags an unanswered question and shows it as a sentence, not a list", async () => {
    const { el } = setup({
      ask: vi.fn(async () => ({
        answer: "That hasn't been covered yet.",
        answered: false,
        hitCount: 8,
        model: "",
        provider: "",
      })),
    });
    /** @type {HTMLInputElement} */ (el.querySelector("#knowledge-test-question")).value =
      "TikTok?";
    button(el, "Ask").click();
    await vi.waitFor(() =>
      expect(el.querySelector(".knowledge-sources")?.textContent).toMatch(/Not covered/),
    );
    expect(el.querySelector("ul.knowledge-answer-text")).toBeNull();
    expect(el.querySelector(".knowledge-answer-text")?.textContent).toBe(
      "That hasn't been covered yet.",
    );
  });

  it("update() keeps the same element, adds new orgs and follows the top bar", async () => {
    const { el, deps } = setup();
    await flush();
    const panel = /** @type {*} */ (el);
    panel.update({ orgs: [...ORGS, { id: "org-new", name: "New Co" }], activeOrgId: "org-new" });
    await flush();
    expect(document.querySelector(".knowledge-admin")).toBe(el);
    const select = /** @type {HTMLSelectElement} */ (el.querySelector("select"));
    expect([...select.options].map((o) => o.textContent)).toContain("New Co");
    expect(select.value).toBe("org-new");
    expect(deps.listUploads).toHaveBeenLastCalledWith({ orgId: "org-new" });
  });

  it("runs an upload in the background: the panel stays usable and a toast reports the result", async () => {
    /** @type {(v: *) => void} */
    let finish = () => {};
    const { el, deps } = setup({ ingest: vi.fn(() => new Promise((r) => (finish = r))) });
    await flush();
    chooseFile(el, new File([new Uint8Array([0x50, 0x4b])], "f.docx"));
    button(el, "Upload form").click();
    await flush();
    const select = /** @type {HTMLSelectElement} */ (el.querySelector("select"));
    expect(select.disabled).toBe(false);
    expect(button(el, "Upload form").disabled).toBe(false);
    expect(el.querySelector(".knowledge-msg")?.textContent).toMatch(/you can carry on/);
    expect(el.querySelector(".knowledge-queue")?.textContent).toMatch(
      /Processing f\.docx for Northwind Analytics in the background/,
    );
    // Staff move to another client while it runs: the upload stays with Northwind.
    /** @type {*} */ (el).update({ orgs: ORGS, activeOrgId: "org-bf" });
    expect(select.value).toBe("org-bf");
    finish({ pillar: "1", sessionDate: "2026-11-11", chunks: 8, replacedChunks: 0 });
    await vi.waitFor(() =>
      expect(deps.notify).toHaveBeenCalledWith(
        "success",
        "Pillar 1 form from 2026-11-11 is now live for Northwind Analytics.",
      ),
    );
    expect(deps.ingest).toHaveBeenCalledWith(expect.objectContaining({ orgId: "org-nw" }));
    expect(el.querySelector(".knowledge-ok")).toBeNull(); // Bluefin is on screen now
    expect(el.querySelector(".knowledge-queue")?.textContent).toBe("");
  });

  it("queues a second form and uploads them one at a time, in order", async () => {
    /** @type {Array<(v: *) => void>} */
    const finishers = [];
    const { el, deps } = setup({ ingest: vi.fn(() => new Promise((r) => finishers.push(r))) });
    await flush();
    chooseFile(el, new File([new Uint8Array([0x50, 0x4b])], "a.docx"));
    button(el, "Upload form").click();
    await flush();
    chooseFile(el, new File([new Uint8Array([0x50, 0x4b])], "b.docx"));
    button(el, "Upload form").click();
    await flush();
    expect(deps.ingest).toHaveBeenCalledTimes(1);
    expect(el.querySelector(".knowledge-queue")?.textContent).toMatch(/a\.docx.* 1 more waiting/);
    finishers[0]({ pillar: "1", sessionDate: "2026-11-11", chunks: 8, replacedChunks: 0 });
    await vi.waitFor(() => expect(deps.ingest).toHaveBeenCalledTimes(2));
    expect(/** @type {*} */ (deps.ingest).mock.calls[1][0]).toMatchObject({ fileName: "b.docx" });
    finishers[1]({ pillar: "2", sessionDate: "2026-11-12", chunks: 8, replacedChunks: 0 });
    await vi.waitFor(() => expect(deps.notify).toHaveBeenCalledTimes(2));
  });

  it("toasts a failed background upload with the file, client and reason", async () => {
    const { el, deps } = setup({
      ingest: vi.fn(async () => {
        throw new Error("Upload stopped.");
      }),
    });
    await flush();
    chooseFile(el, new File([new Uint8Array([0x50, 0x4b])], "f.docx"));
    button(el, "Upload form").click();
    await vi.waitFor(() =>
      expect(deps.notify).toHaveBeenCalledWith(
        "error",
        "f.docx for Northwind Analytics didn't upload: Upload stopped.",
      ),
    );
  });

  it("shows the empty state when the last org goes and recovers when one returns", () => {
    const { el } = setup();
    /** @type {*} */ (el).update({ orgs: [] });
    expect(el.textContent).toMatch(/Create an organisation first/);
    /** @type {*} */ (el).update({ orgs: ORGS });
    expect(el.querySelector("select")).toBeTruthy();
  });
});

describe("focus across re-renders", () => {
  it("puts focus back in the question box when the panel is re-attached", () => {
    const { el } = setup();
    const q = /** @type {HTMLInputElement} */ (el.querySelector("#knowledge-test-question"));
    q.focus();
    q.value = "half-typed";
    const slot = document.createElement("div");
    document.body.replaceChildren(slot); // what a page re-render does
    slot.appendChild(el);
    /** @type {*} */ (el).restoreFocus();
    expect(document.activeElement).toBe(q);
    expect(q.value).toBe("half-typed");
  });

  it("does not steal focus the user moved elsewhere", () => {
    const { el } = setup();
    const q = /** @type {HTMLInputElement} */ (el.querySelector("#knowledge-test-question"));
    const other = document.createElement("input");
    document.body.appendChild(other);
    q.focus();
    other.focus();
    /** @type {*} */ (el).restoreFocus();
    expect(document.activeElement).toBe(other);
  });
});

const P1 = {
  pillar: "1",
  pillarName: "Strategy & ICP",
  status: /** @type {const} */ ("current"),
  sessionDate: "2026-11-11",
  sessionName: "Week 5 - ICP refresh",
  sourceFileName: "p1.docx",
  uploadedAt: "2026-11-16T10:43:00.000Z",
  chunkCount: 8,
};

describe("what the agent knows", () => {
  it("says so when nothing has been uploaded", async () => {
    const { el } = setup();
    await flush();
    expect(el.querySelector(".knowledge-coverage")?.textContent).toMatch(/Nothing uploaded yet/);
    expect(el.querySelector(".knowledge-status")?.textContent).toBe("");
  });

  it("lists the live form per pillar and marks the rest not covered", async () => {
    const { el, deps } = setup({
      getCoverage: vi.fn(async () => ({ status: "current", pillars: [P1] })),
    });
    await flush();
    expect(deps.getCoverage).toHaveBeenCalledWith({ orgId: "org-nw" });
    const rows = [...el.querySelectorAll(".knowledge-coverage tbody tr")];
    expect(rows).toHaveLength(10);
    expect(rows[0].textContent).toMatch(
      /Pillar 1: Strategy & ICP.*Week 5 - ICP refresh.*2026-11-11.*p1\.docx/,
    );
    expect(rows[1].textContent).toBe("Pillar 2Not covered yet");
    expect(rows[1].className).toBe("is-empty");
  });

  it("reloads coverage when the client changes", async () => {
    const { el, deps } = setup();
    const select = /** @type {HTMLSelectElement} */ (el.querySelector("select"));
    select.value = "org-bf";
    select.dispatchEvent(new Event("change"));
    await flush();
    expect(deps.getCoverage).toHaveBeenLastCalledWith({ orgId: "org-bf" });
  });

  it("admins archive after an in-place confirmation, and can cancel", async () => {
    let status = "current";
    const { el, deps } = setup({
      getCoverage: vi.fn(async () => ({ status, pillars: [{ ...P1, status }] })),
      setStatus: vi.fn(async (/** @type {*} */ i) => {
        status = i.status;
        return { updated: 9 };
      }),
    });
    await flush();
    button(el, "Archive knowledge").click();
    expect(el.querySelector(".knowledge-status")?.textContent).toMatch(
      /Switch off Northwind Analytics's agent\?/,
    );
    button(el, "Cancel").click();
    expect(button(el, "Archive knowledge")).toBeTruthy();
    expect(deps.setStatus).not.toHaveBeenCalled();

    button(el, "Archive knowledge").click();
    button(el, "Confirm archive").click();
    await vi.waitFor(() => expect(el.querySelector(".knowledge-archived")).toBeTruthy());
    expect(deps.setStatus).toHaveBeenCalledWith({ orgId: "org-nw", status: "archived" });
    expect(el.querySelector(".knowledge-archived")?.textContent).toMatch(/new uploads are blocked/);
    expect(button(el, "Upload form").disabled).toBe(true);
    expect(el.querySelector(".knowledge-coverage tbody tr")?.className).toBe("is-replaced");
  });

  it("admins restore an archived client in one click", async () => {
    let status = "archived";
    const { el, deps } = setup({
      getCoverage: vi.fn(async () => ({ status, pillars: [{ ...P1, status }] })),
      setStatus: vi.fn(async (/** @type {*} */ i) => {
        status = i.status;
        return { updated: 9 };
      }),
    });
    await flush();
    expect(button(el, "Upload form").disabled).toBe(true);
    button(el, "Restore knowledge").click();
    await vi.waitFor(() => expect(el.querySelector(".knowledge-archived")).toBeNull());
    expect(deps.setStatus).toHaveBeenCalledWith({ orgId: "org-nw", status: "current" });
    expect(button(el, "Upload form").disabled).toBe(false);
    expect(button(el, "Archive knowledge")).toBeTruthy();
  });

  it("non-admin staff see the state but no buttons", async () => {
    const { el } = setup({
      isAdmin: false,
      getCoverage: vi.fn(async () => ({
        status: "archived",
        pillars: [{ ...P1, status: "archived" }],
      })),
    });
    await flush();
    expect(el.querySelector(".knowledge-archived")).toBeTruthy();
    expect(button(el, "Restore knowledge")).toBeUndefined();
    expect(el.querySelector(".knowledge-status")?.textContent).toMatch(
      /Only an admin can archive or restore/,
    );
  });

  it("says why Upload is greyed out while the client is archived, and clears it on restore", async () => {
    let status = "archived";
    const { el } = setup({
      getCoverage: vi.fn(async () => ({ status, pillars: [{ ...P1, status }] })),
      setStatus: vi.fn(async (/** @type {*} */ i) => {
        status = i.status;
        return { updated: 9 };
      }),
    });
    await flush();
    expect(button(el, "Upload form").disabled).toBe(true);
    expect(el.querySelector(".knowledge-blocked")?.textContent).toMatch(
      /Uploads are blocked while this client is archived/,
    );
    button(el, "Restore knowledge").click();
    await vi.waitFor(() => expect(button(el, "Upload form").disabled).toBe(false));
    expect(el.querySelector(".knowledge-blocked")?.textContent).toBe("");
  });

  it("shows the server's reason if archiving fails and keeps the button usable", async () => {
    const { el } = setup({
      getCoverage: vi.fn(async () => ({ status: "current", pillars: [P1] })),
      setStatus: vi.fn(async () => Promise.reject(new Error("Admin only"))),
    });
    await flush();
    button(el, "Archive knowledge").click();
    button(el, "Confirm archive").click();
    await vi.waitFor(() =>
      expect(el.querySelector(".knowledge-status .auth-error")?.textContent).toBe("Admin only"),
    );
    expect(button(el, "Archive knowledge").disabled).toBe(false);
  });

  it("refreshes coverage after an upload", async () => {
    const { el, deps } = setup();
    await flush();
    chooseFile(el, new File([new Uint8Array([0x50, 0x4b])], "f.docx"));
    button(el, "Upload form").click();
    await vi.waitFor(() => expect(deps.getCoverage).toHaveBeenCalledTimes(2));
  });
});

describe("archive keeps the rest of the panel honest", () => {
  it("uploadStates shows live forms as archived for an archived client", () => {
    const row = (/** @type {*} */ o) => ({
      id: "x",
      orgId: "o",
      clientName: "c",
      fileName: "f",
      uploadedBy: "u",
      startedAt: "",
      ...o,
    });
    expect(
      uploadStates(
        [row({ status: "succeeded", pillar: "1" }), row({ status: "succeeded", pillar: "1" })],
        true,
      ),
    ).toEqual(["archived", "replaced"]);
  });

  it("clears the last upload message and relabels the log after archiving", async () => {
    let status = "current";
    const { el } = setup({
      getCoverage: vi.fn(async () => ({ status, pillars: [{ ...P1, status }] })),
      setStatus: vi.fn(async (/** @type {*} */ i) => {
        status = i.status;
        return { updated: 9 };
      }),
      listUploads: vi.fn(async () => [
        {
          id: "u1",
          orgId: "org-nw",
          clientName: "c",
          fileName: "p1.docx",
          uploadedBy: "a",
          status: "succeeded",
          pillar: "1",
          sessionDate: "2026-11-11",
          startedAt: "2026-11-16T10:43:00.000Z",
        },
      ]),
    });
    await flush();
    chooseFile(el, new File([new Uint8Array([0x50, 0x4b])], "f.docx"));
    button(el, "Upload form").click();
    await vi.waitFor(() => expect(el.querySelector(".knowledge-ok")).toBeTruthy());
    await vi.waitFor(() => expect(el.querySelector(".knowledge-log")?.textContent).toMatch(/Live/));

    button(el, "Archive knowledge").click();
    button(el, "Confirm archive").click();
    await vi.waitFor(() => expect(el.querySelector(".knowledge-archived")).toBeTruthy());
    await vi.waitFor(() =>
      expect(el.querySelector(".knowledge-log")?.textContent).toMatch(/Archived/),
    );
    expect(el.querySelector(".knowledge-ok")).toBeNull();
    expect(el.querySelector(".knowledge-log")?.textContent).not.toMatch(/Live/);
  });
});

describe("asking across all clients", () => {
  it("sends scope all with no orgId, and shows each source's client", async () => {
    const { el, deps } = setup({
      ask: vi.fn(async () => ({
        answer: "- Northwind Analytics targets cold-chain firms\n- Bluefin Legal targets law firms",
        answered: true,
        hitCount: 4,
        model: "m",
        provider: "p",
        sources: [
          {
            clientName: "Northwind Analytics",
            pillar: "1",
            sessionName: "ICP",
            sessionDate: "2026-11-11",
          },
          {
            clientName: "Bluefin Legal",
            pillar: "1",
            sessionName: "ICP",
            sessionDate: "2026-11-12",
          },
        ],
      })),
    });
    await flush();
    const box = /** @type {HTMLInputElement} */ (el.querySelector("#knowledge-all-clients"));
    box.click();
    const q = /** @type {HTMLInputElement} */ (el.querySelector("#knowledge-test-question"));
    q.value = "Who do our clients target?";
    button(el, "Ask").click();
    await vi.waitFor(() => expect(el.querySelector(".knowledge-sources")).toBeTruthy());
    expect(deps.ask).toHaveBeenCalledWith({ scope: "all", question: "Who do our clients target?" });
    expect(el.querySelector(".knowledge-sources")?.textContent).toMatch(
      /Northwind Analytics · Pillar 1.*Bluefin Legal · Pillar 1/,
    );
  });

  it("asks only the selected client when the box is not ticked", async () => {
    const { el, deps } = setup();
    await flush();
    const q = /** @type {HTMLInputElement} */ (el.querySelector("#knowledge-test-question"));
    q.value = "Who is our ideal customer?";
    button(el, "Ask").click();
    await vi.waitFor(() => expect(deps.ask).toHaveBeenCalled());
    expect(deps.ask).toHaveBeenCalledWith({
      orgId: "org-nw",
      question: "Who is our ideal customer?",
    });
  });
});

describe("upload jobs page", () => {
  it("queues several forms at once and lists each with its status", async () => {
    /** @type {Array<(v: *) => void>} */
    const finishers = [];
    const { el, deps } = setup({ ingest: vi.fn(() => new Promise((r) => finishers.push(r))) });
    await flush();
    const input = /** @type {HTMLInputElement} */ (el.querySelector('input[type="file"]'));
    Object.defineProperty(input, "files", {
      value: [
        new File([new Uint8Array([0x50, 0x4b])], "a.docx"),
        new File([new Uint8Array([0x50, 0x4b])], "b.docx"),
        new File(["x"], "notes.txt"),
      ],
      configurable: true,
    });
    button(el, "Upload form").click();
    await vi.waitFor(() => expect(deps.ingest).toHaveBeenCalledTimes(1));
    const rows = () =>
      [...el.querySelectorAll(".knowledge-jobs tbody tr")].map((r) => r.textContent);
    expect(rows()).toHaveLength(2);
    expect(rows()[0]).toMatch(/a\.docx.*Processing/);
    expect(rows()[1]).toMatch(/b\.docx.*Queued/);
    expect(el.querySelector(".knowledge-msg")?.textContent).toMatch(
      /2 forms are uploading.*Skipped: notes\.txt/,
    );
    finishers[0]({ pillar: "1", sessionDate: "2026-11-11", chunks: 8, replacedChunks: 0 });
    await vi.waitFor(() => expect(deps.ingest).toHaveBeenCalledTimes(2));
    expect(rows()[0]).toMatch(/a\.docx.*Live/);
    expect(rows()[1]).toMatch(/b\.docx.*Processing/);
  });

  it("cancels a queued form, retries a failed one and clears finished jobs", async () => {
    let fail = true;
    /** @type {Array<(v: *) => void>} */
    const finishers = [];
    const ingest = vi.fn(() => {
      if (fail) {
        fail = false;
        return Promise.reject(new Error("Upload stopped."));
      }
      return new Promise((r) => finishers.push(r));
    });
    const { el, deps } = setup({ ingest });
    await flush();
    chooseFile(el, new File([new Uint8Array([0x50, 0x4b])], "a.docx"));
    button(el, "Upload form").click();
    await vi.waitFor(() =>
      expect(el.querySelector(".knowledge-jobs")?.textContent).toMatch(
        /a\.docx.*Failed.*Upload stopped/,
      ),
    );
    button(el, "Retry").click();
    await vi.waitFor(() => expect(deps.ingest).toHaveBeenCalledTimes(2));
    chooseFile(el, new File([new Uint8Array([0x50, 0x4b])], "b.docx"));
    button(el, "Upload form").click();
    await vi.waitFor(() => expect(button(el, "Cancel")).toBeTruthy());
    button(el, "Cancel").click();
    expect(el.querySelector(".knowledge-jobs")?.textContent).toMatch(/b\.docx.*Cancelled/);
    finishers[0]({ pillar: "1", sessionDate: "2026-11-11", chunks: 8, replacedChunks: 0 });
    await vi.waitFor(() => expect(button(el, "Clear finished")).toBeTruthy());
    await vi.waitFor(() =>
      expect(el.querySelector(".knowledge-jobs")?.textContent).toMatch(/a\.docx.*Live/),
    );
    expect(deps.ingest).toHaveBeenCalledTimes(2); // the cancelled form never went
    button(el, "Clear finished").click();
    expect(el.querySelector(".knowledge-jobs")?.textContent).toMatch(/No uploads started/);
  });

  it("shows the upload history for all clients, with a client column", async () => {
    const { el, deps } = setup({
      listUploads: vi.fn(async () => [
        {
          id: "u1",
          orgId: "org-nw",
          clientName: "Northwind Analytics",
          fileName: "p1.docx",
          uploadedBy: "a",
          status: "succeeded",
          pillar: "1",
          sessionDate: "2026-11-11",
          startedAt: "2026-11-16T10:43:00.000Z",
        },
        {
          id: "u2",
          orgId: "org-bf",
          clientName: "Bluefin Legal",
          fileName: "p1.docx",
          uploadedBy: "a",
          status: "succeeded",
          pillar: "1",
          sessionDate: "2026-11-10",
          startedAt: "2026-11-16T10:40:00.000Z",
        },
      ]),
    });
    await flush();
    const scope = /** @type {HTMLSelectElement} */ (el.querySelector(".knowledge-log-scope"));
    scope.value = "all";
    scope.dispatchEvent(new Event("change"));
    await vi.waitFor(() => expect(deps.listUploads).toHaveBeenLastCalledWith({}));
    await vi.waitFor(() =>
      expect(el.querySelector(".knowledge-log th:nth-child(2)")?.textContent).toBe("Client"),
    );
    // Same pillar, different clients: both are live, neither replaces the other.
    expect(el.querySelector(".knowledge-log")?.textContent).not.toMatch(/Replaced/);
    expect(el.querySelector(".knowledge-log")?.textContent).toMatch(
      /Northwind Analytics.*Bluefin Legal/,
    );
  });
});

// ── Scope gaps (Dec 2026): documents, history, edit, internal workspace ──

const V1 = {
  uploadId: "u1",
  sourceFileName: "playbook-v1.pdf",
  uploadedAt: "2026-11-01T09:00:00.000Z",
  uploadedBy: "luke@bedeveloped.com",
  chunkCount: 4,
  supersededAt: "2026-12-01T09:00:00.000Z",
};
const V2 = {
  uploadId: "u2",
  sourceFileName: "playbook-v2.pdf",
  uploadedAt: "2026-12-01T09:00:00.000Z",
  uploadedBy: "george@bedeveloped.com",
  chunkCount: 5,
};
const DOC = {
  recordId: "org-nw__doc__go-to-market-playbook",
  kind: /** @type {const} */ ("document"),
  title: "Go-to-market playbook",
  pillar: "3",
  status: /** @type {const} */ ("current"),
  sourceFileName: "playbook-v2.pdf",
  uploadedAt: "2026-12-01T09:00:00.000Z",
  chunkCount: 5,
  versions: [V1, V2],
  customTags: { "Funding stage": ["Series A"], "Old tag": ["kept"] },
};

describe("document helpers", () => {
  it("checkDocumentFile accepts .docx, .pdf, .txt and .md under 5 MB", () => {
    expect(checkDocumentFile(undefined)).toMatch(/Choose a document/);
    for (const n of ["a.docx", "b.PDF", "c.txt", "d.md"]) {
      expect(checkDocumentFile({ name: n, size: 10 })).toBeNull();
    }
    expect(checkDocumentFile({ name: "e.xlsx", size: 10 })).toMatch(/\.docx, \.pdf, \.txt or \.md/);
    expect(checkDocumentFile({ name: "f.pdf", size: MAX_UPLOAD_BYTES + 1 })).toMatch(/over 5 MB/);
  });

  it("titleProblem needs 1 to 200 characters and explains replace-by-title", () => {
    expect(titleProblem("  ")).toMatch(/same title for the same client replaces/);
    expect(titleProblem("x".repeat(201))).toMatch(/200/);
    expect(titleProblem("Playbook")).toBeNull();
  });

  it("titleFromFileName drops the extension", () => {
    expect(titleFromFileName("Go_to_market playbook.pdf")).toBe("Go to market playbook");
  });

  it("parseTagValues splits on commas, trims and drops blanks and repeats", () => {
    expect(parseTagValues(" Series A, , series a,Seed ")).toEqual(["Series A", "Seed"]);
  });

  it("withInternal appends the internal workspace once", () => {
    expect(withInternal(ORGS).map((o) => o.id)).toEqual(["org-nw", "org-bf", INTERNAL_ORG_ID]);
    expect(withInternal(withInternal(ORGS))).toHaveLength(3);
  });

  it("uploadStates treats each document title as its own record", () => {
    const base = {
      orgId: "o",
      clientName: "",
      uploadedBy: "",
      startedAt: "",
      status: /** @type {const} */ ("succeeded"),
    };
    expect(
      uploadStates([
        { ...base, id: "3", fileName: "b.pdf", kind: "document", recordId: "o__doc__b" },
        { ...base, id: "2", fileName: "a2.pdf", kind: "document", recordId: "o__doc__a" },
        { ...base, id: "1", fileName: "a1.pdf", kind: "document", recordId: "o__doc__a" },
        { ...base, id: "0", fileName: "p1.docx", pillar: "1" },
      ]),
    ).toEqual(["live", "live", "replaced", "live"]);
  });

  it("versionsTable lists newest first with who and when replaced", () => {
    const t = versionsTable([V1, V2]);
    const rows = [...t.querySelectorAll("tbody tr")];
    expect(rows[0].textContent).toMatch(/playbook-v2\.pdf.*george@bedeveloped\.com.*Current/);
    expect(rows[1].textContent).toMatch(/playbook-v1\.pdf.*luke@bedeveloped\.com/);
    expect(rows[1].className).toBe("is-replaced");
    expect(versionsTable([]).textContent).toMatch(/No earlier versions/);
  });
});

/** @param {HTMLElement} el */
function chooseDocKind(el) {
  const doc = /** @type {HTMLInputElement} */ (el.querySelector("#knowledge-kind-doc"));
  doc.checked = true;
  doc.dispatchEvent(new Event("change"));
}

describe("uploading other documents", () => {
  it("switches the form between Session Capture Form and Other document", () => {
    const { el } = setup();
    const fields = /** @type {HTMLElement} */ (el.querySelector(".knowledge-doc-fields"));
    const input = /** @type {HTMLInputElement} */ (el.querySelector('input[type="file"]'));
    expect(fields.hidden).toBe(true);
    expect(input.multiple).toBe(true);
    expect(button(el, "Upload form")).toBeTruthy();
    chooseDocKind(el);
    expect(fields.hidden).toBe(false);
    expect(input.accept).toBe(".docx,.pdf,.txt,.md");
    expect(input.multiple).toBe(false);
    expect(button(el, "Upload document")).toBeTruthy();
    expect(el.querySelector(".knowledge-kind-hint")?.textContent).toMatch(
      /same title again for this client replaces it/,
    );
  });

  it("requires a title, then sends kind, title and pillar", async () => {
    const { el, deps } = setup({
      ingest: vi.fn(async () => ({
        chunks: 5,
        replacedChunks: 4,
        recordId: DOC.recordId,
        kind: "document",
      })),
    });
    await flush();
    chooseDocKind(el);
    chooseFile(el, new File([new Uint8Array([1, 2, 3])], "playbook.pdf"));
    button(el, "Upload document").click();
    await flush();
    expect(el.querySelector(".auth-error")?.textContent).toMatch(/Give the document a title/);
    expect(deps.ingest).not.toHaveBeenCalled();

    /** @type {HTMLInputElement} */ (el.querySelector("#knowledge-doc-title")).value =
      " Go-to-market playbook ";
    /** @type {HTMLSelectElement} */ (el.querySelector("#knowledge-doc-pillar")).value = "3";
    button(el, "Upload document").click();
    await vi.waitFor(() => expect(deps.ingest).toHaveBeenCalled());
    expect(deps.ingest).toHaveBeenCalledWith({
      orgId: "org-nw",
      fileName: "playbook.pdf",
      fileBase64: "AQID",
      kind: "document",
      title: "Go-to-market playbook",
      pillar: "3",
    });
    await vi.waitFor(() => expect(el.querySelector(".knowledge-ok")).toBeTruthy());
    expect(el.querySelector(".knowledge-ok")?.textContent).toMatch(
      /Document "Go-to-market playbook" is now live for Northwind Analytics \(it replaced the earlier version/,
    );
    expect(el.querySelector(".knowledge-jobs")?.textContent).toMatch(
      /"Go-to-market playbook" \(playbook\.pdf\)/,
    );
  });

  it("leaves the pillar out when none is chosen, and rejects other file types", async () => {
    const { el, deps } = setup();
    await flush();
    chooseDocKind(el);
    chooseFile(el, new File(["x"], "sheet.xlsx"));
    /** @type {HTMLInputElement} */ (el.querySelector("#knowledge-doc-title")).value = "Sheet";
    button(el, "Upload document").click();
    await flush();
    expect(el.querySelector(".auth-error")?.textContent).toMatch(/\.docx, \.pdf, \.txt or \.md/);
    chooseFile(el, new File(["hello"], "notes.md"));
    button(el, "Upload document").click();
    await vi.waitFor(() => expect(deps.ingest).toHaveBeenCalled());
    expect(/** @type {*} */ (deps.ingest.mock.calls[0])[0]).not.toHaveProperty("pillar");
  });

  it("forms are still sent without kind, as before", async () => {
    const { el, deps } = setup();
    await flush();
    chooseFile(el, new File([new Uint8Array([0x50, 0x4b, 3, 4])], "Pillar 1.docx"));
    button(el, "Upload form").click();
    await vi.waitFor(() => expect(deps.ingest).toHaveBeenCalled());
    expect(/** @type {*} */ (deps.ingest.mock.calls[0])[0]).not.toHaveProperty("kind");
  });

  it("shows document titles in the upload history", async () => {
    const { el } = setup({
      listUploads: vi.fn(async () => [
        {
          id: "u9",
          orgId: "org-nw",
          clientName: "Northwind Analytics",
          fileName: "playbook.pdf",
          uploadedBy: "a",
          status: "succeeded",
          startedAt: "2026-12-01T09:00:00.000Z",
          kind: "document",
          title: "Go-to-market playbook",
          recordId: DOC.recordId,
        },
      ]),
    });
    await flush();
    expect(el.querySelector(".knowledge-log tbody tr")?.textContent).toMatch(
      /Go-to-market playbook \(playbook\.pdf\)/,
    );
  });
});

describe("what the agent knows: documents, history and edit", () => {
  const coverage = () => ({
    status: /** @type {const} */ ("current"),
    pillars: [{ ...P1, recordId: "org-nw__1", title: "Week 5 - ICP refresh", versions: [V2] }],
    documents: [DOC],
  });
  const TAG_LIST = [
    { id: "pillar", name: "Pillar", description: "", builtIn: true, status: "active" },
    {
      id: "c1",
      name: "Funding stage",
      description: "Investor stage",
      builtIn: false,
      status: "active",
    },
    { id: "c2", name: "Old tag", description: "", builtIn: false, status: "retired" },
  ];

  it("lists documents beside the pillars", async () => {
    const { el } = setup({ getCoverage: vi.fn(async () => coverage()) });
    await flush();
    const doc = /** @type {HTMLElement} */ (el.querySelector(".knowledge-documents tbody tr"));
    expect(doc.textContent).toMatch(/Go-to-market playbook.*Pillar 3.*playbook-v2\.pdf/);
    expect(el.querySelectorAll(".knowledge-pillars tbody tr")).toHaveLength(10);
  });

  it("History toggles the versions, from listVersions", async () => {
    const listVersions = vi.fn(async () => [V1, V2]);
    const { el } = setup({ getCoverage: vi.fn(async () => coverage()), listVersions });
    await flush();
    const doc = /** @type {HTMLElement} */ (el.querySelector(".knowledge-documents tbody tr"));
    button(doc, "History").click();
    await flush();
    expect(listVersions).toHaveBeenCalledWith({ recordId: DOC.recordId });
    const panel = /** @type {HTMLElement} */ (el.querySelector(".knowledge-record-panel"));
    expect(panel.querySelectorAll(".knowledge-versions tbody tr")).toHaveLength(2);
    expect(panel.textContent).toMatch(/luke@bedeveloped\.com/);
    button(doc, "History").click();
    expect(el.querySelector(".knowledge-record-panel")).toBeNull();
  });

  it("History falls back to the coverage versions if listVersions fails", async () => {
    const { el } = setup({
      getCoverage: vi.fn(async () => coverage()),
      listVersions: vi.fn(async () => {
        throw new Error("down");
      }),
    });
    await flush();
    const doc = /** @type {HTMLElement} */ (el.querySelector(".knowledge-documents tbody tr"));
    button(doc, "History").click();
    await flush();
    expect(
      el.querySelectorAll(".knowledge-record-panel .knowledge-versions tbody tr"),
    ).toHaveLength(2);
  });

  it("admins edit a record's title and custom tags; retired tag values are kept", async () => {
    const updateDocument = vi.fn(async () => ({ recordId: DOC.recordId }));
    const { el, deps } = setup({
      getCoverage: vi.fn(async () => coverage()),
      listTags: vi.fn(async () => TAG_LIST),
      updateDocument,
    });
    await flush();
    const doc = /** @type {HTMLElement} */ (el.querySelector(".knowledge-documents tbody tr"));
    button(doc, "Edit").click();
    await flush();
    const title = /** @type {HTMLInputElement} */ (el.querySelector(".knowledge-edit-title"));
    const tags = /** @type {HTMLInputElement[]} */ ([
      ...el.querySelectorAll(".knowledge-edit-tag"),
    ]);
    expect(title.value).toBe("Go-to-market playbook");
    // Only active custom tags are offered.
    expect(tags.map((t) => t.dataset.tag)).toEqual(["Funding stage"]);
    expect(tags[0].value).toBe("Series A");
    title.value = "GTM playbook";
    tags[0].value = "Series A, Series B";
    button(el, "Save changes").click();
    await flush();
    expect(updateDocument).toHaveBeenCalledWith({
      recordId: DOC.recordId,
      title: "GTM playbook",
      customTags: { "Funding stage": ["Series A", "Series B"], "Old tag": ["kept"] },
    });
    expect(el.querySelector(".knowledge-coverage-msg .knowledge-ok")?.textContent).toMatch(
      /Saved "GTM playbook"/,
    );
    expect(deps.notify).toHaveBeenCalledWith("success", "Record updated.");
  });

  it("a title-only edit sends no tag values, so none are overwritten", async () => {
    const updateDocument = vi.fn(async () => ({ recordId: DOC.recordId }));
    const { el } = setup({
      getCoverage: vi.fn(async () => coverage()),
      listTags: vi.fn(async () => TAG_LIST),
      updateDocument,
    });
    await flush();
    const doc = /** @type {HTMLElement} */ (el.querySelector(".knowledge-documents tbody tr"));
    button(doc, "Edit").click();
    await flush();
    /** @type {HTMLInputElement} */ (el.querySelector(".knowledge-edit-title")).value = "Renamed";
    button(el, "Save changes").click();
    await flush();
    expect(updateDocument).toHaveBeenCalledWith({ recordId: DOC.recordId, title: "Renamed" });
  });

  it("forms get Edit only when their tag values are known, and never a title field", async () => {
    const updateDocument = vi.fn(async () => ({}));
    const withTags = {
      status: /** @type {const} */ ("current"),
      pillars: [{ ...P1, recordId: "org-nw__1", customTags: { "Funding stage": [] } }],
      documents: [],
    };
    const { el } = setup({
      getCoverage: vi.fn(async () => withTags),
      listTags: vi.fn(async () => TAG_LIST),
      updateDocument,
    });
    await flush();
    const first = /** @type {HTMLElement} */ (el.querySelector(".knowledge-pillars tbody tr"));
    button(first, "Edit").click();
    await flush();
    expect(el.querySelector(".knowledge-edit-title")).toBeNull();
    expect(el.querySelector(".knowledge-edit-form")?.textContent).toMatch(
      /title comes from the form/,
    );
    /** @type {HTMLInputElement} */ (el.querySelector(".knowledge-edit-tag")).value = "Seed";
    button(el, "Save changes").click();
    await flush();
    expect(updateDocument).toHaveBeenCalledWith({
      recordId: "org-nw__1",
      customTags: { "Funding stage": ["Seed"] },
    });

    const noTags = setup({
      getCoverage: vi.fn(async () => coverage()),
      updateDocument,
    });
    await flush();
    const row = /** @type {HTMLElement} */ (noTags.el.querySelector(".knowledge-pillars tbody tr"));
    expect(button(row, "History")).toBeTruthy();
    expect(button(row, "Edit")).toBeUndefined();
  });

  it("edit shows the server's reason when refused", async () => {
    const { el } = setup({
      getCoverage: vi.fn(async () => coverage()),
      listTags: vi.fn(async () => []),
      updateDocument: vi.fn(async () => {
        throw new Error("Only an admin can edit records.");
      }),
    });
    await flush();
    const doc = /** @type {HTMLElement} */ (el.querySelector(".knowledge-documents tbody tr"));
    button(doc, "Edit").click();
    await flush();
    /** @type {HTMLInputElement} */ (el.querySelector(".knowledge-edit-title")).value = "New";
    button(el, "Save changes").click();
    await flush();
    expect(el.querySelector(".knowledge-edit-form .auth-error")?.textContent).toBe(
      "Only an admin can edit records.",
    );
  });

  it("non-admin staff get History but no Edit", async () => {
    const { el } = setup({
      isAdmin: false,
      getCoverage: vi.fn(async () => coverage()),
      updateDocument: vi.fn(),
    });
    await flush();
    const doc = /** @type {HTMLElement} */ (el.querySelector(".knowledge-documents tbody tr"));
    expect(button(doc, "History")).toBeTruthy();
    expect(button(doc, "Edit")).toBeUndefined();
  });

  it("pillar rows with a record id get History too", async () => {
    const { el } = setup({ getCoverage: vi.fn(async () => coverage()) });
    await flush();
    const first = /** @type {HTMLElement} */ (el.querySelector(".knowledge-pillars tbody tr"));
    expect(button(first, "History")).toBeTruthy();
  });
});

describe("internal BeDeveloped workspace", () => {
  it("is offered after the clients, and has no archive control", async () => {
    const { el, deps } = setup({
      getCoverage: vi.fn(async () => ({ status: "current", pillars: [], documents: [DOC] })),
    });
    const select = /** @type {HTMLSelectElement} */ (el.querySelector("#knowledge-client"));
    expect([...select.options].map((o) => o.textContent)).toEqual([
      "Northwind Analytics",
      "Bluefin Legal",
      "BeDeveloped (internal)",
    ]);
    select.value = INTERNAL_ORG_ID;
    select.dispatchEvent(new Event("change"));
    await flush();
    expect(deps.getCoverage).toHaveBeenLastCalledWith({ orgId: INTERNAL_ORG_ID });
    expect(button(el, "Archive knowledge")).toBeUndefined();
  });

  it("is not offered when there are no client orgs yet", () => {
    const { el } = setup({ orgs: [] });
    expect(el.textContent).toMatch(/Create an organisation first/);
  });
});

describe("help", () => {
  it("has a ? button for the admin guide and cheat sheet", () => {
    const { el } = setup();
    const help = /** @type {HTMLButtonElement} */ (el.querySelector(".help-btn"));
    expect(help.textContent).toBe("?");
    expect(help.getAttribute("aria-label")).toBe("Help: client knowledge agent");
  });
});

describe("upload that outlives the 60s Hosting limit (live check, 11 Dec 2026)", () => {
  it("checks the server's upload log and marks the job live when the server finished", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const startedAt = new Date().toISOString();
      const listUploads = vi
        .fn()
        .mockResolvedValueOnce([]) // on open
        .mockResolvedValue([
          {
            id: "u1",
            orgId: "org-nw",
            clientName: "Northwind",
            fileName: "slow.docx",
            uploadedBy: "u",
            status: "succeeded",
            startedAt,
          },
        ]);
      const { el } = setup({
        listUploads,
        ingest: vi.fn(async () => {
          throw Object.assign(new Error("unknown"), { code: "functions/unknown" });
        }),
      });
      chooseFile(el, new File(["PK"], "slow.docx"));
      button(el, "Upload form").click();
      await vi.waitFor(() =>
        expect(el.querySelector(".knowledge-msg .knowledge-ok")?.textContent).toMatch(
          /is now live/,
        ),
      );
      expect(el.querySelector(".knowledge-msg .auth-error")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("shows the server's own error when the log says the upload failed", async () => {
    const startedAt = new Date().toISOString();
    const { el } = setup({
      listUploads: vi.fn(async () => [
        {
          id: "u2",
          orgId: "org-nw",
          clientName: "Northwind",
          fileName: "bad.docx",
          uploadedBy: "u",
          status: "failed",
          startedAt,
          error: "Date field is empty",
        },
      ]),
      ingest: vi.fn(async () => {
        throw Object.assign(new Error("internal"), { code: "functions/internal" });
      }),
    });
    chooseFile(el, new File(["PK"], "bad.docx"));
    button(el, "Upload form").click();
    await vi.waitFor(() =>
      expect(el.querySelector(".knowledge-msg .auth-error")?.textContent).toMatch(
        /Date field is empty/,
      ),
    );
  });
});
