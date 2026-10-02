import { randomUUID } from 'node:crypto';
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import type { PoolClient } from 'pg';
import { withActor, type Actor } from '../db.js';
import { clinicalEndpoint, clinicalObject } from '../storage/config.js';
import { ownsKey } from '../storage/ownsKey.js';
import { buildZip, type ZipEntry } from './zip.js';
import { PacketFontError, composeCoverPdf, composeInstructionPdf, composeNotePdf, mergePdfs, type PacketAddendum } from './note-pdf.js';
import { composeLetterPdf, type LetterPresentation } from './letter-pdf.js';

/**
 * The downloadable visit packet: what a clinician chose to take out of the
 * system, in one ZIP, with a manifest of what was included and what was
 * deliberately left out.
 *
 * Assembly happens in three stages, split across this file and the routes
 * that call it: `previewPacketSources` reads what COULD go in (called before
 * anything is built, so the client's selection dialog has real data — not a
 * guess — to offer); `buildPacket` reads the SELECTED rows, composes the
 * server-owned PDFs, fetches the chosen attachments verbatim, and zips them;
 * the route layer decides inline vs. background delivery and owns the
 * visit_packets row's lifecycle (server/migrations/0015_visit_packets.sql).
 *
 * WHAT "AUTHORIZED ATTACHMENT" MEANS HERE. Every document id in a selection
 * is re-read under the caller's own RLS at build time, scoped to the same
 * patient as the note — never trusted from the request as already belonging
 * to this chart. A stale selection (built from a preview that is now out of
 * date) fails closed: a document that no longer resolves is excluded and
 * named in the manifest, never silently skipped.
 */

export class PacketError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

function signatureBytes(value: string | null): Buffer | null {
  if (!value) return null;
  const raw = value.replace(/^data:image\/[a-z+]+;base64,/i, '');
  const bytes = Buffer.from(raw, 'base64');
  if (bytes.length < 8) return null;
  const png = bytes[0] === 0x89 && bytes[1] === 0x50;
  const jpeg = bytes[0] === 0xff && bytes[1] === 0xd8;
  return png || jpeg ? bytes : null;
}

const REGION = process.env.AWS_REGION ?? 'ca-central-1';
const endpoint = clinicalEndpoint();
const s3 = new S3Client(endpoint ? { region: REGION, endpoint, forcePathStyle: true } : { region: REGION });
const URL_TTL_SECONDS = 300;
const DATE_LABEL = new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: 'long', day: 'numeric' });

/** Larger than this and the packet is built in the background, not inline. */
export const INLINE_ATTACHMENT_LIMIT = 3;
export const INLINE_BYTES_LIMIT = 8 * 1024 * 1024;

interface NoteRow {
  id: string;
  patient_id: string | null;
  patient_name: string | null;
  chief_complaint: string | null;
  notes: string | null;
  sections: unknown;
  note_language: string | null;
  signed_at: string | null;
  signed_by: string | null;
  created_at: string;
}

interface AddendumRow {
  id: string;
  body: string;
  reason: string;
  created_at: string;
}

interface InstructionRow {
  id: string;
  title: string;
  source_text: string;
  translated_text: string | null;
  language: string;
  created_at: string;
  reviewed_at: string | null;
}

interface DocumentRow {
  id: string;
  file_name: string;
  file_path: string;
  file_type: string;
  file_size: number;
  category: string | null;
  uploaded_at: string;
}

export interface PacketSources {
  /** `visitDate` is the note's created_at: updated_at moves on signing and on the audio purge. */
  note: { id: string; patientId: string | null; patientName: string; signed: boolean; signedAt: string | null; visitDate: string };
  addenda: Array<{ id: string; reason: string; createdAt: string; preview: string }>;
  /** This note's own instructions, each with the date it was written and its language. */
  instructions: Array<{ id: string; title: string; reviewed: boolean; language: string; createdAt: string }>;
  attachments: Array<{ id: string; fileName: string; fileType: string; fileSize: number; category: string | null }>;
}

