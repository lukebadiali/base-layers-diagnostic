// src/views/knowledge-admin.js
// @ts-check
// Client Knowledge Agent: staff preview panel on the Admin page.
//
// HIDDEN BY DEFAULT. It renders only when the build sets
// VITE_KNOWLEDGE_ADMIN=1, so production shows nothing. Clients never see it:
// the Admin route is staff-only (src/router.js) and the server refuses client
// questions until knowledgeConfig/access { clientAccess: true } is set.
//
// What it does (Drive "Baselayers Agent" + 27 Oct call): staff upload a
// client's Session Capture Form, see the upload log with processing status,
// and ask that client's agent a test question (staff also see which sessions
// the answer drew on; clients will not).
//
// Scope gaps (Dec 2026, docs/client-knowledge-agent/SCOPE-GAPS-CONTRACT.md):
// other documents beside the form (same title replaces), version history per
// record, editing a record's title and custom tags (admins), and the internal
// BeDeveloped workspace as a client option. A "?" opens the admin guide and
// the uploader cheat sheet.
//
// ONE INSTANCE PER PAGE LIFE. The Admin page re-renders on unrelated state
// changes (token refresh, org created). Rebuilding the panel then would drop an
// upload in progress and its result, so main.js creates it once and calls
// update() on each render instead.
import { h as defaultH } from "../ui/dom.js";
import { pendingButton } from "../ui/pending-button.js";
import { notify as defaultNotify } from "../ui/toast.js";
import { helpButton } from "./knowledge-help.js";
import { bulletItems, sourceLabel } from "./knowledge-text.js";
import adminGuide from "../../docs/client-knowledge-agent/guides/admin-guide.md?raw";
import cheatSheet from "../../docs/client-knowledge-agent/guides/uploader-cheat-sheet.md?raw";

export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
export const MAX_TITLE = 200;
/** File types accepted as "Other document" (contract section 2). */
export const DOC_EXTENSIONS = [".docx", ".pdf", ".txt", ".md"];

/**
 * BeDeveloped's internal workspace (contract section 5): a reserved orgId,
 * never a real org. Staff only; the server keeps clients out of it and leaves
 * it out of "All clients" answers.
 */
export const INTERNAL_ORG_ID = "_bedeveloped_internal";
export const INTERNAL_ORG_NAME = "BeDeveloped (internal)";
export const INTERNAL_ORG = Object.freeze({ id: INTERNAL_ORG_ID, name: INTERNAL_ORG_NAME });

/** The guides behind the staff "?" buttons (Admin section and Agent tab). */
export const STAFF_HELP_DOCS = [
  { title: "Admin guide", markdown: adminGuide },
  { title: "Uploader cheat sheet", markdown: cheatSheet },
];

/**
 * The client options for staff pickers: the real orgs, then the internal
 * workspace. Never used in client-facing UI.
 * @template {{ id: string, name: string }} T
 * @param {T[]} orgs
 * @returns {Array<T | typeof INTERNAL_ORG>}
 */
export function withInternal(orgs) {
  return [...orgs.filter((o) => o.id !== INTERNAL_ORG_ID), INTERNAL_ORG];
}

/**
 * Client-side check for an "Other document" upload; the server re-checks.
 * @param {{ name: string, size: number } | null | undefined} file
 * @returns {string | null}
 */
export function checkDocumentFile(file) {
  if (!file) return "Choose a document first.";
  const name = file.name.toLowerCase();
  if (!DOC_EXTENSIONS.some((ext) => name.endsWith(ext)))
    return "Upload the document as a .docx, .pdf, .txt or .md file.";
  if (file.size > MAX_UPLOAD_BYTES) return "That file is over 5 MB.";
  return null;
}

/**
 * @param {string} title
 * @returns {string | null}
 */
export function titleProblem(title) {
  const t = title.trim();
  if (!t) return "Give the document a title. The same title for the same client replaces it.";
  if (t.length > MAX_TITLE) return `Keep the title to ${MAX_TITLE} characters.`;
  return null;
}

/**
 * A file name without its extension, as a starting title.
 * @param {string} fileName
 */
export function titleFromFileName(fileName) {
  return fileName
    .replace(/\.[^.]+$/, "")
    .replace(/[_]+/g, " ")
    .trim()
    .slice(0, MAX_TITLE);
}

/**
 * Comma-separated tag values as a clean list: trimmed, no blanks, no repeats.
 * @param {string} text
 * @returns {string[]}
 */
export function parseTagValues(text) {
  /** @type {string[]} */
  const out = [];
  for (const v of text.split(",")) {
    const t = v.trim();
    if (t && !out.some((o) => o.toLowerCase() === t.toLowerCase())) out.push(t);
  }
  return out;
}

/**
 * @param {Record<string, unknown> | undefined} [env]
 * @returns {boolean}
 */
export function knowledgeAdminEnabled(env = import.meta.env) {
  return env?.VITE_KNOWLEDGE_ADMIN === "1";
}

/**
 * Client-side check before upload; the server re-checks.
 * @param {{ name: string, size: number } | null | undefined} file
 * @returns {string | null} an error message, or null when the file is acceptable
 */
export function checkFormFile(file) {
  if (!file) return "Choose a Session Capture Form first.";
  if (!file.name.toLowerCase().endsWith(".docx")) return "Upload the form as a Word .docx file.";
  if (file.size > MAX_UPLOAD_BYTES) return "That file is over 5 MB.";
  return null;
}

/**
 * @param {ArrayBuffer} buf
 * @returns {string}
 */
export function toBase64(buf) {
  const bytes = new Uint8Array(buf);
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(bin);
}

/**
 * @typedef {import("../cloud/knowledge.js").UploadRow} UploadRow
 * @typedef {import("../cloud/knowledge.js").AskResult} AskResult
 * @typedef {import("../cloud/knowledge.js").OrgCoverage} OrgCoverage
 * @typedef {import("../cloud/knowledge.js").RecordVersion} RecordVersion
 * @typedef {import("../cloud/knowledge.js").KnowledgeTag} KnowledgeTag
 * @typedef {import("../cloud/knowledge.js").IngestKind} IngestKind
 * @typedef {"live" | "archived" | "replaced" | "failed" | "processing"} RowState
 */

/**
 * Which upload is live. One form per client per pillar: the newest successful
 * upload for a pillar is live, older successful ones were replaced by it.
 * Rows arrive newest first.
 * @param {UploadRow[]} rows
 * @param {boolean} [archived] the client's knowledge is archived: its live forms show as archived
 * @returns {RowState[]}
 */
export function uploadStates(rows, archived = false) {
  const seen = new Set();
  return rows.map((r) => {
    if (r.status !== "succeeded") return r.status;
    const key =
      r.kind === "playbook"
        ? `${r.orgId}|playbook|${(r.title ?? "").toLowerCase()}`
        : r.kind === "document"
          ? `${r.orgId}|doc|${r.recordId ?? (r.title ?? "").toLowerCase()}`
          : `${r.orgId}|${r.pillar ?? ""}`;
    if (seen.has(key)) return "replaced";
    seen.add(key);
    return archived ? "archived" : "live";
  });
}

