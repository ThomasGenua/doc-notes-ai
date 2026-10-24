import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import { splitNoteBody } from './note-body.js';

/**
 * The visit packet's PDF content, composed server-side.
 *
 * A separate implementation from src/utils/pdfGenerator.ts, not a port of it.
 * That module runs in the browser against jsPDF and a dozen export templates
 * a clinician chooses interactively; a packet is one canonical reproduction
 * of the signed record, built once, server-side, from data the server already
 * has under RLS. Sharing code across the two would mean sharing a rendering
 * engine across a browser bundle and a Node process, for a document whose
 * shape is deliberately much narrower here.
 *
 * FONTS. The same three the client uses (public/fonts/ClinicalDocument{Latin,
 * SC,JP}-Regular.ttf), copied into server/assets/fonts/ — see that directory's
 * files for why a copy rather than a reach into the frontend's public/: the
 * server Docker image never copies the frontend's static assets, so a path
 * into ../../public/fonts would resolve in this sandbox and be missing in
 * every real deployment. Embedding matches the client's own reasoning
 * (documentFontFor / assertDocumentGlyphs in src/utils/documentFonts.ts): text
 * that a chosen font cannot render must refuse the document, never silently
 * drop or mangle characters that are, on a clinical record, easily the
 * difference between two different drug names.
 */

const FONT_FILES: Record<'Latin' | 'SC' | 'JP', string> = {
  Latin: 'ClinicalDocumentLatin-Regular.ttf',
  SC: 'ClinicalDocumentSC-Regular.ttf',
  JP: 'ClinicalDocumentJP-Regular.ttf',
};

const fontBytesCache = new Map<string, Promise<Buffer>>();

function fontPath(file: string): string {
  // Two directories up from this module lands at the server package root in
  // every layout this file runs from: src/clinical/note-pdf.ts -> src ->
  // server/ in dev (tsx runs the source directly), and dist/clinical/
  // note-pdf.js -> dist -> /app in the built image, where the Dockerfile
  // copies server/assets to /app/assets alongside /app/dist.
  return fileURLToPath(new URL(`../../assets/fonts/${file}`, import.meta.url));
}

function loadFontBytes(kind: keyof typeof FONT_FILES): Promise<Buffer> {
  let pending = fontBytesCache.get(kind);
  if (!pending) {
    pending = readFile(fontPath(FONT_FILES[kind]));
    fontBytesCache.set(kind, pending);
  }
  return pending;
}

/**
 * Which embedded font a piece of text needs.
 *
 * Mirrors src/utils/documentFonts.ts's documentFontFor, duplicated rather
 * than imported: the server and the frontend are separate TypeScript
 * packages with no shared module boundary at runtime, and this function is a
 * handful of lines that has to stay behaviourally identical to its client
 * twin, not textually identical to it — both are tested against the same
 * script-detection cases.
 */
export function packetFontFor(language: string | null | undefined, content: string): keyof typeof FONT_FILES {
  if (language === 'ja' || /[぀-ヿ]/u.test(content)) return 'JP';
  if (language === 'zh-Hans' || /[㐀-鿿豈-﫿]/u.test(content)) return 'SC';
  return 'Latin';
}

const PAGE_WIDTH = 612; // US Letter, points
const PAGE_HEIGHT = 792;
const MARGIN = 48;
const CONTENT_WIDTH = PAGE_WIDTH - MARGIN * 2;

interface Writer {
  doc: PDFDocument;
  font: PDFFont;
  page: PDFPage;
  y: number;
  language: keyof typeof FONT_FILES;
}

async function newWriter(doc: PDFDocument, language: keyof typeof FONT_FILES): Promise<Writer> {
  doc.registerFontkit(fontkit);
  const font = await doc.embedFont(await loadFontBytes(language), { subset: true });
  const page = doc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
  return { doc, font, page, y: PAGE_HEIGHT - 56, language };
}

