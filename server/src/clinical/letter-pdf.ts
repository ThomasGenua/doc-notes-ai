import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage, type PDFImage } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import { PacketFontError, packetFontFor } from './note-pdf.js';

/**
 * PDF for a referral letter, work/school note, or completed form.
 *
 * The bytes are produced from the saved row (or, for a preview, from the
 * draft) plus the presentation stored with that row. A later change to the
 * clinic's letterhead does not flow into an old file, because the caller
 * passes the frozen presentation rather than reading the live settings.
 */

const FONT_FILES = {
  Latin: 'ClinicalDocumentLatin-Regular.ttf',
  SC: 'ClinicalDocumentSC-Regular.ttf',
  JP: 'ClinicalDocumentJP-Regular.ttf',
} as const;

const fontBytesCache = new Map<string, Promise<Buffer>>();
function loadFontBytes(kind: keyof typeof FONT_FILES): Promise<Buffer> {
  let pending = fontBytesCache.get(kind);
  if (!pending) {
    pending = readFile(fileURLToPath(new URL(`../../assets/fonts/${FONT_FILES[kind]}`, import.meta.url)));
    fontBytesCache.set(kind, pending);
  }
  return pending;
}

const PAGE_WIDTH = 612;
const PAGE_HEIGHT = 792;
const MARGIN = 54;
const CONTENT_WIDTH = PAGE_WIDTH - MARGIN * 2;

export interface LetterPresentation {
  clinicName: string;
  clinicAddress: string;
  clinicPhone: string;
  clinicFax: string;
  clinicEmail: string;
  clinicianName: string;
  credentials: string;
  specialty: string;
  licence: string;
  logoImage?: string | null;
}

export interface LetterPdfInput {
  kind: 'referral_letter' | 'work_note' | 'completed_form' | 'lab_requisition';
  title: string;
  text: string;
  patientName: string;
  /** Shown in the header only when the clinician chose to include it. */
  patientDateOfBirth?: string | null;
  recipient: string;
  documentLanguage: string;
  createdAt: Date;
  draft: boolean;
  presentation: LetterPresentation;
  attachments: ReadonlyArray<{ fileName: string }>;
  signaturePng?: Buffer | null;
  signatureApplied: boolean;
}

function wrap(font: PDFFont, text: string, size: number, maxWidth: number): string[] {
  const out: string[] = [];
  const breakToken = (token: string): string[] => {
    if (font.widthOfTextAtSize(token, size) <= maxWidth) return [token];
    const parts: string[] = [];
    let current = '';
    for (const char of token) {
      const next = current + char;
      if (current && font.widthOfTextAtSize(next, size) > maxWidth) {
        parts.push(current);
        current = char;
      } else current = next;
    }
    if (current) parts.push(current);
    return parts.length ? parts : [''];
  };
  for (const paragraph of text.split('\n')) {
    const words = paragraph.split(/\s+/).filter(word => word.length > 0);
    if (words.length === 0) { out.push(''); continue; }
    let line = '';
    for (const word of words.flatMap(breakToken)) {
      const candidate = line ? `${line} ${word}` : word;
      if (line && font.widthOfTextAtSize(candidate, size) > maxWidth) {
        out.push(line);
        line = word;
      } else line = candidate;
    }
    if (line) out.push(line);
  }
  return out;
}

interface Writer { doc: PDFDocument; font: PDFFont; page: PDFPage; y: number; }

function newPage(w: Writer, running: string): void {
  w.page = w.doc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
  w.y = PAGE_HEIGHT - 36;
  w.page.drawText(running, { x: MARGIN, y: w.y, size: 8, font: w.font, color: rgb(0.35, 0.38, 0.42) });
  w.y = PAGE_HEIGHT - 56;
}

function write(w: Writer, text: string, running: string, opts: { size?: number; gap?: number; color?: [number, number, number]; x?: number } = {}): void {
  const size = opts.size ?? 11;
  const gap = opts.gap ?? size * 1.4;
  const [r, g, b] = opts.color ?? [0.1, 0.1, 0.12];
  const x = opts.x ?? MARGIN;
  for (const char of new Set(text)) {
    if (/\s/u.test(char)) continue;
    if (!w.font.getCharacterSet().includes(char.codePointAt(0)!)) {
      throw new PacketFontError(`The embedded font cannot render a character in this document (U+${char.codePointAt(0)!.toString(16)}).`);
    }
  }
  for (const line of wrap(w.font, text, size, CONTENT_WIDTH - (x - MARGIN))) {
    if (w.y < 64) newPage(w, running);
    w.page.drawText(line, { x, y: w.y, size, font: w.font, color: rgb(r, g, b) });
    w.y -= gap;
  }
}

function caption(language: string, applied: boolean): string {
  if (!applied) return '';
  return language === 'fr'
    ? 'Image de signature apposée par le clinicien. Ce n’est pas une signature numérique vérifiée.'
    : 'Signature image applied by the clinician. This is not a verified digital signature.';
}

function draftLabel(language: string): string {
  return language === 'fr' ? 'BROUILLON — PAS UNE COPIE ENREGISTRÉE' : 'DRAFT — NOT A SAVED CHART COPY';
}

