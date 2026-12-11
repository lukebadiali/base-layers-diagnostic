// Text from a general document (scope gaps, requirement 2): .docx, .pdf, .txt
// or .md, at most 5 MB. Session Capture Forms keep their own parser (form.ts).
//
// Every format is checked by its content, not only its name, before parsing:
// .docx must be a zip, .pdf must start "%PDF-", .txt/.md must be UTF-8 text.
// PDF text comes from unpdf (pdf.js, pure JS, no native code).

import { readDocx } from "./docx";
import { FormError } from "./form";
import { cleanText } from "./tags";

export const DOCUMENT_EXTENSIONS = [".docx", ".pdf", ".txt", ".md"] as const;
export type DocumentExtension = (typeof DOCUMENT_EXTENSIONS)[number];
/** Longest text one document may hold (about 250 chunks). */
export const MAX_DOCUMENT_CHARS = 400_000;

export function extensionOf(fileName: string): DocumentExtension | null {
  const lower = fileName.toLowerCase();
  return DOCUMENT_EXTENSIONS.find((e) => lower.endsWith(e)) ?? null;
}

/** Content check for a file's claimed type; a mismatch is refused before any parser runs. */
export function looksLike(ext: DocumentExtension, file: Buffer): boolean {
  if (ext === ".docx") return file.length > 4 && file[0] === 0x50 && file[1] === 0x4b;
  if (ext === ".pdf") return file.subarray(0, 5).toString("latin1") === "%PDF-";
  // Text: no NUL bytes and strictly valid UTF-8.
  return !file.includes(0) && isValidUtf8(file);
}

function isValidUtf8(file: Buffer): boolean {
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(file);
    return true;
  } catch {
    return false;
  }
}

function docxText(file: Buffer): string {
  return readDocx(file)
    .map((b) => (b.kind === "p" ? b.text : b.rows.map((r) => r.filter(Boolean).join(" | ")).filter(Boolean).join("\n")))
    .filter(Boolean)
    .join("\n\n");
}

async function pdfText(file: Buffer): Promise<string> {
  const { extractText, getDocumentProxy } = await import("unpdf");
  const pdf = await getDocumentProxy(new Uint8Array(file));
  try {
    const { text } = await extractText(pdf, { mergePages: false });
    return (Array.isArray(text) ? text : [text]).join("\n\n");
  } finally {
    await pdf.cleanup?.();
  }
}

/** Plain text of a document, cleaned of control characters. FormError for anything the uploader can fix. */
export async function extractDocumentText(file: Buffer, fileName: string): Promise<string> {
  const ext = extensionOf(fileName);
  if (!ext) throw new FormError("Documents must be .docx, .pdf, .txt or .md files.");
  if (!looksLike(ext, file)) throw new FormError(`The file is not a valid ${ext} file.`);
  let raw: string;
  try {
    if (ext === ".docx") raw = docxText(file);
    else if (ext === ".pdf") raw = await pdfText(file);
    else raw = file.toString("utf8").replace(/^\uFEFF/, "");
  } catch (err) {
    if (err instanceof FormError) throw err;
    throw new FormError(`The ${ext} file could not be read. Check it opens, then upload it again.`);
  }
  const text = cleanText(raw);
  if (!text) throw new FormError("No text was found in the document (a scanned PDF has no text to read).");
  if (text.length > MAX_DOCUMENT_CHARS) {
    throw new FormError(`The document is too long (${text.length} characters; at most ${MAX_DOCUMENT_CHARS}). Split it and upload the parts.`);
  }
  return text;
}
