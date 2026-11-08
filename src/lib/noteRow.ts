import type { Database } from '@/integrations/supabase/types';
import type { PatientNote } from '@/types/medical';
import { fromDbStatus } from './noteStatus';
import { normalizeTurns } from './scribe';
import { SECTION_ROLES, type SectionRole } from './noteTemplate';

// The generated table type lags the standalone API's schema; these columns
// exist server-side (server/migrations) and are optional here until it catches up.
export type PatientNoteRow = Database['public']['Tables']['patient_notes']['Row'] & {
  transcript_turns?: unknown; appointment_id?: string | null; audio_path?: string | null;
  template_name?: string | null; encounter_language?: string | null; note_language?: string | null;
  signed_at?: string | null; signed_by?: string | null; content_hash?: string | null; version?: number | null;
  ai_draft?: unknown; sections?: unknown; [key: string]: unknown;
};

/**
 * The note's own sections, as stored: `{ heading, text }` pairs in template
 * order. Anything else — a non-array, a row missing its text — is dropped
 * rather than guessed at, and a note with none simply has no sections.
 */
function storedSections(raw: unknown): PatientNote['sections'] {
  if (!Array.isArray(raw)) return undefined;
  const sections = raw.flatMap((item) => {
    if (typeof item !== 'object' || item === null) return [];
    const { heading, text, role } = item as { heading?: unknown; text?: unknown; role?: unknown };
    return typeof heading === 'string' && heading.trim() && typeof text === 'string' ? [{ heading, text,
      ...(typeof role === 'string' && (SECTION_ROLES as readonly string[]).includes(role) ? { role: role as SectionRole } : {}) }] : [];
  });
  return sections.length ? sections : undefined;
}

/**
 * One `patient_notes` row as the application's note.
 *
 * Shared by the notes list and by opening a note that is not in it (a note the
 * scribe attached a moment ago, a link from Finish my day). The list used to
 * map its own copy and leave out the sections, template name and the two
 * languages — so a note opened from the list could not take a critical fact
 * ("Add to note" had no heading to target), lost the correction buttons in the
 * source review, regenerated without its language instruction and signed under
 * the generic name "Clinical note". Two mappers drift; one cannot.
 */
export function noteFromRow(n: PatientNoteRow): PatientNote {
  const turns = normalizeTurns(n.transcript_turns);
  return {
    id: n.id,
    patientId: n.patient_id || undefined,
    appointmentId: n.appointment_id || undefined,
    patientName: n.patient_name,
    chiefComplaint: n.chief_complaint || '',
    notes: n.notes || '',
    diagnosis: n.diagnosis || undefined,
    treatmentPlan: n.treatment_plan || undefined,
    followUpDate: n.follow_up_date ? new Date(n.follow_up_date) : undefined,
    createdAt: new Date(n.created_at),
    updatedAt: new Date(n.updated_at),
    status: fromDbStatus(n.status),
    transcript: n.transcript || undefined,
    transcriptTurns: turns.length ? turns : undefined,
    audioPath: n.audio_path || undefined,
    audioDurationSeconds: (n.audio_duration_seconds as number | null | undefined) ?? undefined,
    rejectionReason: n.rejection_reason || undefined,
    regeneratedAt: n.regenerated_at ? new Date(n.regenerated_at) : undefined,
    aiDraft: (n.ai_draft as string | null | undefined) || undefined,
    sections: storedSections(n.sections),
    templateName: n.template_name || undefined,
    encounterLanguage: n.encounter_language || undefined,
    noteLanguage: n.note_language || undefined,
    signedAt: n.signed_at ? new Date(n.signed_at) : undefined,
    signedBy: n.signed_by || undefined,
    contentHash: n.content_hash || undefined,
    version: n.version ?? undefined,
  };
}
