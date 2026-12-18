// Client Knowledge Agent: shared types and the signed-off tag set.
//
// Tags signed off by Luke Badiali (email "tags for RAG", 9 Nov 2026): the
// 39 proposed tags minus Action, Action owner and Action due date, which
// Base Layers already tracks elsewhere. 36 tags remain.
//
// Overwrite rule (Hugh, 12 Nov 2026): one record per client per pillar form.
// A new upload for the same client and pillar replaces the previous one.

export type PillarKey = "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" | "10" | "review";

export type DocumentType = "session_form" | "pillar_document" | "review" | "delivery_framework" | "document";

/**
 * What an upload is: Luke's Session Capture Form, any other document (scope
 * gaps, 27 Oct call), or a client playbook (17 Dec call). A playbook is an
 * upload kind only: it is split by pillar and stored as one document record
 * per pillar (playbook.ts), so no record has kind "playbook".
 */
export type IngestKind = "session_form" | "document" | "playbook";

export type AgreedStatus = "yes" | "no" | "pending" | "unspecified";

/**
 * "superseded": a chunk from an earlier version of a record, kept for history
 * (23 Oct call). Only chunks are ever superseded; records are current or archived.
 */
export type KnowledgeStatus = "current" | "archived" | "superseded";

/** What the parser reads from a Session Capture Form. Actions are not read. */
export interface ParsedForm {
  pillar: PillarKey;
  pillarName: string;
  client: string;
  /** ISO date, YYYY-MM-DD. */
  sessionDate: string;
  sessionName: string;
  attendees: string[];
  capturedBy: string;
  summary: string;
  discussion: Array<{ topic: string; keyPoints: string }>;
  /**
   * agreedNote is the Agreed? cell's wording when it says more than a bare
   * yes or no ("Partly. Trading name still open"). Only set when present.
   */
  recommendations: Array<{ area: string; recommendation: string; agreed: AgreedStatus; agreedNote?: string }>;
  /** dateNote is any text written after the date ("02/12/2026 (monthly call)"), or the whole cell when it holds no date ("TBC"). Only set when present. */
  nextSession: { date: string; focus: string; preparation: string; dateNote?: string };
}

/** What the describer adds. Every field is an AI tag from the signed-off list. */
export interface Description {
  // AI, from the text
  jobTitles: string[];
  targetOrganisations: string[];
  competitors: string[];
  positionChanges: string[];
  proofPoints: string[];
  // AI overview
  mainPoints: string[];
  keyTakeaways: string[];
  commonThemes: string[];
  keyDecisions: string[];
  pillarKeyPoints: string[];
  topicAreaKeyPoints: Array<{ area: string; points: string[] }>;
  openQuestions: string[];
  clientContext: string;
  // Per-row tags for form section 2 and section 3
  discussion: Array<{ index: number; clientViews: string[]; challengesRaised: string[]; topicArea: string }>;
  recommendationAreas: Array<{ index: number; topicArea: string }>;
}

export interface UploadMeta {
  orgId: string;
  /** The client name as held on the org record; the form's Client field must match it. */
  clientName: string;
  documentType: DocumentType;
  uploadedBy: string;
  /** ISO timestamp. */
  uploadedAt: string;
  sourceFileName: string;
  /** The knowledgeUploads row for this upload; names the version it creates. */
  uploadId?: string;
}

export type ChunkKind = "session" | "overview" | "discussion" | "recommendation" | "next_session" | "document";

export interface Chunk {
  kind: ChunkKind;
  /** The text that is embedded and returned to the agent. */
  text: string;
  /** Chunk-level tags. Document-level tags are added at write time. */
  tags: Record<string, string | string[]>;
}

/**
 * Topic areas per pillar: the Area rows of section 3 on each pillar's
 * Session Capture Form, copied exactly from Luke's templates in the
 * "AI Tool framework" OneDrive folder (read 3 Dec 2026). Every form also has
 * an "Other" row, which is the fallback here. The Review form's areas are
 * the ten Base Layers, so a review finding is tagged with the pillar it is about.
 */
