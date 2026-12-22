/**
 * The text of a note that has not been saved for the first time.
 *
 * Unsaved edits to a saved note are kept beside it (noteDraftStore.ts). A new
 * note has no row to keep them beside, and creating the note on a timer is the
 * clinician's decision rather than ours, so nothing kept it: an idle sign-out,
 * a crash or a flat battery took the whole visit. It is kept in a table of its
 * own instead (server/migrations/0142) and offered back the next time.
 */
import { supabase } from '@/integrations/supabase/client';
import type { DraftFields } from './noteDraft';

export interface NewNoteFields extends DraftFields {
  /** The chart chosen so far, or ''. */
  patientId: string;
  /** The visit chosen so far, or ''. */
  appointmentId: string;
}

export interface NewNoteDraft extends NewNoteFields {
  id: string;
  updatedAt: string;
}

type Result<T> = { data: T | null; error: { message: string } | null };

/** Choosing a patient is a click to repeat. Words are what is worth keeping. */
export function hasWords(fields: DraftFields): boolean {
  return Boolean(fields.chiefComplaint.trim() || fields.notes.trim() || fields.transcript.trim());
}

/** Two sets of fields with the same signature are the same draft. */
export function newNoteSignature(fields: NewNoteFields): string {
  return JSON.stringify([fields.patientId, fields.appointmentId, fields.chiefComplaint, fields.notes, fields.transcript]);
}

/** The first words of it, for telling one unfinished note from another. */
export function draftExcerpt(fields: DraftFields, length = 140): string {
  const text = [fields.chiefComplaint, fields.notes || fields.transcript].map((part) => part.replace(/\s+/g, ' ').trim()).filter(Boolean).join(' · ');
  return text.length > length ? `${text.slice(0, length).trimEnd()}…` : text;
}

/** The clinician's most recent new note that was never saved, if there is one. */
export async function latestNewNoteDraft(physicianId: string): Promise<Result<NewNoteDraft | null>> {
  const { data, error } = await supabase
    .from('new_note_drafts')
    .select('id, patient_id, appointment_id, chief_complaint, notes, transcript, updated_at')
    .eq('physician_id', physicianId)
    .order('updated_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) return { data: null, error: { message: error.message } };
  if (!data) return { data: null, error: null };
  return {
    data: {
      id: data.id,
      patientId: data.patient_id ?? '',
      appointmentId: data.appointment_id ?? '',
      chiefComplaint: data.chief_complaint,
      notes: data.notes,
      transcript: data.transcript,
      updatedAt: data.updated_at,
    },
    error: null,
  };
}

/** Replaces what is kept for one editor. The id is the editor's, so a retry is the same row. */
export async function keepNewNoteDraft(physicianId: string, id: string, fields: NewNoteFields): Promise<Result<true>> {
  const { error } = await supabase.from('new_note_drafts').upsert(
    {
      id,
      physician_id: physicianId,
      patient_id: fields.patientId || null,
      appointment_id: fields.appointmentId || null,
      chief_complaint: fields.chiefComplaint,
      notes: fields.notes,
      transcript: fields.transcript,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'id' },
  );
  if (error) return { data: null, error: { message: error.message } };
  return { data: true, error: null };
}

/** Called once the note is saved, and when the clinician throws the text away. */
export async function removeNewNoteDraft(id: string): Promise<Result<true>> {
  const { error } = await supabase.from('new_note_drafts').delete().eq('id', id);
  if (error) return { data: null, error: { message: error.message } };
  return { data: true, error: null };
}
