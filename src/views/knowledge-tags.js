// src/views/knowledge-tags.js
// @ts-check
// Client Knowledge Agent: the tag library, a staff-only part of the Admin
// page's agent section (VITE_KNOWLEDGE_ADMIN=1 builds only).
//
// 27 Oct call: admins add tags themselves (a name and a description) without
// a developer. The 36 built-in tags come from code and are read-only; custom
// tags can be added, edited, retired and reactivated by admins. Staff see the
// list read-only. The server (knowledgeAdmin listTags / upsertTag /
// setTagStatus) enforces the same rule: writes need role admin.
import { h as defaultH } from "../ui/dom.js";
import { pendingButton } from "../ui/pending-button.js";

export const TAG_NAME_MAX = 60;
export const TAG_DESCRIPTION_MAX = 400;

/**
 * @typedef {import("../cloud/knowledge.js").KnowledgeTag} KnowledgeTag
 * @typedef {{
 *   listTags: () => Promise<KnowledgeTag[]>,
 *   upsertTag: (input: { id?: string, name: string, description: string }) => Promise<KnowledgeTag>,
 *   setTagStatus: (input: { id: string, status: "active" | "retired" }) => Promise<KnowledgeTag>,
 *   isAdmin?: boolean,
 *   h?: typeof defaultH,
 * }} TagLibraryDeps
 * @typedef {HTMLElement & { refresh: () => Promise<void> }} TagLibrary
 */

/**
 * A problem with a tag's name or description, or null. Mirrors the server.
 * @param {string} name
 * @param {string} description
 * @param {KnowledgeTag[]} [existing] tags already held, to catch duplicate names
 * @param {string} [selfId] the tag being edited (its own name is not a duplicate)
 * @returns {string | null}
 */
export function tagProblem(name, description, existing = [], selfId) {
  const n = name.trim();
  const d = description.trim();
  if (!n) return "Give the tag a name.";
  if (n.length > TAG_NAME_MAX) return `Keep the name to ${TAG_NAME_MAX} characters.`;
  if (!d) return "Describe what the tag should pick out. The AI uses this description.";
  if (d.length > TAG_DESCRIPTION_MAX)
    return `Keep the description to ${TAG_DESCRIPTION_MAX} characters.`;
  const clash = existing.find((t) => t.id !== selfId && t.name.toLowerCase() === n.toLowerCase());
  if (clash) return `There is already a tag called "${clash.name}".`;
  return null;
}

/**
 * Custom tags first (active, then retired), then built-in, each by name.
 * @param {KnowledgeTag[]} tags
 * @returns {KnowledgeTag[]}
 */
export function sortTags(tags) {
  const rank = (/** @type {KnowledgeTag} */ t) => (t.builtIn ? 2 : t.status === "retired" ? 1 : 0);
  return [...tags].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
}

/**
 * @param {TagLibraryDeps} deps
 * @returns {TagLibrary}
 */