// bulletItems lives in its own module so the client widget's chunk does not
// pull in this staff panel (or the staff guides it bundles).
export { bulletItems };

// sourceLabel moved to knowledge-text.js (shared with the Agent page and widget).
export { sourceLabel };

/**
 * An agent answer as nodes, for staff: bullets when the answer is all bullets,
 * plain text otherwise (always as text, never HTML); then either the
 * "Not covered" marker or the sessions it drew on. Clients never see sources.
 * Shared by the Admin panel's test question and the Agent chat page.
 * @param {Pick<AskResult, "answer" | "answered" | "sources">} r
 * @param {"client" | "all"} scope
 * @param {typeof defaultH} [h]
 * @returns {HTMLElement[]}
 */
export function answerNodes(r, scope, h = defaultH) {
  const items = r.answered ? bulletItems(r.answer) : null;
  /** @type {HTMLElement[]} */
  const out = [
    items
      ? h(
          "ul",
          { class: "knowledge-answer-text" },
          items.map((t) => h("li", {}, t)),
        )
      : h("div", { class: "knowledge-answer-text" }, r.answer),
  ];
  if (!r.answered) {
    out.push(
      h(
        "div",
        { class: "knowledge-sources knowledge-not-covered" },
        scope === "all"
          ? "Not covered by any client's delivered material. Logged as unanswered."
          : "Not covered by this client's delivered material. Logged as unanswered.",
      ),
    );
  } else if (r.sources?.length) {
    out.push(
      h("div", { class: "knowledge-sources" }, "Drew on: " + r.sources.map(sourceLabel).join("; ")),
    );
  }
  return out;
}

const STATE_BADGE = {
  live: "green",
  archived: "",
  replaced: "",
  failed: "red",
  processing: "amber",
};
const STATE_LABEL = {
  live: "Live",
  archived: "Archived",
  replaced: "Replaced",
  failed: "Failed",
  processing: "Processing",
};

/**
 * @param {string} iso
 */
function when(iso) {
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? iso
    : d.toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" });
}

/**
 * A record's versions, newest first: when each was uploaded, from which file,
 * by whom, and when a later upload replaced it.
 * @param {RecordVersion[]} versions
 * @param {typeof defaultH} [h]
 * @returns {HTMLElement}
 */
export function versionsTable(versions, h = defaultH) {
  if (!versions.length) {
    return h("p", { class: "muted-paragraph" }, "No earlier versions.");
  }
  const sorted = [...versions].sort((a, b) =>
    (b.uploadedAt || "").localeCompare(a.uploadedAt || ""),
  );
  return h("table", { class: "knowledge-table knowledge-versions" }, [
    h(
      "thead",
      {},
      h(
        "tr",
        {},
        ["Uploaded", "File", "Session date", "Uploaded by", "Replaced"].map((t) => h("th", {}, t)),
      ),
    ),
    h(
      "tbody",
      {},
      sorted.map((v) =>
        h("tr", { class: v.supersededAt ? "is-replaced" : "" }, [
          h("td", {}, v.uploadedAt ? when(v.uploadedAt) : "—"),
          h("td", {}, v.sourceFileName || "—"),
          h("td", {}, v.sessionDate || "—"),
          h("td", {}, v.uploadedByName || v.uploadedBy || "—"),
          h("td", {}, v.supersededAt ? when(v.supersededAt) : "Current"),
        ]),
      ),
    ),
  ]);
}

/**
 * @param {string} p
 */
function pillarLabel(p) {
  return p === "review" ? "Review" : `Pillar ${p}`;
}

/**
 * @typedef {{ id: string, name: string }} OrgOption
 * @typedef {{
 *   orgs: OrgOption[],
 *   activeOrgId?: string | null,
 *   ingest: (input: { orgId: string, fileName: string, fileBase64: string, kind?: IngestKind,
 *     title?: string, pillar?: string }) => Promise<{ pillar?: string, sessionDate?: string, chunks: number,
 *     replacedChunks: number, recordId?: string, kind?: IngestKind }>,
 *   ask: (input: { orgId?: string, question: string, scope?: "client" | "all" }) => Promise<AskResult>,
 *   listUploads: (input: { orgId?: string }) => Promise<UploadRow[]>,
 *   getCoverage: (input: { orgId: string }) => Promise<OrgCoverage>,
 *   setStatus: (input: { orgId: string, status: "current" | "archived" }) => Promise<{ updated: number }>,
 *   listVersions?: (input: { recordId: string }) => Promise<RecordVersion[]>,
 *   listTags?: () => Promise<KnowledgeTag[]>,
 *   updateDocument?: (input: { recordId: string, title?: string,
 *     customTags?: Record<string, string[]> }) => Promise<{ recordId: string, title?: string } | unknown>,
 *   isAdmin?: boolean,
 *   notify?: (level: "info" | "success" | "warn" | "error", message: string) => void,
 *   h?: typeof defaultH,
 * }} KnowledgeAdminDeps
 * @typedef {HTMLElement & {
 *   update: (next: { orgs: OrgOption[], activeOrgId?: string | null }) => void,
 *   restoreFocus: () => void,
 * }} KnowledgeAdminPanel
 */

/** How long to wait for the server's log after a transport error: the ingest limit is 540s. */
export const RECONCILE_MS = 560_000;
export const RECONCILE_POLL_MS = 5_000;

/**
 * @param {KnowledgeAdminDeps} deps
 * @returns {KnowledgeAdminPanel}
 */
