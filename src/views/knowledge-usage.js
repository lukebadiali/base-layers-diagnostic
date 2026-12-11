// src/views/knowledge-usage.js
// @ts-check
// Client Knowledge Agent: usage report, a staff-only part of the Admin page's
// agent section (shown only when VITE_KNOWLEDGE_ADMIN=1, like the rest of it).
//
// Requirement 11 (Drive "Baselayers Agent"): report what clients ask, and flag
// clients who never use the agent and clients who use it heavily. Staff pick
// the last 30 days (the default), last calendar month, or any custom range;
// the server (knowledgeUsageReport) builds the report from the question and
// upload logs. Both tables download as CSV.
//
// Weekly email (contract section 6): every Monday the server stores the past
// week's report (knowledgeReports) and, when switched on, emails it. Staff
// see the settings and the stored reports; only admins change the settings.
// A stored report opens in the same renderer as a report made here.
import { h as defaultH } from "../ui/dom.js";
import { pendingButton } from "../ui/pending-button.js";

/**
 * @typedef {{ orgId: string, name: string, knowledge: "current" | "archived" | "none", questions: number,
 *   users: number, unanswered: number, errors: number, lastAskedAt: string, byPillar: Record<string, number>,
 *   staffQuestions: number, uploads: number, failedUploads: number, flag: "heavy" | "unused" | "" }} ClientUsage
 * @typedef {{ askedAt: string, client: string, user: string, role: string, question: string, pillar: string,
 *   answered: boolean, error: boolean }} ListedQuestion
 * @typedef {{ from: string, to: string, days: number, generatedAt: string, clientAccess: boolean,
 *   heavyThreshold: number,
 *   totals: { clientQuestions: number, staffQuestions: number, clientUsers: number, activeClients: number,
 *     clientsWithKnowledge: number, unusedClients: number, heavyClients: number, unanswered: number,
 *     errors: number, answerRate: number | null, avgLatencyMs: number | null, uploads: number,
 *     failedUploads: number },
 *   clients: ClientUsage[], weeks: Array<{ weekStart: string, clientQuestions: number, staffQuestions: number }>,
 *   topPillars: Array<{ pillar: string, questions: number }>, unansweredQuestions: ListedQuestion[],
 *   questions: ListedQuestion[], truncated: boolean }} UsageReport
 * @typedef {"last30" | "lastMonth" | "custom"} RangePreset
 */

/** Rows shown on the page; the CSV has every question the report holds. */
export const SHOWN_QUESTIONS = 100;
/** The server's cap on weekly-email recipients. */
export const MAX_RECIPIENTS = 20;
/** Stored weekly reports listed (the server allows up to 26). */
export const WEEKLY_REPORTS_SHOWN = 12;

/**
 * Recipients typed as a list (commas, semicolons, spaces or new lines),
 * cleaned up: trimmed, lower-cased, no repeats.
 * @param {string} text
 * @returns {string[]}
 */
export function parseRecipients(text) {
  /** @type {string[]} */
  const out = [];
  for (const raw of text.split(/[\s,;]+/)) {
    const e = raw.trim().toLowerCase();
    if (e && !out.includes(e)) out.push(e);
  }
  return out;
}

/**
 * A problem with the weekly email settings, or null. Mirrors the server.
 * @param {boolean} weeklyEmail
 * @param {string[]} recipients
 * @returns {string | null}
 */
export function recipientsProblem(weeklyEmail, recipients) {
  const bad = recipients.filter((e) => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e));
  if (bad.length) return `Not an email address: ${bad.join(", ")}.`;
  if (recipients.length > MAX_RECIPIENTS) return `At most ${MAX_RECIPIENTS} recipients.`;
  if (weeklyEmail && !recipients.length)
    return "Add at least one recipient, or switch the email off.";
  return null;
}