/** Splits `text` into lines no wider than `maxWidth` at `size`, honouring existing newlines. */
function wrap(font: PDFFont, text: string, size: number, maxWidth: number): string[] {
  const out: string[] = [];
  for (const paragraph of (text || '—').split('\n')) {
    const words = paragraph.split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      out.push('');
      continue;
    }
    let line = '';
    for (const word of words) {
      const candidate = line ? `${line} ${word}` : word;
      if (font.widthOfTextAtSize(candidate, size) > maxWidth && line) {
        out.push(line);
        line = word;
      } else {
        line = candidate;
      }
    }
    out.push(line);
  }
  return out;
}

function newPage(w: Writer): void {
  w.page = w.doc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
  w.y = PAGE_HEIGHT - 56;
}

/**
 * Writes wrapped text, asserting every character the font actually has a
 * glyph for. Throws PacketFontError — never silently substitutes or drops a
 * character — because a dropped diacritic or an unrenderable CJK character on
 * a clinical document is exactly the class of corruption this exists to
 * prevent.
 */
function writeText(w: Writer, text: string, opts: { size?: number; gap?: number; color?: [number, number, number]; x?: number } = {}): void {
  const size = opts.size ?? 10;
  const gap = opts.gap ?? size * 1.45;
  const [r, g, b] = opts.color ?? [0.1, 0.1, 0.1];
  const x = opts.x ?? MARGIN;
  for (const char of new Set(text)) {
    if (/\s/u.test(char)) continue;
    if (!w.font.getCharacterSet().includes(char.codePointAt(0)!)) {
      throw new PacketFontError(`The embedded font cannot render "${char}" (U+${char.codePointAt(0)!.toString(16)}).`);
    }
  }
  for (const line of wrap(w.font, text, size, CONTENT_WIDTH - (x - MARGIN))) {
    if (w.y < 72) newPage(w);
    w.page.drawText(line, { x, y: w.y, size, font: w.font, color: rgb(r, g, b) });
    w.y -= gap;
  }
}

function rule(w: Writer): void {
  w.page.drawLine({ start: { x: MARGIN, y: w.y }, end: { x: PAGE_WIDTH - MARGIN, y: w.y }, thickness: 0.75, color: rgb(0.86, 0.89, 0.92) });
  w.y -= 14;
}

export class PacketFontError extends Error {}

export interface PacketAddendum {
  body: string;
  reason: string;
  createdAt: Date;
}

export interface PacketNoteInput {
  patientName: string;
  chiefComplaint: string | null;
  notes: string | null;
  /**
   * `patient_notes.sections`: the headings the note was generated under. Only
   * the headings are read — the stored text is the AI's first attempt.
   *
   * The frozen `diagnosis` and `treatment_plan` columns are deliberately not
   * inputs. They are set once when the scribe attaches and never follow the
   * clinician's edits, so printing them as their own sections put the AI's
   * uncorrected text in the packet beside the note that superseded it.
   */
  storedSections?: unknown;
  /** When the visit happened (the note's created_at) — not when it was last touched. */
  visitDate: Date;
  physicianName: string;
  /** Null = draft. Presence alone decides the watermark and the attestation line. */
  signedAt: Date | null;
  addenda: readonly PacketAddendum[];
  language: string | null;
}

const DATE_FMT = new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: 'long', day: 'numeric' });

export interface NotePacketSection {
  heading: string;
  body: string;
}

export interface NotePacketPlan {
  sections: NotePacketSection[];
  attestationLine: string;
  attestationDate: string;
  /** True for anything not yet signed. Drives the on-page watermark. */
  isDraft: boolean;
}

/**
 * What goes on the page, decided as plain data before anything touches
 * pdf-lib — the same split src/utils/pdfGenerator.ts makes between
 * buildNoteDocumentSections/buildNoteAttestation (pure, tested directly) and
 * the jsPDF drawing itself (tested only structurally, for the same reason: a
 * PDF's content stream is compressed binary, and asserting against it would
 * be asserting against pdf-lib's compression choices, not this module's).
 *
 * `isDraft` is the one flag composeNotePdf is not allowed to get wrong: it
 * decides whether the page carries "DRAFT — NOT SIGNED", so it is `!signedAt`
 * and nothing else — never a status string, which this schema does not even
 * pass through to here.
 */