export function createKnowledgeAdminPanel(deps) {
  const h = deps.h ?? defaultH;
  const root = /** @type {KnowledgeAdminPanel} */ (h("section", { class: "knowledge-admin" }));
  root.appendChild(
    h("p", { class: "muted-paragraph knowledge-intro" }, [
      h("span", { class: "badge amber" }, "Staff only"),
      " Upload Session Capture Forms and other documents, follow each upload, see what each client's agent knows and test it. ",
      helpButton({ label: "Help: client knowledge agent", docs: STAFF_HELP_DOCS, h }),
    ]),
  );

  const card = h("div", { class: "card" });
  root.appendChild(card);

  /** @type {string | null | undefined} */
  let lastActive;

  const select = /** @type {HTMLSelectElement} */ (
    h("select", { id: "knowledge-client", class: "knowledge-select" })
  );
  const orgId = () => select.value;
  const isInternal = () => select.value === INTERNAL_ORG_ID;

  // ── Upload ───────────────────────────────────────────────────────────
  // Two kinds (contract section 2): the Session Capture Form, as before (one
  // or more .docx, read for client, pillar and date), or any other document
  // (one file at a time, with a title and an optional pillar). The same title
  // for the same client replaces the earlier document; History keeps it.
  const FORM_ACCEPT =
    ".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document";
  const DOC_ACCEPT = DOC_EXTENSIONS.join(",");
  const fileInput = /** @type {HTMLInputElement} */ (
    h("input", {
      type: "file",
      class: "knowledge-file",
      accept: FORM_ACCEPT,
      multiple: "",
      "aria-label": "Session Capture Form",
    })
  );
  const kindForm = /** @type {HTMLInputElement} */ (
    h("input", {
      type: "radio",
      name: "knowledge-kind",
      value: "session_form",
      id: "knowledge-kind-form",
      checked: true,
    })
  );
  const kindDoc = /** @type {HTMLInputElement} */ (
    h("input", {
      type: "radio",
      name: "knowledge-kind",
      value: "document",
      id: "knowledge-kind-doc",
    })
  );
  // Client playbook (17 Dec 2026 call): one long document covering the review
  // and every pillar, split by pillar on the server; re-uploaded monthly.
  const kindPlaybook = /** @type {HTMLInputElement} */ (
    h("input", {
      type: "radio",
      name: "knowledge-kind",
      value: "playbook",
      id: "knowledge-kind-playbook",
    })
  );
  const isDocKind = () => kindDoc.checked;
  const isPlaybookKind = () => kindPlaybook.checked;
  const docTitle = /** @type {HTMLInputElement} */ (
    h("input", {
      type: "text",
      id: "knowledge-doc-title",
      class: "knowledge-question knowledge-doc-title",
      maxlength: String(MAX_TITLE),
      placeholder: "e.g. Go-to-market playbook",
    })
  );
  const docPillar = /** @type {HTMLSelectElement} */ (
    h("select", { id: "knowledge-doc-pillar", class: "knowledge-select" }, [
      h("option", { value: "" }, "No pillar"),
      ...Array.from({ length: 10 }, (_, i) =>
        h("option", { value: String(i + 1) }, `Pillar ${i + 1}`),
      ),
      h("option", { value: "review" }, "Review"),
    ])
  );
  const docFields = h("div", { class: "knowledge-doc-fields", hidden: true }, [
    h("div", { class: "knowledge-field" }, [
      h("label", { class: "settings-form-label", for: "knowledge-doc-title" }, "Title (required)"),
      docTitle,
    ]),
    h("div", { class: "knowledge-field" }, [
      h(
        "label",
        { class: "settings-form-label", for: "knowledge-doc-pillar" },
        "Pillar (optional)",
      ),
      docPillar,
    ]),
  ]);
  const kindHint = h("p", { class: "knowledge-hint knowledge-kind-hint" });
  const uploadBtn = /** @type {HTMLButtonElement} */ (h("button", { class: "btn" }, "Upload form"));
  function syncKind() {
    const doc = isDocKind();
    const playbook = isPlaybookKind();
    docFields.hidden = !doc;
    fileInput.accept = doc || playbook ? DOC_ACCEPT : FORM_ACCEPT;
    fileInput.multiple = !doc && !playbook;
    fileInput.setAttribute(
      "aria-label",
      playbook ? "Client playbook" : doc ? "Document" : "Session Capture Form",
    );
    uploadBtn.textContent = playbook ? "Upload playbook" : doc ? "Upload document" : "Upload form";
    kindHint.replaceChildren(
      playbook
        ? "The client's playbook as one .docx, .pdf, .txt or .md file, up to 5 MB. It is split by pillar on its \"Pillar 1: ...\" headings, and each pillar is tagged on its own. Next month's playbook replaces each pillar; the earlier version stays in History. It takes a few minutes."
        : doc
          ? "One .docx, .pdf, .txt or .md file, up to 5 MB. Uploading the same title again for this client replaces it; the earlier version stays in History."
          : "One or more Word forms, up to 5 MB each. A new form for the same pillar replaces the earlier one; the earlier version stays in History.",
    );
  }
  kindForm.addEventListener("change", syncKind);
  kindDoc.addEventListener("change", syncKind);
  kindPlaybook.addEventListener("change", syncKind);
  fileInput.addEventListener("change", () => {
    const f = fileInput.files?.[0];
    if (isDocKind() && f && !docTitle.value.trim()) docTitle.value = titleFromFileName(f.name);
  });
  syncKind();
  const jobsBox = h("div", { class: "knowledge-jobs" });
  const uploadMsg = h("div", { class: "knowledge-msg", role: "status" });
  const uploadBlocked = h("div", { class: "knowledge-hint knowledge-blocked" });

  // ── Upload log ───────────────────────────────────────────────────────
  const log = h("div", { class: "knowledge-log" });
  const logScope = /** @type {HTMLSelectElement} */ (
    h(
      "select",
      { class: "knowledge-select knowledge-log-scope", "aria-label": "Upload history for" },
      [
        h("option", { value: "client" }, "This client"),
        h("option", { value: "all" }, "All clients"),
      ],
    )
  );
  /** @type {ReturnType<typeof setTimeout> | null} */
  let logPoll = null;

  // ── What the agent knows ─────────────────────────────────────────────
  const coverageBox = h("div", { class: "knowledge-coverage" });
  // Outcome of an edit; kept outside the table, which reloads after a save.
  const coverageMsg = h("div", { class: "knowledge-msg knowledge-coverage-msg", role: "status" });
  const statusBox = h("div", { class: "knowledge-status" });
  /** @type {OrgCoverage["status"] | null} */
  let coverageStatus = null;

  async function refreshCoverage() {
    const forOrg = orgId();
    if (!forOrg) return;
    coverageBox.replaceChildren(h("p", { class: "muted-paragraph" }, "Loading…"));
    statusBox.replaceChildren();
    try {
      const c = await deps.getCoverage({ orgId: forOrg });
      if (forOrg !== orgId()) return;
      coverageStatus = c.status;
      uploadBtn.disabled = c.status === "archived";
      uploadBlocked.replaceChildren(
        c.status === "archived"
          ? "Uploads are blocked while this client is archived. Restore knowledge to upload again."
          : "",
      );
      renderCoverage(c);
      renderStatus(c);
    } catch {
      coverageBox.replaceChildren(
        h("p", { class: "auth-error" }, "Couldn't load what the agent knows."),
      );
    }
  }

  /**
   * One record of "What the agent knows": a pillar's form or a document.
   * @typedef {{ recordId?: string, kind?: IngestKind, title?: string, versions?: RecordVersion[],
   *   customTags?: Record<string, string[]> }} CoverageRecord
   */

  /**
   * History and Edit buttons for a record (when the server sent its id).
   * The toggled panel opens in a full-width row under it.
   * @param {CoverageRecord} rec
   * @param {number} cols columns in the table, for the panel row's colspan
   * @returns {HTMLElement | null}
   */
  function recordActions(rec, cols) {
    if (!rec.recordId && !rec.versions?.length) return null;
    /** @type {HTMLElement | null} */
    let panelRow = null;
    /** @type {string | null} */
    let open = null;
    const historyBtn = h(
      "button",
      { class: "btn ghost sm knowledge-history-btn", type: "button", "aria-expanded": "false" },
      "History",
    );
    const editBtn =
      // A document's title and tags can be edited. A form's title comes from
      // the form, so a form is editable only when the server sent its tag
      // values (otherwise saving could not keep the ones not shown).
      deps.isAdmin &&
      rec.recordId &&
      deps.updateDocument &&
      (rec.kind === "document" || rec.customTags)
        ? h("button", { class: "btn ghost sm knowledge-edit-btn", type: "button" }, "Edit")
        : null;
    /**
     * @param {"history" | "edit"} which
     * @param {HTMLElement} btn
     */
    const toggle = (which, btn) => {
      const row = btn.closest("tr");
      if (!row) return;
      panelRow?.remove();
      panelRow = null;
      historyBtn.setAttribute("aria-expanded", "false");
      if (open === which) {
        open = null;
        return;
      }
      open = which;
      const cell = h("td", { colspan: String(cols) });
      panelRow = h("tr", { class: "knowledge-record-panel" }, [cell]);
      row.after(panelRow);
      if (which === "history") {
        historyBtn.setAttribute("aria-expanded", "true");
        void fillHistory(cell, rec);
      } else {
        void fillEdit(cell, rec, () => {
          panelRow?.remove();
          panelRow = null;
          open = null;
        });
      }
    };
    historyBtn.addEventListener("click", () => toggle("history", historyBtn));
    editBtn?.addEventListener("click", () => toggle("edit", editBtn));
    return h("div", { class: "row knowledge-record-actions" }, [historyBtn, editBtn]);
  }

  /**
   * Every version of a record, newest first: from listVersions when available,
   * otherwise (or if that fails) the versions the coverage call sent.
   * @param {HTMLElement} cell
   * @param {CoverageRecord} rec
   */
  async function fillHistory(cell, rec) {
    cell.replaceChildren(h("p", { class: "muted-paragraph" }, "Loading history…"));
    /** @type {RecordVersion[] | undefined} */
    let versions = rec.versions;
    if (rec.recordId && deps.listVersions) {
      try {
        versions = await deps.listVersions({ recordId: rec.recordId });
      } catch {
        if (!versions?.length) {
          cell.replaceChildren(h("p", { class: "auth-error" }, "Couldn't load the history."));
          return;
        }
      }
    }
    cell.replaceChildren(versionsTable(versions ?? [], h));
  }

  /**
   * Admins: edit a record's title and its custom tag values (contract section 4).
   * @param {HTMLElement} cell
   * @param {CoverageRecord} rec
   * @param {() => void} close
   */
  async function fillEdit(cell, rec, close) {
    const recordId = /** @type {string} */ (rec.recordId);
    /** @type {KnowledgeTag[]} */
    let custom = [];
    if (deps.listTags) {
      cell.replaceChildren(h("p", { class: "muted-paragraph" }, "Loading tags…"));
      try {
        custom = (await deps.listTags()).filter((t) => !t.builtIn && t.status === "active");
      } catch {
        cell.replaceChildren(h("p", { class: "auth-error" }, "Couldn't load the tag library."));
        return;
      }
    }
    const title = /** @type {HTMLInputElement} */ (
      h("input", {
        type: "text",
        class: "knowledge-question knowledge-edit-title",
        maxlength: String(MAX_TITLE),
        "aria-label": "Title",
      })
    );
    title.value = rec.title ?? "";
    const isDoc = rec.kind === "document";
    const tagInputs = custom.map((t) => {
      const input = /** @type {HTMLInputElement} */ (
        h("input", {
          type: "text",
          class: "knowledge-question knowledge-edit-tag",
          "data-tag": t.name,
          "aria-label": t.name,
          placeholder: "Values, separated by commas",
        })
      );
      input.value = (rec.customTags?.[t.name] ?? []).join(", ");
      return { tag: t, input };
    });
    const save = /** @type {HTMLButtonElement} */ (
      h("button", { class: "btn sm", type: "button" }, "Save changes")
    );
    const cancel = h("button", { class: "btn secondary sm", type: "button" }, "Cancel");
    const out = h("div", { class: "knowledge-msg", role: "status" });
    const pending = pendingButton(save, "Saving…");
    cancel.addEventListener("click", close);
    save.addEventListener("click", async () => {
      /** @type {{ recordId: string, title?: string, customTags?: Record<string, string[]> }} */
      const input = { recordId };
      const t = title.value.trim();
      if (isDoc && t !== (rec.title ?? "")) {
        const problem = titleProblem(t);
        if (problem) {
          out.replaceChildren(h("div", { class: "auth-error" }, problem));
          return;
        }
        input.title = t;
      }
      // Tag values go only when one changed. Values of tags not shown here
      // (retired ones) are sent back unchanged, so saving never drops them.
      const changed = tagInputs.some(
        ({ tag, input: el }) =>
          parseTagValues(el.value).join("\u0000") !==
          (rec.customTags?.[tag.name] ?? []).join("\u0000"),
      );
      if (changed) {
        /** @type {Record<string, string[]>} */
        const customTags = { ...(rec.customTags ?? {}) };
        for (const { tag, input: el } of tagInputs) customTags[tag.name] = parseTagValues(el.value);
        input.customTags = customTags;
      }
      if (!input.title && !input.customTags) {
        out.replaceChildren(h("div", { class: "knowledge-hint" }, "Nothing has changed."));
        return;
      }
      pending.start();
      try {
        await /** @type {NonNullable<KnowledgeAdminDeps["updateDocument"]>} */ (
          deps.updateDocument
        )(input);
        pending.stop();
        coverageMsg.replaceChildren(
          h(
            "div",
            { class: "knowledge-ok" },
            `Saved ${input.title ? `"${input.title}"` : "the record"}. The agent uses the new title and tags from now on.`,
          ),
        );
        toast("success", "Record updated.");
        void refreshCoverage();
      } catch (err) {
        pending.stop();
        out.replaceChildren(
          h(
            "div",
            { class: "auth-error" },
            (err && /** @type {*} */ (err).message) || "Couldn't save the changes.",
          ),
        );
      }
    });
    cell.replaceChildren(
      h("div", { class: "knowledge-edit-form" }, [
        isDoc
          ? h("label", { class: "settings-form-label" }, ["Title", title])
          : h(
              "p",
              { class: "knowledge-hint" },
              "A form's title comes from the form. Re-upload the form to change it.",
            ),
        ...(tagInputs.length
          ? tagInputs.map(({ tag, input }) =>
              h("label", { class: "settings-form-label", title: tag.description }, [
                tag.name,
                input,
              ]),
            )
          : [
              h(
                "p",
                { class: "knowledge-hint" },
                "No custom tags are active. Add them in the tag library to set values here.",
              ),
            ]),
        h("div", { class: "row" }, [save, cancel]),
        out,
      ]),
    );
  }

  /** @param {OrgCoverage} c */
  function renderCoverage(c) {
    const documents = c.documents ?? [];
    if (c.status === "none" && !documents.length) {
      coverageBox.replaceChildren(
        h(
          "p",
          { class: "muted-paragraph" },
          isInternal()
            ? "Nothing uploaded to the internal workspace yet."
            : "Nothing uploaded yet. The agent will tell this client there's no delivered material.",
        ),
      );
      return;
    }
    const byPillar = new Map(c.pillars.map((p) => [p.pillar, p]));
    const keys = [
      ...(byPillar.has("review") ? ["review"] : []),
      "1",
      "2",
      "3",
      "4",
      "5",
      "6",
      "7",
      "8",
      "9",
      "10",
    ];
    const hasActions =
      c.pillars.some((p) => p.recordId || p.versions?.length) || documents.length > 0;
    const pillarHead = ["Pillar", "Session", "Session date", "From file", "Uploaded"];
    if (hasActions) pillarHead.push("");
    /** @type {HTMLElement[]} */
    const parts = [
      h("table", { class: "knowledge-table knowledge-pillars" }, [
        h(
          "thead",
          {},
          h(
            "tr",
            {},
            pillarHead.map((t) => h("th", {}, t)),
          ),
        ),
        h(
          "tbody",
          {},
          keys.map((k) => {
            const p = byPillar.get(k);
            if (!p) {
              return h("tr", { class: "is-empty" }, [
                h("td", {}, pillarLabel(k)),
                h("td", { colspan: String(pillarHead.length - 1) }, "Not covered yet"),
              ]);
            }
            return h("tr", { class: p.status === "archived" ? "is-replaced" : "" }, [
              h("td", {}, p.pillarName ? `${pillarLabel(k)}: ${p.pillarName}` : pillarLabel(k)),
              h("td", {}, p.sessionName || "—"),
              h("td", {}, p.sessionDate || "—"),
              h("td", {}, p.sourceFileName || "—"),
              h("td", {}, p.uploadedAt ? when(p.uploadedAt) : "—"),
              hasActions
                ? h(
                    "td",
                    {},
                    recordActions(
                      { ...p, kind: "session_form", title: p.title ?? p.sessionName },
                      6,
                    ),
                  )
                : null,
            ]);
          }),
        ),
      ]),
    ];
    if (documents.length) {
      parts.push(
        h("h4", { class: "knowledge-subhead" }, "Documents"),
        h("table", { class: "knowledge-table knowledge-documents" }, [
          h(
            "thead",
            {},
            h(
              "tr",
              {},
              ["Title", "Pillar", "From file", "Uploaded", ""].map((t) => h("th", {}, t)),
            ),
          ),
          h(
            "tbody",
            {},
            documents.map((d) =>
              h(
                "tr",
                { class: d.status === "archived" ? "is-replaced" : "", "data-record": d.recordId },
                [
                  h("td", {}, d.title || "—"),
                  h("td", {}, d.pillar ? pillarLabel(d.pillar) : "—"),
                  h("td", {}, d.sourceFileName || "—"),
                  h("td", {}, d.uploadedAt ? when(d.uploadedAt) : "—"),
                  h("td", {}, recordActions(d, 5)),
                ],
              ),
            ),
          ),
        ]),
      );
    }
    coverageBox.replaceChildren(...parts);
  }

  /** @param {OrgCoverage} c */
  function renderStatus(c) {
    statusBox.replaceChildren();
    if (c.status === "none") return;
    const name = select.selectedOptions[0]?.textContent ?? "this client";
    const archived = c.status === "archived";
    if (archived) {
      statusBox.appendChild(
        h(
          "div",
          { class: "knowledge-archived" },
          `Archived. ${name}'s agent answers nothing until this is restored, and new uploads are blocked.`,
        ),
      );
    }
    if (isInternal()) {
      // Not an org: archive / restore applies to client engagements only.
      return;
    }
    if (!deps.isAdmin) {
      statusBox.appendChild(
        h(
          "p",
          { class: "knowledge-hint" },
          "Only an admin can archive or restore a client's knowledge.",
        ),
      );
      return;
    }
    const action = /** @type {HTMLButtonElement} */ (
      h(
        "button",
        { class: "btn secondary sm" },
        archived ? "Restore knowledge" : "Archive knowledge",
      )
    );
    const row = h("div", { class: "row" }, [action]);
    statusBox.appendChild(row);
    const run = async () => {
      const pending = pendingButton(action, archived ? "Restoring…" : "Archiving…");
      pending.start();
      try {
        await deps.setStatus({ orgId: orgId(), status: archived ? "current" : "archived" });
      } catch (err) {
        statusBox.appendChild(
          h(
            "div",
            { class: "auth-error" },
            (err && /** @type {*} */ (err).message) || "That didn't work.",
          ),
        );
        pending.stop();
        return;
      }
      uploadMsg.replaceChildren();
      void refreshAll();
    };
    if (archived) {
      action.addEventListener("click", () => void run());
      return;
    }
    // Archiving switches the agent off for the client: confirm in place first.
    action.addEventListener("click", () => {
      const confirmBtn = /** @type {HTMLButtonElement} */ (
        h("button", { class: "btn ghost danger sm" }, "Confirm archive")
      );
      const cancelBtn = h("button", { class: "btn secondary sm" }, "Cancel");
      confirmBtn.addEventListener("click", () => {
        row.replaceChildren(action);
        void run();
      });
      cancelBtn.addEventListener("click", () => row.replaceChildren(action));
      row.replaceChildren(
        h(
          "span",
          { class: "knowledge-hint" },
          `Switch off ${name}'s agent? It can be restored later.`,
        ),
        confirmBtn,
        cancelBtn,
      );
    });
  }

  /** Coverage first: the upload log labels live forms "Archived" when the client is archived. */
  async function refreshAll() {
    await refreshCoverage();
    await refreshLog();
  }

  async function refreshLog() {
    const forOrg = orgId();
    if (!forOrg) return;
    const all = logScope.value === "all";
    if (logPoll) clearTimeout(logPoll);
    logPoll = null;
    if (!log.querySelector("table")) {
      log.replaceChildren(h("p", { class: "muted-paragraph" }, "Loading uploads…"));
    }
    try {
      const rows = await deps.listUploads(all ? {} : { orgId: forOrg });
      if (forOrg !== orgId() || all !== (logScope.value === "all")) return; // changed while loading
      if (!rows.length) {
        log.replaceChildren(
          h(
            "p",
            { class: "muted-paragraph" },
            all ? "No uploads yet." : "No uploads for this client yet.",
          ),
        );
        return;
      }
      const states = uploadStates(rows, !all && coverageStatus === "archived");
      const head = all
        ? ["File", "Client", "Pillar", "Session date", "Status", "Uploaded"]
        : ["File", "Pillar", "Session date", "Status", "Uploaded"];
      log.replaceChildren(
        h("table", { class: "knowledge-table" }, [
          h(
            "thead",
            {},
            h(
              "tr",
              {},
              head.map((t) => h("th", {}, t)),
            ),
          ),
          h(
            "tbody",
            {},
            rows.map((r, i) =>
              h("tr", { class: states[i] === "replaced" ? "is-replaced" : "" }, [
                h(
                  "td",
                  {},
                  (r.kind === "document" || r.kind === "playbook") && r.title
                    ? `${r.title} (${r.fileName})`
                    : r.fileName,
                ),
                all ? h("td", {}, r.clientName || "—") : null,
                h("td", {}, r.pillar ? pillarLabel(r.pillar) : "—"),
                h("td", {}, r.sessionDate ?? "—"),
                h("td", {}, [
                  h("span", { class: `badge ${STATE_BADGE[states[i]]}` }, STATE_LABEL[states[i]]),
                  states[i] === "failed" && r.error
                    ? h("div", { class: "knowledge-error" }, r.error)
                    : null,
                ]),
                h("td", {}, when(r.startedAt)),
              ]),
            ),
          ),
        ]),
      );
      // Anything still processing (here or on another staff member's screen):
      // look again shortly, so the history settles on its own.
      if (rows.some((r) => r.status === "processing")) {
        logPoll = setTimeout(() => void refreshLog(), 5000);
      }
    } catch {
      log.replaceChildren(h("p", { class: "auth-error" }, "Couldn't load the upload log."));
    }
  }
  logScope.addEventListener("change", () => void refreshLog());

  // ── Upload jobs ──────────────────────────────────────────────────────
  // Uploads run in the background, one at a time, in the order chosen. Staff
  // can carry on (another client, another tab of the app) while a form is
  // read and tagged; the jobs list shows each one's progress and a toast says
  // when each is live or failed. One at a time, so two forms for the same
  // pillar never race.
  /**
   * @typedef {{ id: number, orgId: string, name: string, fileName: string, fileBase64: string,
   *   kind: IngestKind, title?: string, pillar?: string,
   *   status: "queued" | "processing" | "live" | "failed" | "cancelled",
   *   started?: number, finished?: number, message?: string }} Job
   */
  /** @type {Job[]} */
  const jobs = [];
  let nextJobId = 1;
  let draining = false;
  /** @type {ReturnType<typeof setInterval> | null} */
  let ticker = null;
  const queueLine = h("div", { class: "knowledge-hint knowledge-queue", role: "status" });

  const JOB_BADGE = {
    queued: "",
    processing: "amber",
    live: "green",
    failed: "red",
    cancelled: "",
  };
  const JOB_LABEL = {
    queued: "Queued",
    processing: "Processing",
    live: "Live",
    failed: "Failed",
    cancelled: "Cancelled",
  };

  /** @param {number} ms */
  const secs = (ms) => `${Math.max(0, Math.round(ms / 1000))}s`;
  /** @param {Job} j */
  const jobLabel = (j) =>
    j.kind === "document"
      ? `"${j.title}" (${j.fileName})`
      : j.kind === "playbook"
        ? `Playbook (${j.fileName})`
        : j.fileName;

  function renderQueue() {
    const current = jobs.find((j) => j.status === "processing");
    const waiting = jobs.filter((j) => j.status === "queued").length;
    if (!current) {
      queueLine.replaceChildren();
      return;
    }
    queueLine.replaceChildren(
      `Processing ${jobLabel(current)} for ${current.name} in the background.` +
        (waiting ? ` ${waiting} more waiting.` : ""),
    );
  }

  function renderJobs() {
    renderQueue();
    if (!jobs.length) {
      jobsBox.replaceChildren(
        h("p", { class: "muted-paragraph" }, "No uploads started in this session."),
      );
      return;
    }
    const now = Date.now();
    const finished = jobs.some((j) => ["live", "failed", "cancelled"].includes(j.status));
    const kids = /** @type {Node[]} */ (
      [
        h("table", { class: "knowledge-table" }, [
          h(
            "thead",
            {},
            h(
              "tr",
              {},
              ["File", "Client", "Status", "Time", ""].map((t) => h("th", {}, t)),
            ),
          ),
          h(
            "tbody",
            {},
            jobs.map((j) => {
              const time =
                j.status === "processing" && j.started
                  ? secs(now - j.started)
                  : j.started && j.finished
                    ? secs(j.finished - j.started)
                    : "—";
              /** @type {HTMLButtonElement | null} */
              let action = null;
              if (j.status === "queued") {
                action = /** @type {HTMLButtonElement} */ (
                  h("button", { class: "btn ghost sm" }, "Cancel")
                );
                action.addEventListener("click", () => {
                  j.status = "cancelled";
                  renderJobs();
                });
              } else if (j.status === "failed" && j.fileBase64) {
                action = /** @type {HTMLButtonElement} */ (
                  h("button", { class: "btn secondary sm" }, "Retry")
                );
                action.addEventListener("click", () => {
                  j.status = "queued";
                  j.message = undefined;
                  j.started = j.finished = undefined;
                  renderJobs();
                  void drain();
                });
              }
              return h("tr", { "data-job": String(j.id) }, [
                h("td", {}, jobLabel(j)),
                h("td", {}, j.name),
                h("td", {}, [
                  h("span", { class: `badge ${JOB_BADGE[j.status]}` }, JOB_LABEL[j.status]),
                  j.message
                    ? h(
                        "div",
                        { class: j.status === "failed" ? "knowledge-error" : "knowledge-hint" },
                        j.message,
                      )
                    : null,
                ]),
                h("td", {}, time),
                h("td", {}, action),
              ]);
            }),
          ),
        ]),
        finished
          ? (() => {
              const clear = /** @type {HTMLButtonElement} */ (
                h("button", { class: "btn ghost sm" }, "Clear finished")
              );
              clear.addEventListener("click", () => {
                for (let i = jobs.length - 1; i >= 0; i--) {
                  if (["live", "failed", "cancelled"].includes(jobs[i].status)) jobs.splice(i, 1);
                }
                renderJobs();
              });
              return h("div", { class: "row" }, [clear]);
            })()
          : null,
      ].filter(Boolean)
    );
    jobsBox.replaceChildren(...kids);
  }

  /** @param {string} level @param {string} message */
  const toast = (level, message) =>
    (deps.notify ?? defaultNotify)(/** @type {*} */ (level), message);

  /**
   * Errors that say nothing about the upload itself (timeouts, gateway
   * errors), as opposed to the server refusing the file.
   * @param {unknown} err
   */
  function isTransportError(err) {
    const code = String((err && /** @type {*} */ (err).code) || "");
    // The live 60s cut-off surfaced as "unknown"; refusals carry their own codes.
    return /(internal|unknown|deadline-exceeded|unavailable)$/.test(code);
  }

  /**
   * Wait for the server's upload log to settle this job's file: the newest
   * row for the same client and file name started since the job did.
   * @param {{ orgId: string, fileName: string, started?: number }} job
   * @returns {Promise<UploadRow | null>}
   */
  async function reconcile(job) {
    const since = (job.started ?? Date.now()) - 15_000;
    const deadline = Date.now() + RECONCILE_MS;
    while (Date.now() < deadline) {
      try {
        const rows = await deps.listUploads({ orgId: job.orgId });
        const row = rows.find(
          (r) => r.fileName === job.fileName && Date.parse(r.startedAt) >= since,
        );
        if (row && row.status !== "processing") return row;
      } catch {
        // keep waiting; a failed read is not an answer
      }
      await new Promise((res) => setTimeout(res, RECONCILE_POLL_MS));
    }
    return null;
  }

  async function drain() {
    if (draining) return;
    draining = true;
    ticker ??= setInterval(renderJobs, 1000);
    try {
      for (;;) {
        const job = jobs.find((j) => j.status === "queued");
        if (!job) break;
        job.status = "processing";
        job.started = Date.now();
        renderJobs();
        if (job.orgId === orgId()) void refreshLog();
        try {
          const r = await deps.ingest(
            job.kind === "playbook"
              ? {
                  orgId: job.orgId,
                  fileName: job.fileName,
                  fileBase64: job.fileBase64,
                  kind: "playbook",
                }
              : job.kind === "document"
                ? {
                    orgId: job.orgId,
                    fileName: job.fileName,
                    fileBase64: job.fileBase64,
                    kind: "document",
                    title: job.title,
                    ...(job.pillar ? { pillar: job.pillar } : {}),
                  }
                : { orgId: job.orgId, fileName: job.fileName, fileBase64: job.fileBase64 },
          );
          const text =
            job.kind === "playbook"
              ? `Playbook "${job.fileName}" is now live for ${job.name}` +
                (r.replacedChunks
                  ? " (it replaced the earlier playbook, which is kept in History)."
                  : ".")
              : job.kind === "document"
                ? `Document "${job.title}" is now live for ${job.name}` +
                  (r.replacedChunks
                    ? " (it replaced the earlier version, which is kept in History)."
                    : ".")
                : `${pillarLabel(r.pillar ?? "")} form from ${r.sessionDate ?? "an unknown date"} is now live for ${job.name}` +
                  (r.replacedChunks ? " (it replaced the previous one)." : ".");
          job.status = "live";
          job.message = text;
          job.fileBase64 = ""; // done with it; frees memory
          toast("success", text);
          if (job.orgId === orgId()) {
            uploadMsg.replaceChildren(h("div", { class: "knowledge-ok" }, text));
          }
        } catch (err) {
          // A long upload outlives Hosting's 60s request limit: the browser
          // gets an error while the server carries on and finishes (live
          // check, 11 Dec 2026). Before calling it failed, ask the server's
          // upload log what really happened to this file.
          const settled = isTransportError(err) ? await reconcile(job) : null;
          if (settled && settled.status === "succeeded") {
            const text = `${jobLabel(job)} is now live for ${job.name}.`;
            job.status = "live";
            job.message = text;
            job.fileBase64 = "";
            toast("success", text);
            if (job.orgId === orgId()) {
              uploadMsg.replaceChildren(h("div", { class: "knowledge-ok" }, text));
            }
          } else {
            const reason =
              (settled && settled.status === "failed" && settled.error) ||
              (err && /** @type {*} */ (err).message) ||
              "Upload failed.";
            job.status = "failed";
            job.message = reason;
            toast("error", `${jobLabel(job)} for ${job.name} didn't upload: ${reason}`);
            if (job.orgId === orgId()) {
              uploadMsg.replaceChildren(h("div", { class: "auth-error" }, reason));
            }
          }
        }
        job.finished = Date.now();
        renderJobs();
        if (job.orgId === orgId()) void refreshAll();
      }
    } finally {
      draining = false;
      if (ticker) clearInterval(ticker);
      ticker = null;
      renderJobs();
    }
  }

  // Closing the tab drops forms not yet sent, so ask first while any are pending.
  window.addEventListener("beforeunload", (e) => {
    if (jobs.some((j) => j.status === "queued" || j.status === "processing")) e.preventDefault();
  });

  uploadBtn.addEventListener("click", async () => {
    const files = [...(fileInput.files ?? [])];
    if (isDocKind()) {
      await queueDocument(files[0]);
      return;
    }
    if (isPlaybookKind()) {
      await queuePlaybook(files[0]);
      return;
    }
    if (!files.length) {
      uploadMsg.replaceChildren(
        h("div", { class: "auth-error" }, checkFormFile(undefined) ?? "Choose a file."),
      );
      return;
    }
    const forOrg = orgId();
    const name = select.selectedOptions[0]?.textContent ?? "";
    /** @type {string[]} */
    const rejected = [];
    let added = 0;
    for (const file of files) {
      const problem = checkFormFile(file);
      if (problem) {
        rejected.push(`${file.name}: ${problem}`);
        continue;
      }
      jobs.push({
        id: nextJobId++,
        orgId: forOrg,
        name,
        fileName: file.name,
        fileBase64: toBase64(await file.arrayBuffer()),
        kind: "session_form",
        status: "queued",
      });
      added++;
    }
    fileInput.value = "";
    if (rejected.length && !added) {
      uploadMsg.replaceChildren(
        h(
          "div",
          { class: "auth-error" },
          files.length === 1 ? (checkFormFile(files[0]) ?? "") : rejected.join(" "),
        ),
      );
      return;
    }
    const what =
      added === 1
        ? `${jobs[jobs.length - 1].fileName} is uploading`
        : `${added} forms are uploading`;
    uploadMsg.replaceChildren(
      h(
        "div",
        { class: "knowledge-hint" },
        `${what} for ${name}. Each takes up to a minute; you can carry on and you'll get a notification when it's live.` +
          (rejected.length ? ` Skipped: ${rejected.join(" ")}` : ""),
      ),
    );
    renderJobs();
    void drain();
  });

  /**
   * "Other document": one file, a required title, an optional pillar.
   * @param {File | undefined} file
   */
  async function queueDocument(file) {
    const problem = checkDocumentFile(file) ?? titleProblem(docTitle.value);
    if (problem || !file) {
      uploadMsg.replaceChildren(h("div", { class: "auth-error" }, problem ?? "Choose a document."));
      return;
    }
    const name = select.selectedOptions[0]?.textContent ?? "";
    /** @type {Job} */
    const job = {
      id: nextJobId++,
      orgId: orgId(),
      name,
      fileName: file.name,
      fileBase64: toBase64(await file.arrayBuffer()),
      kind: "document",
      title: docTitle.value.trim(),
      status: "queued",
    };
    if (docPillar.value) job.pillar = docPillar.value;
    jobs.push(job);
    fileInput.value = "";
    docTitle.value = "";
    uploadMsg.replaceChildren(
      h(
        "div",
        { class: "knowledge-hint" },
        `"${job.title}" is uploading for ${name}. It takes up to a minute; you'll get a notification when it's live.`,
      ),
    );
    renderJobs();
    void drain();
  }

  /**
   * Client playbook: one file, split by pillar on the server.
   * @param {File | undefined} file
   */
  async function queuePlaybook(file) {
    const problem = checkDocumentFile(file);
    if (problem || !file) {
      uploadMsg.replaceChildren(h("div", { class: "auth-error" }, problem ?? "Choose a playbook."));
      return;
    }
    const name = select.selectedOptions[0]?.textContent ?? "";
    jobs.push({
      id: nextJobId++,
      orgId: orgId(),
      name,
      fileName: file.name,
      fileBase64: toBase64(await file.arrayBuffer()),
      kind: "playbook",
      status: "queued",
    });
    fileInput.value = "";
    uploadMsg.replaceChildren(
      h(
        "div",
        { class: "knowledge-hint" },
        `The playbook "${file.name}" is uploading for ${name}. Each pillar is read and tagged, which takes a few minutes; you'll get a notification when it's live.`,
      ),
    );
    renderJobs();
    void drain();
  }

  // ── Test question ────────────────────────────────────────────────────
  const question = /** @type {HTMLInputElement} */ (
    h("input", {
      type: "text",
      id: "knowledge-test-question",
      class: "knowledge-question",
      maxlength: "500",
      placeholder: "e.g. Who is our ideal customer now?",
      "aria-label": "Question",
    })
  );
  const askBtn = /** @type {HTMLButtonElement} */ (h("button", { class: "btn secondary" }, "Ask"));
  const askPending = pendingButton(askBtn, "Thinking…");
  const answerBox = h("div", { class: "knowledge-answer", "aria-live": "polite" });
  // Staff only (the server refuses it to anyone else): one question across
  // every client with live knowledge. Each point names its client.
  const allClients = /** @type {HTMLInputElement} */ (
    h("input", { type: "checkbox", id: "knowledge-all-clients" })
  );
  allClients.addEventListener("change", () => {
    question.placeholder = allClients.checked
      ? "e.g. Which clients target founder-led businesses?"
      : "e.g. Who is our ideal customer now?";
    answerBox.replaceChildren();
  });

  /** @param {AskResult & { scope?: "client" | "all" }} r */
  function renderAnswer(r) {
    answerBox.replaceChildren(...answerNodes(r, r.scope ?? "client", h));
  }

  async function runAsk() {
    const q = question.value.trim();
    if (!q) return;
    askPending.start();
    answerBox.replaceChildren();
    try {
      const all = allClients.checked;
      const r = await deps.ask(
        all ? { scope: "all", question: q } : { orgId: orgId(), question: q },
      );
      renderAnswer({ ...r, scope: all ? "all" : "client" });
    } catch (err) {
      answerBox.replaceChildren(
        h(
          "div",
          { class: "auth-error" },
          (err && /** @type {*} */ (err).message) || "The agent couldn't answer.",
        ),
      );
    } finally {
      askPending.stop();
    }
  }
  askBtn.addEventListener("click", () => void runAsk());
  question.addEventListener("keydown", (e) => {
    if (/** @type {KeyboardEvent} */ (e).key === "Enter") void runAsk();
  });

  select.addEventListener("change", () => {
    coverageMsg.replaceChildren();
    uploadMsg.replaceChildren();
    answerBox.replaceChildren();
    void refreshAll();
  });

  const empty = h("p", { class: "muted-paragraph" }, "Create an organisation first.");
  const body = h("div", {}, [
    h("div", { class: "knowledge-field" }, [
      h("label", { class: "settings-form-label", for: "knowledge-client" }, "Client"),
      select,
    ]),
    h("h3", {}, "Upload"),
    h(
      "div",
      { class: "knowledge-kind", role: "radiogroup", "aria-label": "What are you uploading?" },
      [
        h("span", { class: "settings-form-label" }, "What are you uploading?"),
        h("label", { for: "knowledge-kind-form" }, [kindForm, " Session Capture Form"]),
        h("label", { for: "knowledge-kind-doc" }, [kindDoc, " Other document"]),
        h("label", { for: "knowledge-kind-playbook" }, [kindPlaybook, " Client playbook"]),
      ],
    ),
    docFields,
    h("div", { class: "row" }, [fileInput, uploadBtn]),
    kindHint,
    uploadBlocked,
    queueLine,
    uploadMsg,
    h("h3", {}, "Upload jobs"),
    jobsBox,
    h("h3", {}, "What the agent knows"),
    coverageBox,
    coverageMsg,
    statusBox,
    h("div", { class: "row knowledge-log-head" }, [h("h3", {}, "Upload history"), logScope]),
    log,
    h("h3", {}, "Test the agent"),
    h("div", { class: "row" }, [question, askBtn]),
    h("label", { class: "knowledge-scope", for: "knowledge-all-clients" }, [
      allClients,
      " Ask across all clients (staff only; each point names its client)",
    ]),
    answerBox,
  ]);

  /**
   * Refresh the client list and follow the org open in the top bar, without
   * rebuilding the panel. Uploads keep running for the client they were started for.
   * @param {{ orgs: OrgOption[], activeOrgId?: string | null }} next
   */
  root.update = (next) => {
    if (!next.orgs.length) {
      card.replaceChildren(empty);
      return;
    }
    if (!card.contains(body)) card.replaceChildren(body);

    const prev = select.value;
    // Staff only: the internal workspace is offered after the real clients.
    const options = withInternal(next.orgs);
    const ids = options.map((o) => o.id).join("|");
    if (ids !== [...select.options].map((o) => o.value).join("|")) {
      select.replaceChildren(...options.map((o) => h("option", { value: o.id }, o.name)));
    } else {
      options.forEach((o, i) => {
        if (select.options[i].textContent !== o.name) select.options[i].textContent = o.name;
      });
    }

    const activeChanged = next.activeOrgId !== lastActive;
    lastActive = next.activeOrgId;
    let want = prev;
    if (activeChanged && next.activeOrgId && next.orgs.some((o) => o.id === next.activeOrgId)) {
      want = next.activeOrgId;
    }
    if (!options.some((o) => o.id === want)) want = next.orgs[0].id;
    select.value = want;
    if (want !== prev) {
      coverageMsg.replaceChildren();
      uploadMsg.replaceChildren();
      answerBox.replaceChildren();
      void refreshAll();
    }
  };

  // Focus survives a re-render: re-attaching the panel drops focus to <body>,
  // which would throw staff out of the question box mid-typing. Remember the
  // last control focused here; forget it when the user moves focus elsewhere.
  /** @type {HTMLElement | null} */
  let lastFocus = null;
  root.addEventListener("focusin", (e) => {
    lastFocus = /** @type {HTMLElement} */ (e.target);
  });
  root.addEventListener("focusout", (e) => {
    const to = /** @type {FocusEvent} */ (e).relatedTarget;
    if (to && !root.contains(/** @type {Node} */ (to))) lastFocus = null;
  });
  root.restoreFocus = () => {
    const active = document.activeElement;
    if (lastFocus && root.contains(lastFocus) && (!active || active === document.body)) {
      lastFocus.focus({ preventScroll: true });
    }
  };

  renderJobs();
  root.update({ orgs: deps.orgs, activeOrgId: deps.activeOrgId });
  return root;
}
