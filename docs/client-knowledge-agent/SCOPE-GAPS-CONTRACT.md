# Scope gaps build: server/frontend contract (11 Dec 2026)

Source of scope: Drive doc "Baselayers Agent" (15 requirements), Fireflies calls 23 Oct
(01M5FMWGV0W4EZVEYCHNF2Y7FS) and 27 Oct (01M5SYF9BYBK6BB143CPE5DXHS). Everything here is
ADMIN/STAFF side. Clients stay off (knowledgeConfig/access clientAccess) and client UI stays
behind VITE_KNOWLEDGE_CLIENT.

Hard rules
- Access control stays in code on the server. Client isolation must not weaken: client orgId
  comes from the token only; retrieval filtered by orgId inside the vector query; fail closed.
- Every new Firestore collection is server-only (deny all client reads/writes in firestore.rules,
  extend tests/rules/knowledge-deny-all.test.js).
- Minimise new HTTP functions (each needs a manual IAM invoker grant). Exactly ONE new callable:
  `knowledgeAdmin` (europe-west2, Hosting rewrite `/knowledgeAdmin`). One new scheduled function:
  `knowledgeWeeklyReport`. Everything else extends existing callables.

## 1. Tag library (27 Oct: admins add tags with name + description, no developer)
Collection `knowledgeTags/{tagId}`: { name, description, builtIn: boolean, status: "active"|"retired",
  createdBy, createdAt, updatedAt }. The 36 built-in tags are listed read-only (builtIn: true,
  served from code, not editable). Custom tags are admin-managed.
Ingest: the describer is given all ACTIVE custom tags (name + description) and returns for each
  the matching values found in the document (empty when none). Stored on chunks as
  tags.custom = { [tagName]: string[] } and written into the chunk text header line
  "Tags: <name>: <values>; ..." so retrieval benefits. Existing records are unaffected until
  re-uploaded or edited.

## 2. Documents beyond the Session Capture Form (req 2, 27 Oct)
`knowledgeIngest` input gains optional fields (backward compatible; omitted = session form as today):
  { kind?: "session_form" | "document", title?: string (1..200), pillar?: PillarKey }
  - kind "document" accepts .docx, .pdf, .txt, .md (max 5 MB). Text extracted, chunked by size,
    tagged by the describer (built-in + custom tags), embedded.
  - Record id `{orgId}__doc__{slug(title)}`; uploading the same title for the same org REPLACES it
    (27 Oct: stable names replace). documentType "document". pillar optional.
  - Result shape unchanged plus { recordId, kind }.

## 3. Version history (23 Oct: historical recommendations visible alongside updated)
On replace (form or document), the previous chunks are kept with status "superseded",
  supersededAt, supersededBy (upload id), instead of being deleted. Records keep
  versions: [{ uploadId, sourceFileName, sessionDate?, uploadedAt, uploadedBy, chunkCount, supersededAt? }].
Retrieval: current chunks as now; additionally up to 3 superseded chunks for the same org,
  labelled in the excerpt "Earlier version (replaced <date>)". Answer prompt: current position
  wins; mention earlier version only when asked what changed / history. Clients get the same rule.
Archive/restore must cover superseded chunks (restore returns them to superseded, not current).
Coverage response (knowledgeCoverage) adds per record: { recordId, kind, title, versions } and
  includes "document" records in a `documents` array alongside `pillars`.

## 4. Edit after upload (27 Oct: edit titles, tags)
knowledgeAdmin action "updateDocument": { recordId, title?, customTags?: Record<string,string[]> }.
  Admin only. Updates record + current chunks' header text and re-embeds those chunks.

## 5. Internal BeDeveloped workspace (27 Oct)
Reserved orgId `_bedeveloped_internal` (never a real org; display name "BeDeveloped (internal)").
  Staff may ingest (documents and forms) and ask it. Clients can never reach it. It is NOT
  included in scope:"all" cross-client answers. knowledgeUploads/knowledgeCoverage accept it.
  knowledgeAsk with orgId `_bedeveloped_internal` uses a staff-facing prompt variant
  ("internal delivery guidance for BeDeveloped staff").

## 6. Usage report (req 11) + weekly email
- knowledgeUsageReport exists in code but is NOT deployed (live /knowledgeUsageReport = 404). Keep it.
- Scheduled `knowledgeWeeklyReport`: Mondays 08:00 Europe/London. Builds the previous 7 days'
  report with the existing usage.ts, stores `knowledgeReports/{YYYY-MM-DD}` { from, to, report,
  createdAt, emailedTo: string[] }, and if `knowledgeConfig/reports` { weeklyEmail: true,
  recipients: string[] } queues an email by writing to collection `mail` in the Firebase
  "Trigger Email" extension format { to: string[], message: { subject, text, html } }.
  Email lists: clients flagged unused, clients flagged heavy, top questions, totals, link to Admin.
- knowledgeAdmin actions: "getReportSettings" -> { weeklyEmail, recipients };
  "setReportSettings" { weeklyEmail: boolean, recipients: string[] (<=20 emails) } admin only;
  "listWeeklyReports" { limit<=26 } -> [{ id, from, to, createdAt, emailedTo, totals }];
  "getWeeklyReport" { id } -> stored report.

## 7. knowledgeAdmin actions (all require staff; writes require role admin)
  { action: "listTags" } -> { tags: Tag[] }   (built-in + custom)
  { action: "upsertTag", id?, name (1..60), description (1..400) } -> { tag }   admin
  { action: "setTagStatus", id, status: "active"|"retired" } -> { tag }   admin
  { action: "updateDocument", recordId, title?, customTags? } -> { record }   admin
  { action: "listVersions", recordId } -> { versions }
  { action: "getReportSettings" } / "setReportSettings" / "listWeeklyReports" / "getWeeklyReport"
Errors: HttpsError permission-denied / invalid-argument / not-found.

## 8. Answer format (req 8)
knowledgeAsk already accepts format "bullets" | "short". Frontend adds the switch.

## 9. Guides (req 15, 27 Oct)
docs/client-knowledge-agent/guides/{admin-guide.md, uploader-cheat-sheet.md, client-prompting-guide.md}
and in-app "?" help: admin guide + cheat sheet on the Admin knowledge section and Agent tab;
client prompting guide on the client widget (shows only once clients are released).
