import { z } from 'zod';
import { SUPPORTED_LANGUAGE_CODES } from '../ai/language.js';

const language = z.string().refine(value => SUPPORTED_LANGUAGE_CODES.has(value)).nullable();
const reviewCheckpoint = z.object({
  sourceKey: z.string().max(250000), checkedNote: z.string().max(100000),
  claims: z.array(z.object({ text: z.string().max(10000), evidence: z.string().max(10000),
    section: z.enum(['subjective','objective','assessment','plan','other']), status: z.enum(['supported','chart','unsupported','contradicted']), evidenceVerified: z.boolean().optional() }).strict()).max(500),
  omissions: z.array(z.object({ summary: z.string().max(10000), quote: z.string().max(10000), category: z.enum(['allergy','medication','symptom','measurement','follow-up','other']) }).strict()).max(100),
  inconclusive: z.boolean(),
  marks: z.array(z.tuple([z.string().max(20000), z.object({ statement: z.string().max(10000), kind: z.enum(['contradicted','unsupported','omission']) }).strict()])).max(600),
}).strict();
export const workspacePayload = z.object({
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
  isDraft: z.boolean(),
  lockedSections: z.array(z.string().min(1).max(100)).max(20),
  includedRecordingIds: z.array(z.string().uuid()).max(30),
  review: reviewCheckpoint.nullable(),
}).strict().refine(value => JSON.stringify(value).length <= 350000, 'Workspace is too large');

export const phraseInput = z.object({
  shortcut: z.string().regex(/^\.[a-z][a-z0-9_-]{0,39}$/),
  body: z.string().min(1).max(5000).refine(value => value.trim().length > 0),
}).strict();

export const workspaceNote = z.object({
  chief_complaint: z.string().max(200).nullable(), notes: z.string().min(1).max(100000),
  diagnosis: z.string().max(100000).nullable(), treatment_plan: z.string().max(100000).nullable(),
  audio_path: z.string().max(1024).nullable(), audio_duration_seconds: z.number().nonnegative().max(14400).nullable(),
  sections: z.array(z.object({ heading: z.string().max(100), text: z.string().max(100000) })).max(20).nullable(),
});