export const TOPIC_AREAS: Record<PillarKey, string[]> = {
  "1": [
    "Ideal Customer Profile",
    "Market segmentation",
    "Positioning and differentiation",
    "Category framing",
    "Competitive landscape",
    "Commercial strategy",
    "Pricing and value",
  ],
  "2": [
    "Core value proposition",
    "Quantified value",
    "Differentiation",
    "Why change and why now",
    "Messaging hierarchy",
    "ICP and persona variants",
    "Objection pre-emption",
    "Commercial storytelling",
    "Executive articulation",
    "Case studies and proof",
    "Sales materials",
  ],
  "3": [
    "Outbound prospecting",
    "Inbound demand and thought leadership",
    "ABM and ABS",
    "Buying intent signals",
    "Event and community demand",
    "Lead qualification and scoring",
    "Multi-channel sequencing",
  ],
  "4": [
    "Sales methodology",
    "Discovery and qualification",
    "Pipeline stages and deal progression",
    "Forecasting inputs",
    "Objection handling and negotiation",
    "Call coaching (CLEAR)",
    "Pitch decks and presentations",
    "Proposals and SOWs",
    "Collateral and case studies",
  ],
  "5": [
    "Funnel design and exit criteria",
    "Qualification consistency",
    "Conversion rates",
    "Sales velocity",
    "Pipeline health",
    "Deal leakage",
    "Forecast accuracy",
    "Bottlenecks",
  ],
  "6": [
    "CRM architecture",
    "Data structure, hygiene and governance",
    "Sales automation and workflows",
    "Reporting dashboards and KPIs",
    "Tech stack and integration",
    "Process standardisation (SOPs)",
    "Cross-functional alignment",
    "Pitch deck, information pack and proposal review",
  ],
  "7": [
    "Shared objectives and revenue alignment",
    "Buyer journey",
    "Campaign planning with sales input",
    "Messaging consistency",
    "Lead hand-off and feedback loops",
    "Shared KPIs",
    "Communication rhythms",
  ],
  "8": [
    "Executive relationships",
    "Channel strategy",
    "Strategic alliances (co-sell and co-market)",
    "Partner onboarding and enablement",
    "Revenue share structures",
    "Ecosystem development",
    "Joint value propositions",
  ],
  "9": [
    "Onboarding and activation",
    "Customer health scoring",
    "Churn reduction",
    "Expansion (upsell and cross-sell)",
    "Customer lifecycle management",
    "Value realisation",
    "Feedback loops and NPS",
    "Referral generation",
    "Strategic networking",
  ],
  "10": [
    "Revenue model",
    "Pricing and packaging",
    "Unit economics",
    "Margin and profitability",
    "Sales compensation",
    "Forecasting and scenarios",
    "Growth vs efficiency",
    "Exit growth strategy",
    "Target realisation post deal",
  ],
  review: [
    "1. Strategy, ICP & Market Positioning",
    "2. Value Proposition & Commercial Narrative",
    "3. Demand Generation & Behavioural Drivers",
    "4. Sales Execution & Enablement",
    "5. Pipeline Architecture & Conversion",
    "6. Revenue Operations & Systems",
    "7. Marketing Campaigning & Alignment",
    "8. Partnerships & Channel Development",
    "9. Customer Success, Retention & Expansion",
    "10. Financial & Commercial Modelling",
  ],
};

export function topicAreasFor(pillar: PillarKey): string[] {
  return TOPIC_AREAS[pillar];
}

/** Comparison key for area names: case, "&" vs "and", and punctuation do not matter. */
function areaKey(s: string): string {
  return s.toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").trim();
}

/**
 * The template's own name for an area as written on a form row or by the
 * describer, or "" when it is not one of this pillar's areas. A consultant
 * typing "ABM & ABS" still matches "ABM and ABS".
 */
export function canonicalArea(pillar: PillarKey, raw: string): string {
  const k = areaKey(raw);
  if (!k) return "";
  return TOPIC_AREAS[pillar].find((a) => areaKey(a) === k) ?? "";
}

/** BeDeveloped staff, for the "BeDeveloped lead" tag. */
export const BEDEVELOPED_STAFF = ["Luke Badiali", "George Berrington"];

export const EMBEDDING_DIMENSIONS = 1536;
export const CHUNKS_COLLECTION = "knowledgeChunks";
export const RECORDS_COLLECTION = "knowledgeRecords";

export const TAGS_COLLECTION = "knowledgeTags";
export const REPORTS_COLLECTION = "knowledgeReports";
/** Firebase "Trigger Email" extension queue: { to, message: { subject, text, html } }. */
export const MAIL_COLLECTION = "mail";

/**
 * Reserved orgId for BeDeveloped's own delivery material (27 Oct call). Never a
 * real org (there is no orgs/ document for it). Staff only: clients can never
 * ask it, and it is never part of a staff question across all clients.
 */
export const INTERNAL_ORG_ID = "_bedeveloped_internal";
export const INTERNAL_ORG_NAME = "BeDeveloped (internal)";

/** One upload of a record. The newest has no supersededAt. */
export interface KnowledgeVersion {
  uploadId: string;
  sourceFileName: string;
  sessionDate?: string;
  uploadedAt: string;
  uploadedBy: string;
  /** Uploader's name or email from users/{uid}, added when versions are listed. */
  uploadedByName?: string;
  chunkCount: number;
  supersededAt?: string;
}

/** Custom tag values found in one record: { [tagName]: values }. */
export type CustomTagValues = Record<string, string[]>;