export function planNotePacket(input: PacketNoteInput): NotePacketPlan {
  // Split at the note's own headings (its stored ones, else the built-in
  // shapes'), at the START of a line only. The text is the clinician's edited
  // body, and none of it is dropped: what precedes the first heading gets a
  // section of its own, and a note with no recognisable heading prints whole.
  const body = splitNoteBody(input.notes, input.storedSections);
  const sections: NotePacketSection[] = body.structured
    ? [
        ...(body.preamble ? [{ heading: 'Clinical note', body: body.preamble }] : []),
        ...body.sections.map((section) => ({ heading: section.heading, body: section.text })),
      ]
    : [
        { heading: 'Chief complaint', body: input.chiefComplaint || '' },
        { heading: 'Clinical note', body: body.preamble },
      ];

  // After the body, never folded into it — the signed text has to stay
  // readable as what was actually signed, with each correction visibly its
  // own and after it. Same rule and the same reasoning as
  // buildNoteDocumentSections in src/utils/pdfGenerator.ts.
  if (input.addenda.length > 0) {
    sections.push({
      heading: 'Addenda',
      body: `This note was signed and then corrected ${input.addenda.length} time${input.addenda.length === 1 ? '' : 's'}. The text above is the note as signed; each correction below was written afterwards and is part of the record.`,
    });
    for (const addendum of input.addenda) {
      sections.push({ heading: `Addendum · ${DATE_FMT.format(addendum.createdAt)} · ${addendum.reason}`, body: addendum.body });
    }
  }

  return {
    sections,
    attestationLine: input.signedAt ? `Electronically signed by ${input.physicianName}` : `Unsigned draft — prepared by ${input.physicianName}`,
    attestationDate: input.signedAt ? DATE_FMT.format(input.signedAt) : `Packet built ${DATE_FMT.format(new Date())}`,
    isDraft: !input.signedAt,
  };
}

/** The signed note (or, watermarked, an unsigned draft), addenda after it. */
export async function composeNotePdf(input: PacketNoteInput): Promise<Buffer> {
  const plan = planNotePacket(input);
  const language = packetFontFor(input.language, [input.notes, input.chiefComplaint].filter(Boolean).join(' '));
  const doc = await PDFDocument.create();
  const w = await newWriter(doc, language);

  writeText(w, input.patientName || 'Unnamed patient', { size: 16, gap: 22 });
  writeText(w, `Visit ${DATE_FMT.format(input.visitDate)} · ${input.physicianName}`, { size: 9, gap: 14, color: [0.4, 0.44, 0.48] });
  w.y -= 6;
  rule(w);

  for (const section of plan.sections) {
    if (w.y < 120) newPage(w);
    writeText(w, section.heading, { size: 11, gap: 15, color: [0.18, 0.42, 0.4] });
    rule(w);
    writeText(w, section.body || '—', { size: 10, gap: 14 });
    w.y -= 12;
  }

  if (w.y < 110) newPage(w);
  w.y -= 20;
  rule(w);
  writeText(w, plan.attestationLine, { size: 9, gap: 13, color: [0.4, 0.44, 0.48] });
  writeText(w, plan.attestationDate, { size: 9, gap: 13, color: [0.4, 0.44, 0.48] });

  const helv = await doc.embedFont(StandardFonts.Helvetica);
  const pages = doc.getPages();
  pages.forEach((page, i) => {
    page.drawText(`Page ${i + 1} of ${pages.length}`, { x: PAGE_WIDTH - MARGIN - 70, y: 30, size: 8, font: helv, color: rgb(0.5, 0.5, 0.5) });
    // Unmistakable, and on every page: a draft that reaches a chart or an
    // insurer must never be read as the signed record. Not a header — a
    // watermark that survives printing, cropping, or reading one page in
    // isolation from the rest of the document.
    if (plan.isDraft) {
      page.drawText('DRAFT — NOT SIGNED', {
        x: PAGE_WIDTH / 2 - 130,
        y: PAGE_HEIGHT / 2,
        size: 34,
        font: helv,
        color: rgb(0.85, 0.2, 0.2),
        opacity: 0.22,
        rotate: { type: 'degrees', angle: 32 } as never,
      });
    }
  });

  return Buffer.from(await doc.save());
}

