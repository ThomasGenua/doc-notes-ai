import { z } from 'zod';

/** Pure input bounds: validating a snapshot does not require a database. */
export const letterInput = z.object({
  id: z.string().uuid(), patientId: z.string().uuid(),
  kind: z.enum(['referral_letter', 'work_note', 'completed_form', 'lab_requisition']),
  title: z.string().trim().min(1).max(300),
  text: z.string().min(1).max(100000).refine(value => value.trim().length > 0),
  fileName: z.string().min(1).max(200).regex(/^[^/\\\r\n]+\.txt$/),
  recipient: z.string().max(300),
  documentLanguage: z.enum(['en', 'fr']).optional(),
  draftId: z.string().uuid().nullable().optional(),
  derivedFromId: z.string().uuid().nullable().optional(),
  sourceNoteId: z.string().uuid().nullable().optional(),
  contactId: z.string().uuid().nullable().optional(),
  templateId: z.string().uuid().nullable().optional(),
  templateVersion: z.number().int().positive().nullable().optional(),
  templateName: z.string().max(200).optional(),
  fields: z.record(z.string(), z.unknown()).optional(),
  attachmentIds: z.array(z.string().uuid()).max(20).optional(),
  applySignature: z.boolean().optional(),
}).strict();

const draftFields = {
  id: z.string().uuid(),
  patientId: z.string().uuid(),
  expectedVersion: z.number().int().min(0).max(1_000_000),
  mutationId: z.string().uuid(),
  kind: z.enum(['referral_letter', 'work_note']),
  title: z.string().max(300).optional(),
  text: z.string().max(100000).optional(),
  fileName: z.string().max(200).optional(),
  documentLanguage: z.enum(['en', 'fr']).optional(),
  recipient: z.string().max(300).optional(),
  contactId: z.string().uuid().nullable().optional(),
  contactSnapshot: z.record(z.string(), z.string()).optional(),
  templateId: z.string().uuid().nullable().optional(),
  templateVersion: z.number().int().positive().nullable().optional(),
  templateName: z.string().max(200).optional(),
  sourceNoteId: z.string().uuid().nullable().optional(),
  fields: z.record(z.string(), z.unknown()).optional(),
  attachmentIds: z.array(z.string().uuid()).max(20).optional(),
  derivedFromLetterId: z.string().uuid().nullable().optional(),
  applySignature: z.boolean().optional(),
  allowArchivedContact: z.boolean().optional(),
};

export const draftSaveInput = z.object(draftFields).strict();

export const contactInput = z.object({
  id: z.string().uuid(),
  expectedVersion: z.number().int().min(0).max(1_000_000),
  mutationId: z.string().uuid(),
  name: z.string().trim().min(1).max(200),
  organization: z.string().max(200).optional(),
  specialty: z.string().max(120).optional(),
  address: z.string().max(500).optional(),
  phone: z.string().max(40).optional(),
  fax: z.string().max(40).optional(),
  notes: z.string().max(2000).optional(),
  requirements: z.string().max(2000).optional(),
  favorite: z.boolean().optional(),
  lastVerifiedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  confirmDuplicate: z.boolean().optional(),
}).strict();