export function createTagLibrary(deps) {
  const h = deps.h ?? defaultH;
  const isAdmin = !!deps.isAdmin;
  const root = /** @type {TagLibrary} */ (
    h("section", { class: "knowledge-admin knowledge-tags card" })
  );
  const msg = h("div", { class: "knowledge-msg", role: "status" });
  const list = h("div", { class: "knowledge-tag-list" });
  /** @type {KnowledgeTag[]} */
  let tags = [];

  /** @param {unknown} err @param {string} fallback */
  const reason = (err, fallback) => (err && /** @type {*} */ (err).message) || fallback;

  /**
   * The add / edit form. On save it calls upsertTag and reloads the list.
   * @param {KnowledgeTag | null} tag null to add a new tag
   * @param {() => void} onCancel
   */
  function tagForm(tag, onCancel) {
    const name = /** @type {HTMLInputElement} */ (
      h("input", {
        type: "text",
        class: "knowledge-question knowledge-tag-name",
        maxlength: String(TAG_NAME_MAX),
        placeholder: "e.g. Funding stage",
        "aria-label": "Tag name",
      })
    );
    const description = /** @type {HTMLTextAreaElement} */ (
      h("textarea", {
        class: "knowledge-question knowledge-tag-description",
        rows: "2",
        maxlength: String(TAG_DESCRIPTION_MAX),
        placeholder: "e.g. The client's current funding round or investor stage, such as Series A.",
        "aria-label": "Tag description",
      })
    );
    name.value = tag?.name ?? "";
    description.value = tag?.description ?? "";
    const save = /** @type {HTMLButtonElement} */ (
      h("button", { class: "btn sm", type: "button" }, tag ? "Save tag" : "Add tag")
    );
    const cancel = h("button", { class: "btn secondary sm", type: "button" }, "Cancel");
    const formMsg = h("div", { class: "knowledge-msg", role: "status" });
    const pending = pendingButton(save, "Saving…");
    cancel.addEventListener("click", onCancel);
    save.addEventListener("click", async () => {
      const problem = tagProblem(name.value, description.value, tags, tag?.id);
      if (problem) {
        formMsg.replaceChildren(h("div", { class: "auth-error" }, problem));
        return;
      }
      pending.start();
      try {
        const saved = await deps.upsertTag({
          ...(tag ? { id: tag.id } : {}),
          name: name.value.trim(),
          description: description.value.trim(),
        });
        msg.replaceChildren(
          h(
            "div",
            { class: "knowledge-ok" },
            tag
              ? `Saved "${saved?.name ?? name.value.trim()}".`
              : `Added "${saved?.name ?? name.value.trim()}". It applies to uploads and edits from now on.`,
          ),
        );
        await refresh();
      } catch (err) {
        pending.stop();
        formMsg.replaceChildren(
          h("div", { class: "auth-error" }, reason(err, "Couldn't save the tag.")),
        );
      }
    });
    return h("div", { class: "knowledge-tag-form" }, [
      h("label", { class: "settings-form-label" }, ["Name", name]),
      h("label", { class: "settings-form-label" }, ["Description", description]),
      h("div", { class: "row" }, [save, cancel]),
      formMsg,
    ]);
  }

  const addSlot = h("div", { class: "knowledge-tag-add" });
  function showAddButton() {
    if (!isAdmin) {
      addSlot.replaceChildren(
        h("p", { class: "knowledge-hint" }, "Only an admin can add, edit or retire tags."),
      );
      return;
    }
    const add = h("button", { class: "btn secondary sm", type: "button" }, "Add a tag");
    add.addEventListener("click", () => {
      msg.replaceChildren();
      addSlot.replaceChildren(tagForm(null, showAddButton));
    });
    addSlot.replaceChildren(add);
  }

  /** @param {KnowledgeTag} t */
  function actionsFor(t) {
    if (!isAdmin || t.builtIn) return null;
    const edit = h("button", { class: "btn ghost sm", type: "button" }, "Edit");
    const retiring = t.status !== "retired";
    const toggle = /** @type {HTMLButtonElement} */ (
      h("button", { class: "btn ghost sm", type: "button" }, retiring ? "Retire" : "Reactivate")
    );
    edit.addEventListener("click", () => {
      msg.replaceChildren();
      const row = edit.closest("tr");
      if (!row) return;
      const formRow = h("tr", { class: "knowledge-tag-edit-row" }, [
        h(
          "td",
          { colspan: "5" },
          tagForm(t, () => void render()),
        ),
      ]);
      row.replaceWith(formRow);
    });
    toggle.addEventListener("click", async () => {
      const pending = pendingButton(toggle, retiring ? "Retiring…" : "Reactivating…");
      pending.start();
      try {
        await deps.setTagStatus({ id: t.id, status: retiring ? "retired" : "active" });
        msg.replaceChildren(
          h(
            "div",
            { class: "knowledge-ok" },
            retiring
              ? `Retired "${t.name}". New uploads won't use it.`
              : `Reactivated "${t.name}".`,
          ),
        );
        await refresh();
      } catch (err) {
        pending.stop();
        msg.replaceChildren(
          h("div", { class: "auth-error" }, reason(err, "Couldn't change the tag.")),
        );
      }
    });
    return h("div", { class: "row knowledge-tag-actions" }, [edit, toggle]);
  }

  function render() {
    if (!tags.length) {
      list.replaceChildren(h("p", { class: "muted-paragraph" }, "No tags yet."));
      return;
    }
    const custom = tags.filter((t) => !t.builtIn).length;
    list.replaceChildren(
      h(
        "p",
        { class: "knowledge-hint" },
        `${tags.length - custom} built-in tags (read-only) and ${custom} custom tag${custom === 1 ? "" : "s"}.`,
      ),
      h("div", { class: "usage-table-wrap" }, [
        h("table", { class: "knowledge-table" }, [
          h(
            "thead",
            {},
            h(
              "tr",
              {},
              ["Tag", "What it picks out", "Type", "Status", ""].map((t) => h("th", {}, t)),
            ),
          ),
          h(
            "tbody",
            {},
            sortTags(tags).map((t) =>
              h("tr", { class: t.status === "retired" ? "is-replaced" : "", "data-tag": t.id }, [
                h("td", {}, t.name),
                h("td", {}, t.description),
                h("td", {}, t.builtIn ? "Built-in" : "Custom"),
                h("td", {}, [
                  h(
                    "span",
                    { class: `badge ${t.status === "retired" ? "" : "green"}` },
                    t.status === "retired" ? "Retired" : "Active",
                  ),
                ]),
                h("td", {}, actionsFor(t)),
              ]),
            ),
          ),
        ]),
      ]),
    );
  }

  async function refresh() {
    if (!list.querySelector("table")) {
      list.replaceChildren(h("p", { class: "muted-paragraph" }, "Loading tags…"));
    }
    try {
      tags = await deps.listTags();
      render();
      showAddButton();
    } catch (err) {
      list.replaceChildren(
        h("p", { class: "auth-error" }, reason(err, "Couldn't load the tag library.")),
      );
    }
  }
  root.refresh = refresh;

  root.append(
    h(
      "p",
      { class: "muted-paragraph" },
      "Tags label every passage the agent stores, so it can find the right material. " +
        "Custom tags are read from material uploaded or edited after they are added.",
    ),
    addSlot,
    msg,
    list,
  );
  showAddButton();
  void refresh();
  return root;
}
