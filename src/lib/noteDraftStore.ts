/**
 * Reading and writing the unsaved edits on a note.
 *
 * Every call is checked. An autosave that fails quietly is worse than none at
 * all: the clinician keeps typing on the strength of a "saved" they were never
 * entitled to.
 */
import { supabase } from '@/integrations/supabase/client';
import type { DraftFields, StoredDraft } from './noteDraft';

type Result<T> = { data: T | null; error: { message: string } | null };

interface DraftRow {
  note_id: string;
  chief_complaint: string | null;
  notes: string | null;
  transcript: string | null;
  base_version: number | null;
  updated_at: string;
}

function toDraft(row: DraftRow): StoredDraft {
  return {
    noteId: row.note_id,
    chiefComplaint: row.chief_complaint ?? '',
    notes: row.notes ?? '',
    transcript: row.transcript ?? '',
    baseVersion: row.base_version,
    updatedAt: row.updated_at,
  };
}

export async function fetchDraft(noteId: string): Promise<Result<StoredDraft | null>> {
  const { data, error } = await supabase
    .from('note_drafts')
    .select('note_id, chief_complaint, notes, transcript, base_version, updated_at')
    .eq('note_id', noteId)
    .maybeSingle();
  if (error) return { data: null, error: { message: error.message } };
  return { data: data ? toDraft(data as DraftRow) : null, error: null };
}

/**
 * Replaces the draft for a note.
 *
 * One row per note, so this is an upsert on the primary key rather than an
 * insert: a second draft for the same note would be a second answer to what is
 * unsaved, and nothing could say which was right.
 */
export async function saveDraft(args: {
  noteId: string;
  physicianId: string;
  baseVersion: number | null;
  fields: DraftFields;
}): Promise<Result<true>> {
  const { error } = await supabase.from('note_drafts').upsert(
    {
      note_id: args.noteId,
      physician_id: args.physicianId,
      chief_complaint: args.fields.chiefComplaint,
      notes: args.fields.notes,
      transcript: args.fields.transcript,
      base_version: args.baseVersion,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'note_id' },
  );
  if (error) return { data: null, error: { message: error.message } };
  return { data: true, error: null };
}

/**
 * Removes the draft.
 *
 * Called when the note is saved — the edits are in the record, so the draft is
 * no longer unsaved work — and when the clinician discards it.
 */
export async function deleteDraft(noteId: string): Promise<Result<true>> {
  const { error } = await supabase.from('note_drafts').delete().eq('note_id', noteId);
  if (error) return { data: null, error: { message: error.message } };
  return { data: true, error: null };
}
