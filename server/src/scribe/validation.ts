import { z } from 'zod';
import { SUPPORTED_LANGUAGE_CODES } from '../ai/language.js';
import { CAPTURE_MODES, visitContextSchema } from '../ai/visitContext.js';
import { intakeSelection } from '../clinical/connected/intake.js';

/**
 * The serialised workspace ceiling, in bytes.
 *
 * A long visit holds its transcript up to three times — the text, the speaker
 * turns cut from it and the review checkpoint's source key — and 350,000
 * characters refused a ~120,000-character transcript once a review existed, so
 * every save then failed. Bytes rather than characters, because the table's
 * own CHECK (1,500,000) counts octets and CJK text is three per character;
 * the margin below it covers jsonb's extra separator spaces.
 */
export const MAX_WORKSPACE_BYTES = 1_350_000;

const language = z.string().refine(value => SUPPORTED_LANGUAGE_CODES.has(value)).nullable();
const reviewCheckpoint = z.object({
  sourceKey: z.string().max(250000), checkedNote: z.string().max(100000),
  claims: z.array(z.object({ text: z.string().max(10000), evidence: z.string().max(10000),
    section: z.enum(['subjective','objective','assessment','plan','other']), status: z.enum(['supported','chart','intake','unsupported','contradicted']), evidenceVerified: z.boolean().optional() }).strict()).max(500),
  omissions: z.array(z.object({ summary: z.string().max(10000), quote: z.string().max(10000), category: z.enum(['allergy','medication','symptom','measurement','follow-up','other']) }).strict()).max(100),
  inconclusive: z.boolean(),
  marks: z.array(z.tuple([z.string().max(20000), z.object({ statement: z.string().max(10000), kind: z.enum(['contradicted','unsupported','omission','intake']) }).strict()])).max(600),
}).strict();
const roleChange=z.object({index:z.number().int().min(0).max(1999),speaker:z.enum(['clinician','patient','interpreter','other']),participant:z.string().trim().min(1).max(80).optional()}).strict();
const roleChanges=z.array(roleChange).max(2000).refine(a=>new Set(a.map(c=>c.index)).size===a.length);
const marker = z.object({
  id:z.uuid(),
  kind:z.enum(['review','medication','followup','question']),
  reviewed:z.boolean(),
  recording:z.object({capture:z.uuid(),second:z.int().min(0).max(86400)}).strict().nullable(),
  range:z.object({start:z.int().min(0),end:z.int().positive()}).strict().nullable(),
}).strict();
export const workspacePayload = z.object({
  markers:z.array(marker).max(50).refine(rows=>new Set(rows.map(m=>m.id)).size===rows.length).optional(),
  speakerFork:z.object({changes:roleChanges,edited:z.string().max(100000).optional()}).strict().nullable().optional(),
  previousSpeakerDrafts:z.array(z.object({note:z.string().min(1).max(100000),changes:roleChanges}).strict()).max(5).optional(),
  intakeSelection: intakeSelection.nullable().optional(),
  captureMode: z.enum(CAPTURE_MODES).optional(),
  visitContext: visitContextSchema.nullable().optional(),
  transcript: z.string().max(200000),
  note: z.string().max(100000),
  aiDraft: z.string().max(100000),
  turns: z.array(z.object({
    speaker: z.enum(['clinician', 'patient', 'interpreter', 'other']), text: z.string().max(200000),
    participant: z.string().trim().min(1).max(80).optional(),
  }).strict()).max(2000),
  preferences: z.object({ templateId: z.string().uuid().nullable(), encounterLanguage: z.union([language, z.literal('mul')]), noteLanguage: language }).strict(),
  sections: z.array(z.object({ heading: z.string().min(1).max(100), instruction: z.string().max(2000).optional(),
    role: z.enum(['subjective','objective','assessment','plan']).optional(), text: z.string().max(100000).optional() }).strict()).max(20),
  templateName: z.string().max(200).nullable(),
  problemVisit: z.array(z.string().trim().min(1).max(48).regex(/^[^\r\n:]+$/)).max(5)
    .refine(names => new Set(names.map(name => name.toLowerCase())).size === names.length, 'Problem labels must be distinct').nullable().optional(),
  isDraft: z.boolean(),
  lockedSections: z.array(z.string().min(1).max(100)).max(20),
  includedRecordingIds: z.array(z.string().uuid()).max(30),
  // How many leading segments of each included recording are in the transcript.
  // Absent on workspaces saved before it existed, which meant "all of them".
  includedSegments: z.record(z.string().uuid(), z.number().int().min(0).max(2000))
    .refine(value => Object.keys(value).length <= 30, 'Too many recordings').optional(),
  review: reviewCheckpoint.nullable(),
}).strict().refine(v=>!v.speakerFork||(v.note.trim().length>0&&v.turns.length>0&&v.speakerFork.changes.every(c=>c.index<v.turns.length)),'Invalid correction source')
  .refine(v=>!v.markers || v.markers.every(({range:r})=>!r || (r.end>r.start && r.end<=v.transcript.length &&
    r.end-r.start<=600 && !!v.transcript.slice(r.start,r.end).trim())), 'Invalid transcript marker')
  .refine(value => Buffer.byteLength(JSON.stringify(value)) <= MAX_WORKSPACE_BYTES, 'Workspace is too large');

export const phraseInput = z.object({
  spokenTrigger: z.string().transform(s=>s.normalize('NFKC').trim().replace(/\s+/gu,' ')).pipe(z.string().min(1).max(60).regex(/^[\p{L}\p{M}\p{N}][\p{L}\p{M}\p{N} '-]*$/u)).nullable().optional(),
  shortcut: z.string().regex(/^\.[a-z][a-z0-9_-]{0,39}$/),
  body: z.string().min(1).max(5000).refine(value => value.trim().length > 0),
}).strict();

export const workspaceNote = z.object({
  chief_complaint: z.string().max(200).nullable(), notes: z.string().min(1).max(100000),
  diagnosis: z.string().max(100000).nullable(), treatment_plan: z.string().max(100000).nullable(),
  audio_path: z.string().max(1024).nullable(), audio_duration_seconds: z.number().nonnegative().max(14400).nullable(),
  sections: z.array(z.object({ heading: z.string().max(100), text: z.string().max(100000), role: z.enum(['subjective','objective','assessment','plan']).optional() })).max(20).nullable(),
});