/** "Simplified Chinese" for zh-Hans; the code itself when the runtime does not know it. */
function languageName(code: string | null | undefined): string {
  if (!code) return '';
  try {
    return new Intl.DisplayNames(['en'], { type: 'language' }).of(code) ?? code;
  } catch {
    return code;
  }
}

/**
 * One reviewed patient instruction, as its own document in the packet.
 *
 * Every instruction is titled "Patient instructions", so the page says which
 * one it is: the language it is written in and the day it was written.
 */
export async function composeInstructionPdf(input: { title: string; text: string; language: string | null; writtenAt?: Date | null }): Promise<Buffer> {
  const language = packetFontFor(input.language, input.text);
  const doc = await PDFDocument.create();
  const w = await newWriter(doc, language);
  const detail = ['Reviewed patient instructions', languageName(input.language), input.writtenAt ? DATE_FMT.format(input.writtenAt) : ''].filter(Boolean).join(' · ');
  writeText(w, input.title || 'Patient instructions', { size: 14, gap: 19 });
  writeText(w, detail, { size: 9, gap: 13, color: [0.4, 0.44, 0.48] });
  w.y -= 6;
  rule(w);
  writeText(w, input.text, { size: 10, gap: 15 });
  return Buffer.from(await doc.save());
}

/** The manifest page: what the packet contains, what was left out, and why. */
export async function composeCoverPdf(input: {
  patientName: string;
  visitDate: Date;
  builtAt: Date;
  builtBy: string;
  included: readonly string[];
  excluded: readonly { item: string; reason: string }[];
  draftIncluded: boolean;
}): Promise<Buffer> {
  const doc = await PDFDocument.create();
  // Chosen from what the page will say: a patient name or an addendum reason in
  // Japanese or Chinese must print, not refuse the whole packet.
  const w = await newWriter(doc, packetFontFor(null, [input.patientName, ...input.included, ...input.excluded.flatMap((e) => [e.item, e.reason])].join(' ')));
  writeText(w, 'Visit packet', { size: 18, gap: 24 });
  writeText(w, `${input.patientName} · visit ${DATE_FMT.format(input.visitDate)}`, { size: 11, gap: 16 });
  writeText(w, `Prepared by ${input.builtBy} on ${DATE_FMT.format(input.builtAt)}`, { size: 9, gap: 13, color: [0.4, 0.44, 0.48] });
  w.y -= 10;
  if (input.draftIncluded) {
    writeText(w, 'This packet includes an unsigned draft. It is watermarked on every page and is not the signed record.', { size: 9, gap: 13, color: [0.7, 0.2, 0.2] });
    w.y -= 10;
  }
  rule(w);
  writeText(w, 'Included', { size: 11, gap: 15, color: [0.18, 0.42, 0.4] });
  for (const item of input.included) writeText(w, `• ${item}`, { size: 10, gap: 14 });
  if (input.excluded.length > 0) {
    w.y -= 10;
    writeText(w, 'Not included', { size: 11, gap: 15, color: [0.18, 0.42, 0.4] });
    for (const item of input.excluded) writeText(w, `• ${item.item} — ${item.reason}`, { size: 10, gap: 14 });
  }
  return Buffer.from(await doc.save());
}

/**
 * Concatenates server-composed PDFs into one file.
 *
 * Only for documents this module itself built. Never called on an uploaded
 * attachment: merging a byte stream from an untrusted upload into a document
 * this server hands back to a clinician would mean parsing someone else's PDF
 * with this process's own PDF library, and folding whatever it contains —
 * embedded scripts, malformed objects, objects that outlive the pages that
 * reference them — into a record this server is vouching for. Attachments
 * travel in the packet's ZIP as the exact bytes that were uploaded, alongside
 * this merged file, never through this function.
 */
export async function mergePdfs(buffers: readonly Buffer[]): Promise<Buffer> {
  const out = await PDFDocument.create();
  for (const buffer of buffers) {
    const source = await PDFDocument.load(buffer);
    const pages = await out.copyPages(source, source.getPageIndices());
    for (const page of pages) out.addPage(page);
  }
  return Buffer.from(await out.save());
}