/** What could go in the packet, for the client's selection dialog. Read-only. */
export async function previewPacketSources(actor: Actor, noteId: string): Promise<PacketSources> {
  return withActor(actor, async (tx) => {
    const note = await requireNote(tx, actor, noteId);

    const { rows: addenda } = await tx.query<AddendumRow>(
      `SELECT id, body, reason, created_at FROM public.note_addenda WHERE note_id = $1 ORDER BY created_at`,
      [noteId],
    );

    // This note's own instructions only. The chart may hold instructions from
    // every visit, all titled "Patient instructions"; a packet for one visit that
    // offers another visit's handout is a wrong-encounter disclosure waiting to
    // be ticked.
    const { rows: instructions } = note.patient_id
      ? await tx.query<{ id: string; title: string; language: string; created_at: string; reviewed_at: string | null }>(
          `SELECT i.id, i.title, i.language, i.created_at,
                  (SELECT max(r.occurred_at) FROM public.patient_instruction_reviews r
                    WHERE r.instruction_id = i.id AND r.action = 'reviewed'
                      AND r.content_hash = public.instruction_content_hash(i)) AS reviewed_at
             FROM public.patient_instructions i
            WHERE i.physician_id = $1 AND i.patient_id = $2 AND i.note_id = $3
            ORDER BY i.created_at DESC`,
          [actor.userId, note.patient_id, noteId],
        )
      : { rows: [] };

    const { rows: documents } = note.patient_id
      ? await tx.query<DocumentRow>(
          `SELECT id, file_name, file_path, file_type, file_size, category, uploaded_at
             FROM public.patient_documents WHERE physician_id = $1 AND patient_id = $2
            ORDER BY uploaded_at DESC`,
          [actor.userId, note.patient_id],
        )
      : { rows: [] };

    return {
      note: {
        id: note.id,
        patientId: note.patient_id,
        patientName: note.patient_name || 'Unnamed patient',
        signed: note.signed_at !== null,
        signedAt: note.signed_at,
        visitDate: note.created_at,
      },
      addenda: addenda.map((a) => ({ id: a.id, reason: a.reason, createdAt: a.created_at, preview: a.body.slice(0, 140) })),
      instructions: instructions.map((i) => ({ id: i.id, title: i.title, reviewed: i.reviewed_at !== null, language: i.language, createdAt: i.created_at })),
      attachments: documents.map((d) => ({ id: d.id, fileName: d.file_name, fileType: d.file_type, fileSize: d.file_size, category: d.category })),
      letters: (await tx.query(
        `SELECT id, kind, title, recipient, created_at FROM public.chart_letters
          WHERE physician_id=$1 AND patient_id=$2 AND kind IN ('referral_letter','work_note')
          ORDER BY created_at DESC LIMIT 50`,
        [actor.userId, note.patient_id])).rows.map(row => ({
          id: row.id, kind: row.kind, title: row.title, recipient: row.recipient, createdAt: row.created_at,
        })),
      forms: (await tx.query(
        `SELECT id, title, created_at FROM public.chart_letters
          WHERE physician_id=$1 AND patient_id=$2 AND kind='completed_form'
          ORDER BY created_at DESC LIMIT 50`,
        [actor.userId, note.patient_id])).rows.map(row => ({ id: row.id, title: row.title, createdAt: row.created_at })),
    };
  });
}

export interface PacketSelection {
  includeNote: boolean;
  addendumIds: string[];
  instructionIds: string[];
  attachmentIds: string[];
  letterIds?: string[];
  completedFormIds?: string[];
}

interface ExcludedItem {
  item: string;
  reason: string;
}

export interface BuiltPacket {
  zip: Buffer;
  patientId: string | null;
  manifest: {
    patientName: string;
    visitDate: string;
    builtAt: string;
    builtBy: string;
    draftIncluded: boolean;
    included: string[];
    excluded: ExcludedItem[];
    attachmentBytes: number;
  };
}

async function requireNote(tx: Pick<PoolClient, 'query'>, actor: Actor, noteId: string): Promise<NoteRow> {
  // SELECT under RLS, not a join on a write: a note belonging to another
  // physician is simply not visible, which is the same "not found" a
  // nonexistent id gets — telling a caller a note exists but is not theirs
  // is itself a disclosure. Mirrors create_note_follow_up_tasks (0008).
  const { rows } = await tx.query<NoteRow>(
    `SELECT id, patient_id, patient_name, chief_complaint, notes, sections,
            note_language, signed_at, signed_by, created_at
       FROM public.patient_notes WHERE id = $1 AND physician_id = $2`,
    [noteId, actor.userId],
  );
  const note = rows[0];
  if (!note) throw new PacketError(404, 'Note not found');
  return note;
}