/** @param {Date} d */
function ymd(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/**
 * The from/to dates for a preset, in the viewer's local calendar.
 * last30: the 30 days ending today. lastMonth: the previous calendar month.
 * @param {Exclude<RangePreset, "custom">} preset
 * @param {Date} [now]
 * @returns {{ from: string, to: string }}
 */
export function presetRange(preset, now = new Date()) {
  if (preset === "lastMonth") {
    const first = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const last = new Date(now.getFullYear(), now.getMonth(), 0);
    return { from: ymd(first), to: ymd(last) };
  }
  const from = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 29);
  return { from: ymd(from), to: ymd(now) };
}

/**
 * A problem with a chosen range, or null when it is fine. Mirrors the server's checks.
 * @param {string} from
 * @param {string} to
 */
export function rangeProblem(from, to) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to))
    return "Choose a start and end date.";
  const days = (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000 + 1;
  if (days < 1) return "The start date must be on or before the end date.";
  if (days > 366) return "A report covers at most 366 days.";
  return null;
}

/**
 * One CSV cell. A cell that starts like a formula is prefixed with ' so a
 * client's question cannot run as a formula when the file opens in Excel.
 * @param {unknown} v
 */
function cell(v) {
  let s = v === null || v === undefined ? "" : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** @param {unknown[][]} rows */
export function toCsv(rows) {
  return rows.map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n";
}

/** @param {UsageReport} r */
export function clientsCsv(r) {
  return toCsv([
    [
      "Client",
      "Questions",
      "People asking",
      "Unanswered",
      "Errors",
      "Last question",
      "Staff test questions",
      "Uploads",
      "Failed uploads",
      "Agent",
      "Flag",
    ],
    ...r.clients.map((c) => [
      c.name,
      c.questions,
      c.users,
      c.unanswered,
      c.errors,
      c.lastAskedAt,
      c.staffQuestions,
      c.uploads,
      c.failedUploads,
      c.knowledge,
      FLAG_LABEL[c.flag] ?? "",
    ]),
  ]);
}

/** @param {UsageReport} r */
export function questionsCsv(r) {
  return toCsv([
    ["Asked at", "Client", "Asked by", "Role", "Pillar", "Answered", "Question"],
    ...r.questions.map((q) => [
      q.askedAt,
      q.client,
      q.user,
      q.role,
      q.pillar ? pillarLabel(q.pillar) : "Any",
      q.error ? "Error" : q.answered ? "Yes" : "No",
      q.question,
    ]),
  ]);
}

/** @type {Record<string, string>} */
const FLAG_LABEL = { heavy: "Heavy use", unused: "Not using it", "": "" };

/** @param {string} p */
function pillarLabel(p) {
  if (p === "any") return "Any pillar";
  return p === "review" ? "Review" : `Pillar ${p}`;
}

/** @param {string} iso */
function dayLabel(iso) {
  const d = new Date(iso.length === 10 ? `${iso}T00:00:00` : iso);
  return Number.isNaN(d.getTime())
    ? iso
    : d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

/** @param {string} iso */
function whenLabel(iso) {
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? iso
    : d.toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" });
}

/**
 * Hands the viewer a file. Skipped where the browser has no object URLs (tests).
 * @param {string} name
 * @param {string} text
 */
function download(name, text) {
  if (typeof URL.createObjectURL !== "function") return;
  const url = URL.createObjectURL(new Blob(["﻿", text], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * @param {{
 *   getReport: (input: { from: string, to: string }) => Promise<UsageReport>,
 *   getReportSettings?: () => Promise<import("../cloud/knowledge.js").ReportSettings>,
 *   setReportSettings?: (input: import("../cloud/knowledge.js").ReportSettings) =>
 *     Promise<import("../cloud/knowledge.js").ReportSettings | unknown>,
 *   listWeeklyReports?: (input: { limit?: number }) => Promise<import("../cloud/knowledge.js").WeeklyReportRow[]>,
 *   getWeeklyReport?: (input: { id: string }) => Promise<import("../cloud/knowledge.js").StoredWeeklyReport>,
 *   isAdmin?: boolean,
 *   now?: () => Date,
 *   download?: (name: string, text: string) => void,
 *   h?: typeof defaultH,
 * }} deps
 * @returns {HTMLElement}
 */
export function createKnowledgeUsageReport(deps) {
  const h = deps.h ?? defaultH;
  const save = deps.download ?? download;
  const now = deps.now ?? (() => new Date());
  const root = h("section", { class: "knowledge-admin knowledge-usage card" });

  const preset = /** @type {HTMLSelectElement} */ (
    h("select", { class: "knowledge-select", id: "usage-preset", "aria-label": "Report period" }, [
      h("option", { value: "last30" }, "Last 30 days"),
      h("option", { value: "lastMonth" }, "Last calendar month"),
      h("option", { value: "custom" }, "Custom range"),
    ])
  );
  const fromInput = /** @type {HTMLInputElement} */ (
    h("input", { type: "date", class: "knowledge-select", "aria-label": "From" })
  );
  const toInput = /** @type {HTMLInputElement} */ (
    h("input", { type: "date", class: "knowledge-select", "aria-label": "To" })
  );
  const runBtn = /** @type {HTMLButtonElement} */ (h("button", { class: "btn" }, "Create report"));
  const msg = h("div", { class: "knowledge-msg", role: "status" });
  const out = h("div", { class: "usage-output" });

  function applyPreset() {
    if (preset.value === "custom") return;
    const r = presetRange(/** @type {"last30" | "lastMonth"} */ (preset.value), now());
    fromInput.value = r.from;
    toInput.value = r.to;
  }
  preset.addEventListener("change", applyPreset);
  for (const input of [fromInput, toInput]) {
    input.addEventListener("input", () => {
      preset.value = "custom";
    });
  }
  applyPreset();

  const pending = pendingButton(runBtn, "Creating…");
  runBtn.addEventListener("click", async () => {
    const problem = rangeProblem(fromInput.value, toInput.value);
    if (problem) {
      msg.replaceChildren(h("div", { class: "auth-error" }, problem));
      return;
    }
    msg.replaceChildren();
    pending.start();
    try {
      const report = await deps.getReport({ from: fromInput.value, to: toInput.value });
      render(report);
    } catch (err) {
      out.replaceChildren();
      const text = err instanceof Error && err.message ? err.message : "";
      msg.replaceChildren(
        h("div", { class: "auth-error" }, `Couldn't create the report.${text ? ` ${text}` : ""}`),
      );
    } finally {
      pending.stop();
    }
  });

  /**
   * @param {string} label
   * @param {string | number} value
   * @param {string} [sub]
   */
  function tile(label, value, sub) {
    return h("div", { class: "usage-tile" }, [
      h("div", { class: "usage-tile-value" }, String(value)),
      h("div", { class: "usage-tile-label" }, label),
      sub ? h("div", { class: "usage-tile-sub" }, sub) : null,
    ]);
  }

  /**
   * @param {string[]} heads
   * @param {Array<Array<string | number | HTMLElement>>} rows
   */
  function table(heads, rows) {
    return h("div", { class: "usage-table-wrap" }, [
      h("table", { class: "knowledge-table" }, [
        h(
          "thead",
          {},
          h(
            "tr",
            {},
            heads.map((t) => h("th", {}, t)),
          ),
        ),
        h(
          "tbody",
          {},
          rows.map((r) =>
            h(
              "tr",
              {},
              r.map((c) => h("td", {}, typeof c === "number" ? String(c) : c)),
            ),
          ),
        ),
      ]),
    ]);
  }

  /** @param {UsageReport} r */
  function render(r) {
    const t = r.totals;
    const stem = `agent-usage_${r.from}_to_${r.to}`;
    const parts = [
      h(
        "h3",
        {},
        `Usage report: ${dayLabel(r.from)} to ${dayLabel(r.to)} (${r.days} day${r.days === 1 ? "" : "s"})`,
      ),
      h(
        "p",
        { class: "knowledge-hint" },
        `Created ${whenLabel(r.generatedAt)}. Dates are whole days in UTC.`,
      ),
    ];
    if (!r.clientAccess) {
      parts.push(
        h(
          "div",
          { class: "knowledge-hint usage-note" },
          "Client access to the agent is still switched off, so clients can't ask questions yet and their numbers will be zero. Staff test questions are counted separately.",
        ),
      );
    }
    if (r.truncated) {
      parts.push(
        h(
          "div",
          { class: "knowledge-hint usage-note" },
          "This range holds more questions than one report lists in full. The counts and the question list cover the newest ones; choose a shorter range for everything.",
        ),
      );
    }

    parts.push(
      h("div", { class: "usage-tiles" }, [
        tile(
          "Client questions",
          t.clientQuestions,
          `${t.clientUsers} ${t.clientUsers === 1 ? "person" : "people"} asking`,
        ),
        tile(
          "Clients using it",
          `${t.activeClients} of ${t.clientsWithKnowledge}`,
          "with uploaded material",
        ),
        tile(
          "Answered",
          t.answerRate === null ? "—" : `${Math.round(t.answerRate * 100)}%`,
          `${t.unanswered} not covered, ${t.errors} errors`,
        ),
        tile("Staff test questions", t.staffQuestions),
        tile(
          "Forms uploaded",
          t.uploads,
          t.failedUploads ? `${t.failedUploads} failed` : "none failed",
        ),
      ]),
    );

    const unused = r.clients.filter((c) => c.flag === "unused");
    const heavy = r.clients.filter((c) => c.flag === "heavy");
    parts.push(
      h("h3", {}, "Flags"),
      h("ul", { class: "usage-flags" }, [
        h("li", {}, [
          h("span", { class: "badge red" }, "Not using it"),
          " ",
          unused.length
            ? unused.map((c) => c.name).join(", ")
            : "None. Every client with uploaded material asked at least one question.",
        ]),
        h("li", {}, [
          h("span", { class: "badge green" }, "Heavy use"),
          " ",
          heavy.length ? heavy.map((c) => `${c.name} (${c.questions})`).join(", ") : "None.",
          h(
            "span",
            { class: "knowledge-hint" },
            ` Heavy means ${r.heavyThreshold} or more client questions in this range (5 a week on average).`,
          ),
        ]),
      ]),
    );

    parts.push(
      h("div", { class: "row knowledge-log-head" }, [
        h("h3", {}, "By client"),
        h(
          "button",
          { class: "btn secondary sm", onclick: () => save(`${stem}_clients.csv`, clientsCsv(r)) },
          "Download CSV",
        ),
      ]),
      r.clients.length
        ? table(
            [
              "Client",
              "Questions",
              "People",
              "Not covered",
              "Last question",
              "Staff tests",
              "Uploads",
              "",
            ],
            r.clients.map((c) => [
              c.name,
              c.questions,
              c.users,
              c.unanswered,
              c.lastAskedAt ? whenLabel(c.lastAskedAt) : "—",
              c.staffQuestions,
              c.failedUploads ? `${c.uploads} (${c.failedUploads} failed)` : c.uploads,
              c.flag
                ? h(
                    "span",
                    { class: `badge ${c.flag === "heavy" ? "green" : "red"}` },
                    FLAG_LABEL[c.flag],
                  )
                : "",
            ]),
          )
        : h(
            "p",
            { class: "muted-paragraph" },
            "No client has uploaded material or activity in this range.",
          ),
    );

    if (r.weeks.length) {
      parts.push(
        h("h3", {}, "Questions per week"),
        table(
          ["Week starting", "Client questions", "Staff test questions"],
          r.weeks.map((w) => [dayLabel(w.weekStart), w.clientQuestions, w.staffQuestions]),
        ),
      );
    }

    if (r.topPillars.length) {
      parts.push(
        h("h3", {}, "What clients asked about"),
        table(
          ["Pillar", "Client questions"],
          r.topPillars.map((p) => [pillarLabel(p.pillar), p.questions]),
        ),
      );
    }

    parts.push(h("h3", {}, "Client questions the agent couldn't answer"));
    parts.push(
      r.unansweredQuestions.length
        ? table(
            ["Asked", "Client", "Asked by", "Question"],
            r.unansweredQuestions.map((q) => [whenLabel(q.askedAt), q.client, q.user, q.question]),
          )
        : h("p", { class: "muted-paragraph" }, "None in this range."),
    );

    parts.push(
      h("div", { class: "row knowledge-log-head" }, [
        h("h3", {}, "All questions"),
        h(
          "button",
          {
            class: "btn secondary sm",
            onclick: () => save(`${stem}_questions.csv`, questionsCsv(r)),
          },
          "Download CSV",
        ),
      ]),
    );
    if (!r.questions.length) {
      parts.push(h("p", { class: "muted-paragraph" }, "No questions in this range."));
    } else {
      parts.push(
        table(
          ["Asked", "Client", "Asked by", "Answered", "Question"],
          r.questions
            .slice(0, SHOWN_QUESTIONS)
            .map((q) => [
              whenLabel(q.askedAt),
              q.client,
              q.role === "client" ? q.user : `${q.user} (staff)`,
              q.error ? "Error" : q.answered ? "Yes" : "No",
              q.question,
            ]),
        ),
      );
      if (r.questions.length > SHOWN_QUESTIONS) {
        parts.push(
          h(
            "p",
            { class: "knowledge-hint" },
            `Showing the newest ${SHOWN_QUESTIONS} of ${r.questions.length}. The CSV has them all.`,
          ),
        );
      }
    }
    out.replaceChildren(...parts);
  }

  // ── Past weekly reports ──────────────────────────────────────────────
  const weeklyBox = h("div", { class: "usage-weekly-list" });
  async function loadWeeklyReports() {
    if (!deps.listWeeklyReports) return;
    weeklyBox.replaceChildren(h("p", { class: "muted-paragraph" }, "Loading past reports…"));
    try {
      const rows = await deps.listWeeklyReports({ limit: WEEKLY_REPORTS_SHOWN });
      if (!rows.length) {
        weeklyBox.replaceChildren(
          h(
            "p",
            { class: "muted-paragraph" },
            "No weekly reports yet. The first is made on the coming Monday at 08:00.",
          ),
        );
        return;
      }
      weeklyBox.replaceChildren(
        table(
          ["Week", "Client questions", "Created", "Emailed to", ""],
          rows.map((w) => {
            const openBtn = /** @type {HTMLButtonElement} */ (
              h("button", { class: "btn secondary sm", type: "button" }, "Open")
            );
            openBtn.addEventListener("click", () => void openWeekly(w.id, openBtn));
            return [
              `${dayLabel(w.from)} to ${dayLabel(w.to)}`,
              typeof w.totals?.clientQuestions === "number" ? w.totals.clientQuestions : "—",
              w.createdAt ? whenLabel(w.createdAt) : "—",
              w.emailedTo?.length ? w.emailedTo.join(", ") : "Not emailed",
              openBtn,
            ];
          }),
        ),
      );
    } catch (err) {
      const text = err instanceof Error && err.message ? ` ${err.message}` : "";
      weeklyBox.replaceChildren(
        h("p", { class: "auth-error" }, `Couldn't load past reports.${text}`),
      );
    }
  }

  /**
   * @param {string} id
   * @param {HTMLButtonElement} btn
   */
  async function openWeekly(id, btn) {
    if (!deps.getWeeklyReport) return;
    const p = pendingButton(btn, "Opening…");
    p.start();
    try {
      const stored = await deps.getWeeklyReport({ id });
      msg.replaceChildren();
      render(stored.report);
      out.scrollIntoView?.({ block: "start", behavior: "smooth" });
    } catch (err) {
      const text = err instanceof Error && err.message ? ` ${err.message}` : "";
      msg.replaceChildren(h("div", { class: "auth-error" }, `Couldn't open that report.${text}`));
    } finally {
      p.stop();
    }
  }

  // ── Weekly email settings ────────────────────────────────────────────
  const settingsBox = h("div", { class: "usage-weekly-settings" });
  async function loadSettings() {
    if (!deps.getReportSettings) return;
    settingsBox.replaceChildren(h("p", { class: "muted-paragraph" }, "Loading settings…"));
    try {
      renderSettings(await deps.getReportSettings());
    } catch (err) {
      const text = err instanceof Error && err.message ? ` ${err.message}` : "";
      settingsBox.replaceChildren(
        h("p", { class: "auth-error" }, `Couldn't load the weekly email settings.${text}`),
      );
    }
  }

  /** @param {import("../cloud/knowledge.js").ReportSettings} current */
  function renderSettings(current) {
    const admin = !!deps.isAdmin && !!deps.setReportSettings;
    const toggle = /** @type {HTMLInputElement} */ (
      h("input", { type: "checkbox", id: "usage-weekly-email", disabled: !admin })
    );
    toggle.checked = !!current?.weeklyEmail;
    const recipients = /** @type {HTMLTextAreaElement} */ (
      h("textarea", {
        id: "usage-weekly-recipients",
        class: "knowledge-question usage-recipients",
        rows: "2",
        disabled: !admin,
        placeholder: "name@bedeveloped.com, other@bedeveloped.com",
        "aria-label": "Recipients",
      })
    );
    recipients.value = (current?.recipients ?? []).join(", ");
    const settingsMsg = h("div", { class: "knowledge-msg", role: "status" });
    /** @type {Array<HTMLElement | null>} */
    const kids = [
      h("label", { class: "knowledge-scope", for: "usage-weekly-email" }, [
        toggle,
        " Email the weekly report every Monday at 08:00 (UK time)",
      ]),
      h("label", { class: "settings-form-label", for: "usage-weekly-recipients" }, [
        `Recipients (up to ${MAX_RECIPIENTS})`,
      ]),
      recipients,
    ];
    if (admin) {
      const save = /** @type {HTMLButtonElement} */ (
        h("button", { class: "btn sm", type: "button" }, "Save email settings")
      );
      const pending = pendingButton(save, "Saving…");
      save.addEventListener("click", async () => {
        const list = parseRecipients(recipients.value);
        const problem = recipientsProblem(toggle.checked, list);
        if (problem) {
          settingsMsg.replaceChildren(h("div", { class: "auth-error" }, problem));
          return;
        }
        pending.start();
        try {
          await /** @type {NonNullable<typeof deps.setReportSettings>} */ (deps.setReportSettings)({
            weeklyEmail: toggle.checked,
            recipients: list,
          });
          recipients.value = list.join(", ");
          settingsMsg.replaceChildren(
            h(
              "div",
              { class: "knowledge-ok" },
              toggle.checked
                ? `Saved. The weekly report goes to ${list.length} ${list.length === 1 ? "person" : "people"}.`
                : "Saved. The weekly report is stored but not emailed.",
            ),
          );
        } catch (err) {
          const text = err instanceof Error && err.message ? ` ${err.message}` : "";
          settingsMsg.replaceChildren(
            h("div", { class: "auth-error" }, `Couldn't save the settings.${text}`),
          );
        } finally {
          pending.stop();
        }
      });
      kids.push(h("div", { class: "row" }, [save]));
    } else {
      kids.push(h("p", { class: "knowledge-hint" }, "Only an admin can change the weekly email."));
    }
    kids.push(settingsMsg);
    settingsBox.replaceChildren(...kids.filter((k) => k !== null));
  }

  root.append(
    h(
      "p",
      { class: "muted-paragraph" },
      "What clients ask the agent, who isn't using it and who uses it most, over any period.",
    ),
    h("div", { class: "row" }, [
      preset,
      h("label", { class: "usage-date" }, ["From ", fromInput]),
      h("label", { class: "usage-date" }, ["To ", toInput]),
      runBtn,
    ]),
    msg,
    out,
  );
  if (deps.getReportSettings || deps.listWeeklyReports) {
    root.append(
      h("h3", {}, "Weekly email"),
      settingsBox,
      h("h3", {}, "Past weekly reports"),
      weeklyBox,
    );
    void loadSettings();
    void loadWeeklyReports();
  }
  return root;
}