async function embedOptionalPng(doc: PDFDocument, bytes: Buffer | null | undefined): Promise<PDFImage | null> {
  if (!bytes || bytes.length < 8) return null;
  const png = bytes[0] === 0x89 && bytes[1] === 0x50;
  const jpeg = bytes[0] === 0xff && bytes[1] === 0xd8;
  if (!png && !jpeg) throw new PacketFontError('The clinic logo or signature image could not be placed. No file was downloaded.');
  return png ? doc.embedPng(bytes) : doc.embedJpg(bytes);
}

function decodeImage(value: string | null | undefined): Buffer | null {
  if (!value) return null;
  const raw = value.replace(/^data:image\/[a-z+]+;base64,/i, '');
  return Buffer.from(raw, 'base64');
}

/** What the pages contain, as lines, so tests can see wrapping without parsing a compressed stream. */
export function planLetterLines(text: string, attachments: ReadonlyArray<{ fileName: string }>): string[] {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  if (attachments.length === 0) return lines;
  return [...lines, '', 'Documents included', ...attachments.map((item, index) => `${index + 1}. ${item.fileName}`)];
}

export async function composeLetterPdf(input: LetterPdfInput): Promise<Buffer> {
  const body = planLetterLines(input.text, input.attachments).join('\n');
  const language = packetFontFor(input.documentLanguage, [body, input.presentation.clinicName, input.patientName, input.recipient].join('\n'));
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  // These bundled static TrueType faces must retain their original glyph IDs.
  // Fontkit subsetting can produce a PDF whose text extracts correctly but whose
  // outlines disappear in independent renderers. Full embedding preserves both.
  const font = await doc.embedFont(await loadFontBytes(language), { subset: false });
  const page = doc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
  const w: Writer = { doc, font, page, y: PAGE_HEIGHT - MARGIN };
  const running = `${input.patientName} · ${input.title}`.slice(0, 120);
  const p = input.presentation;
  const logo = await embedOptionalPng(doc, decodeImage(p.logoImage));
  if (logo) {
    const scale = Math.min(120 / logo.width, 42 / logo.height, 1);
    const width = logo.width * scale;
    const height = logo.height * scale;
    w.page.drawImage(logo, { x: MARGIN, y: w.y - height + 8, width, height });
    w.y -= height + 8;
  }
  const clinic = [p.clinicName, p.clinicAddress, [p.clinicPhone, p.clinicFax, p.clinicEmail].filter(Boolean).join(' · ')].filter(Boolean).join('\n');
  if (clinic) write(w, clinic, running, { size: 10, gap: 13, color: [0.2, 0.24, 0.28] });
  const clinician = [p.clinicianName, p.credentials, p.specialty, p.licence ? `Licence ${p.licence}` : ''].filter(Boolean).join(' · ');
  if (clinician) write(w, clinician, running, { size: 10, gap: 13 });
  w.y -= 6;
  write(w, input.title, running, { size: 14, gap: 18 });
  const when = input.createdAt.toLocaleDateString('en-CA', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' });
  const identity = [input.patientName, input.patientDateOfBirth ? `Date of birth ${input.patientDateOfBirth}` : '', input.recipient ? `To ${input.recipient}` : '', when].filter(Boolean).join(' · ');
  write(w, identity, running, { size: 9, gap: 12, color: [0.3, 0.33, 0.38] });
  w.y -= 8;
  write(w, input.text, running, { size: 11, gap: 15 });
  if (input.attachments.length > 0) {
    w.y -= 8;
    write(w, 'Documents included', running, { size: 12, gap: 16 });
    input.attachments.forEach((item, index) => write(w, `${index + 1}. ${item.fileName}`, running, { size: 10, gap: 14 }));
  }
  if (input.signatureApplied && input.signaturePng) {
    const image = await embedOptionalPng(doc, input.signaturePng);
    if (image) {
      if (w.y < 120) newPage(w, running);
      const scale = Math.min(160 / image.width, 48 / image.height, 1);
      const width = image.width * scale;
      const height = image.height * scale;
      w.y -= height;
      w.page.drawImage(image, { x: MARGIN, y: w.y, width, height });
      w.y -= 16;
      write(w, caption(input.documentLanguage, true), running, { size: 8, gap: 11, color: [0.35, 0.38, 0.42] });
    }
  }
  const helv = await doc.embedFont(StandardFonts.Helvetica);
  const pages = doc.getPages();
  pages.forEach((item, index) => {
    item.drawText(`Page ${index + 1} of ${pages.length}`, {
      x: PAGE_WIDTH - MARGIN - 78, y: 32, size: 8, font: helv, color: rgb(0.4, 0.42, 0.46),
    });
    if (input.draft) {
      item.drawText(draftLabel(input.documentLanguage), {
        x: 70, y: PAGE_HEIGHT / 2, size: 20, font: helv, color: rgb(0.75, 0.15, 0.15), opacity: 0.28,
      });
    }
  });
  return Buffer.from(await doc.save());
}