/**
 * Reads the selected rows under RLS, composes the server-owned PDFs, fetches
 * the chosen attachments verbatim, and zips everything with a manifest.
 *
 * Every id in the selection is re-validated here, scoped to this note's own
 * patient — never assumed correct because the client sent it. An id that no
 * longer resolves (deleted between preview and build, or never belonged to
 * this chart) is excluded and named, not silently dropped and not a reason
 * to fail the whole packet: a clinician who asked for four things and lost
 * access to one between opening the dialog and clicking Build should get the
 * other three, with a manifest that says which is missing and why.
 */
export async function buildPacket(actor: Actor, physicianName: string, noteId: string, selection: PacketSelection): Promise<BuiltPacket> {
  return withActor(actor, async (tx) => {
    const note = await requireNote(tx, actor, noteId);
    const included: string[] = [];
    const excluded: ExcludedItem[] = [];

    let addenda: PacketAddendum[] = [];
    const { rows: allAddenda } = await tx.query<AddendumRow>(
      `SELECT id, body, reason, created_at FROM public.note_addenda WHERE note_id = $1 ORDER BY created_at`,
      [noteId],
    );
    if (selection.addendumIds.length > 0) {
      const found = new Map(allAddenda.map((r) => [r.id, r]));
      for (const id of selection.addendumIds) {
        const row = found.get(id);
        if (row) addenda.push({ body: row.body, reason: row.reason, createdAt: new Date(row.created_at) });
        else excluded.push({ item: `Addendum ${id}`, reason: 'no longer on this note' });
      }
      // Addenda are only meaningful attached to the note they correct, so
      // this must be decided before either list is written to -- an addendum
      // must never appear in both `included` and `excluded` at once.
      if (!selection.includeNote && addenda.length > 0) {
        excluded.push({ item: `${addenda.length} addend${addenda.length === 1 ? 'um' : 'a'}`, reason: 'the signed note was not selected' });
        addenda = [];
      } else if (addenda.length > 0) {
        included.push(`${addenda.length} addend${addenda.length === 1 ? 'um' : 'a'}`);
      }
    }
    // A signed note that ships without a correction written after it reads as
    // the final word when it is not. Every addendum the note has that is not
    // going in is named, so the cover says what the reader is missing.
    if (selection.includeNote) {
      const chosen = new Set(selection.addendumIds);
      for (const row of allAddenda) {
        if (!chosen.has(row.id)) {
          excluded.push({
            item: `Addendum of ${DATE_LABEL.format(new Date(row.created_at))} (${row.reason})`,
            reason: 'not selected, so the note in this packet does not include this correction',
          });
        }
      }
    }

    const pdfs: Buffer[] = [];
    const isDraft = note.signed_at === null;
    if (selection.includeNote) {
      pdfs.push(
        await composeNotePdf({
          patientName: note.patient_name || 'Unnamed patient',
          chiefComplaint: note.chief_complaint,
          notes: note.notes,
          storedSections: note.sections,
          visitDate: new Date(note.created_at),
          physicianName,
          signedAt: note.signed_at ? new Date(note.signed_at) : null,
          addenda,
          language: note.note_language,
        }),
      );
      included.push(isDraft ? 'Unsigned draft (watermarked)' : 'Signed note');
    } else if (isDraft) {
      excluded.push({ item: 'Note', reason: 'not signed, and not selected' });
    }

    if (selection.instructionIds.length > 0) {
      const { rows } = await tx.query<InstructionRow>(
        `SELECT i.id, i.title, i.source_text, i.translated_text, i.language, i.created_at,
                (SELECT max(r.occurred_at) FROM public.patient_instruction_reviews r
                  WHERE r.instruction_id = i.id AND r.action = 'reviewed'
                    AND r.content_hash = public.instruction_content_hash(i)) AS reviewed_at
           FROM public.patient_instructions i
          WHERE i.physician_id = $1 AND i.patient_id = $2 AND i.note_id = $3 AND i.id = ANY($4::uuid[])`,
        [actor.userId, note.patient_id, noteId, selection.instructionIds],
      );
      const found = new Map(rows.map((r) => [r.id, r]));
      let includedCount = 0;
      for (const id of selection.instructionIds) {
        const row = found.get(id);
        if (!row) {
          excluded.push({ item: `Instruction ${id}`, reason: 'not on this note' });
          continue;
        }
        if (!row.reviewed_at) {
          excluded.push({ item: row.title, reason: 'not reviewed since it was last edited' });
          continue;
        }
        pdfs.push(await composeInstructionPdf({ title: row.title, text: row.translated_text || row.source_text, language: row.language, writtenAt: new Date(row.created_at) }));
        includedCount++;
      }
      if (includedCount > 0) included.push(`${includedCount} reviewed instruction${includedCount === 1 ? '' : 's'}`);
    }

    const attachments: ZipEntry[] = [];
    let attachmentBytes = 0;
    if (selection.attachmentIds.length > 0) {
      const { rows } = await tx.query<DocumentRow>(
        `SELECT id, file_name, file_path, file_type, file_size, category, uploaded_at
           FROM public.patient_documents WHERE physician_id = $1 AND patient_id = $2 AND id = ANY($3::uuid[])`,
        [actor.userId, note.patient_id, selection.attachmentIds],
      );
      const found = new Map(rows.map((r) => [r.id, r]));
      // Two attachments can share an uploaded file name (two clinicians'
      // "lab-result.pdf", or the same one twice) -- the zip writer refuses a
      // duplicate member name, so a name that collides is disambiguated with
      // its row id rather than letting one coincidence fail the whole packet.
      const usedNames = new Set<string>();
      for (const id of selection.attachmentIds) {
        const row = found.get(id);
        if (!row) {
          excluded.push({ item: `Attachment ${id}`, reason: 'not on this chart' });
          continue;
        }
        // Same defence as the retention purge (server/src/cron/
        // purge-encounter-audio.ts): a row's file_path is text a client could
        // have set to anything, and this code is about to read it with
        // bucket-wide credentials.
        if (!ownsKey(row.file_path, actor.userId)) {
          excluded.push({ item: row.file_name, reason: 'storage location could not be verified' });
          continue;
        }
        try {
          const object = await s3.send(new GetObjectCommand(clinicalObject(row.file_path)));
          const bytes = Buffer.from(await object.Body!.transformToByteArray());
          let name = safeName(row.file_name, row.id);
          if (usedNames.has(name)) name = `${row.id.slice(0, 8)}-${name}`;
          usedNames.add(name);
          attachments.push({ name: `attachments/${name}`, data: bytes });
          attachmentBytes += bytes.length;
        } catch {
          excluded.push({ item: row.file_name, reason: 'could not be read from storage' });
        }
      }
      if (attachments.length > 0) included.push(`${attachments.length} attachment${attachments.length === 1 ? '' : 's'}`);
    }

    const letterIds = selection.letterIds ?? [];
    const formIds = selection.completedFormIds ?? [];
    if (letterIds.length || formIds.length) {
      const wanted = [...new Set([...letterIds, ...formIds])];
      const { rows } = await tx.query<{ id: string; kind: string; title: string; text: string; patient_name: string; recipient: string; document_language: string; created_at: Date; presentation: LetterPresentation | null; attachment_manifest: Array<{ fileName?: string }> | null; fields: Record<string, unknown> | null; signature_applied: boolean; signature_image: string | null }>(
        `SELECT id, kind, title, text, patient_name, recipient, document_language, created_at, presentation, attachment_manifest, fields, signature_applied, signature_image
           FROM public.chart_letters WHERE physician_id=$1 AND patient_id=$2 AND id = ANY($3::uuid[])`,
        [actor.userId, note.patient_id, wanted],
      );
      const found = new Map(rows.map(row => [row.id, row]));
      const place = async (id: string, expected: 'letter' | 'form') => {
        const row = found.get(id);
        if (!row) {
          excluded.push({ item: expected === 'letter' ? `Letter ${id.slice(0, 8)}` : `Completed form ${id.slice(0, 8)}`, reason: 'not on this chart' });
          return;
        }
        if (expected === 'form' && row.kind !== 'completed_form') {
          excluded.push({ item: row.title, reason: 'not a completed form' });
          return;
        }
        if (expected === 'letter' && row.kind === 'completed_form') {
          excluded.push({ item: row.title, reason: 'not a letter' });
          return;
        }
        const signature = row.signature_applied ? signatureBytes(row.signature_image) : null;
        if (row.signature_applied && !signature) {
          excluded.push({ item: row.title, reason: 'the saved signature image could not be placed' });
          return;
        }
        try {
          const manifest = Array.isArray(row.attachment_manifest) ? row.attachment_manifest : [];
          pdfs.push(await composeLetterPdf({
            kind: row.kind as 'referral_letter',
            title: row.title,
            text: row.text,
            patientName: row.patient_name,
            patientDateOfBirth: row.fields?.includeDob === true && typeof row.fields.dateOfBirth === 'string' ? row.fields.dateOfBirth : null,
            recipient: row.recipient,
            documentLanguage: row.document_language,
            createdAt: new Date(row.created_at),
            draft: false,
            presentation: row.presentation ?? { clinicName: '', clinicAddress: '', clinicPhone: '', clinicFax: '', clinicEmail: '', clinicianName: '', credentials: '', specialty: '', licence: '' },
            attachments: row.kind === 'work_note' ? [] : manifest.map(item => ({ fileName: String(item.fileName ?? 'document') })),
            signatureApplied: Boolean(signature),
            signaturePng: signature,
          }));
          included.push(row.title);
        } catch (error) {
          excluded.push({ item: row.title, reason: error instanceof PacketFontError ? error.message : 'could not be rendered' });
        }
      };
      for (const id of letterIds) await place(id, 'letter');
      for (const id of formIds) {
        if (letterIds.includes(id)) continue;
        await place(id, 'form');
      }
    }

    if (included.length === 0) throw new PacketError(400, 'Nothing was selected for this packet');

    const builtAt = new Date();
    const cover = await composeCoverPdf({
      patientName: note.patient_name || 'Unnamed patient',
      visitDate: new Date(note.created_at),
      builtAt,
      builtBy: physicianName,
      included,
      excluded,
      draftIncluded: selection.includeNote && isDraft,
    });

    const manifest = {
      patientName: note.patient_name || 'Unnamed patient',
      visitDate: note.created_at,
      builtAt: builtAt.toISOString(),
      builtBy: physicianName,
      draftIncluded: selection.includeNote && isDraft,
      included,
      excluded,
      attachmentBytes,
    };

    const entries: ZipEntry[] = [
      { name: 'manifest.json', data: Buffer.from(JSON.stringify(manifest, null, 2)) },
      ...attachments,
    ];
    if (pdfs.length > 0) entries.unshift({ name: 'packet.pdf', data: await mergePdfs([cover, ...pdfs]) });

    return { zip: buildZip(entries), patientId: note.patient_id, manifest };
  });
}

function safeName(fileName: string, fallbackId: string): string {
  const base = Array.from(fileName.replace(/[\\/]/g, '_'))
    .filter((ch) => (ch.codePointAt(0) ?? 0) >= 0x20)
    .join('')
    .trim();
  return base || `${fallbackId}.bin`;
}

/** Puts a built ZIP under the physician's own key prefix, for a stored packet. */
export async function storePacketObject(physicianId: string, packetId: string, zip: Buffer): Promise<{ key: string; bytes: number }> {
  const key = `${physicianId}/visit-packets/${packetId}.zip`;
  await s3.send(new PutObjectCommand({ ...clinicalObject(key), Body: zip, ContentType: 'application/zip', ServerSideEncryption: 'AES256' }));
  return { key, bytes: zip.length };
}

export async function signPacketDownload(key: string): Promise<string> {
  return getSignedUrl(s3, new GetObjectCommand(clinicalObject(key)), { expiresIn: URL_TTL_SECONDS });
}

export async function deletePacketObject(key: string): Promise<void> {
  await s3.send(new DeleteObjectCommand(clinicalObject(key)));
}

export { randomUUID as newPacketId, URL_TTL_SECONDS as PACKET_URL_TTL_SECONDS };
