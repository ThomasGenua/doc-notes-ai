import { describe, expect, it } from 'vitest';
import { noteFromRow, type PatientNoteRow } from './noteRow';

const row = (over: Partial<PatientNoteRow> = {}): PatientNoteRow => ({
  ai_draft: 'SUBJECTIVE: draft', appointment_id: 'appt-1', audio_duration_seconds: 120, audio_path: 'u/a.wav', chief_complaint: 'Cough',
  content_hash: null, created_at: '2026-09-01T10:00:00Z', diagnosis: 'Bronchitis', encounter_language: 'fr', follow_up_date: null, id: 'note-1', intake_context: null,
  note_language: 'fr', notes: 'Subjective:\nToux', patient_id: 'pat-1', patient_name: 'Ada Okoye', physician_id: 'phys-1', regenerated_at: null,
  rejection_reason: null, sections: [{ heading: 'Subjective', text: 'Toux' }, { heading: 'Plan', text: 'Repos' }], signed_at: null, signed_by: null,
  status: 'soap_pending', template_name: 'Consultation', transcript: 'Bonjour', transcript_turns: [{ speaker: 'patient', text: 'Bonjour' }],
  treatment_plan: 'Repos', updated_at: '2026-09-01T10:05:00Z', version: 3, ...over,
});

describe('noteFromRow', () => {
  it('keeps the sections, template name and both languages a note was saved with', () => {
    const note = noteFromRow(row());
    expect(note.sections).toEqual([{ heading: 'Subjective', text: 'Toux' }, { heading: 'Plan', text: 'Repos' }]);
    expect(note.templateName).toBe('Consultation');
    expect(note.noteLanguage).toBe('fr');
    expect(note.encounterLanguage).toBe('fr');
    expect(note.status).toBe('pending_review');
    expect(note.transcriptTurns).toEqual([{ speaker: 'patient', text: 'Bonjour' }]);
    expect(note.version).toBe(3);
  });

  it('leaves absent columns undefined rather than empty', () => {
    const note = noteFromRow(row({ sections: null, template_name: null, note_language: null, encounter_language: null, appointment_id: null, transcript_turns: null }));
    expect(note.sections).toBeUndefined();
    expect(note.templateName).toBeUndefined();
    expect(note.noteLanguage).toBeUndefined();
    expect(note.encounterLanguage).toBeUndefined();
    expect(note.appointmentId).toBeUndefined();
    expect(note.transcriptTurns).toBeUndefined();
  });

  it('drops stored sections that are not heading and text pairs', () => {
    expect(noteFromRow(row({ sections: 'nope' as never })).sections).toBeUndefined();
    expect(noteFromRow(row({ sections: [{ heading: 'Plan' }, null, { heading: '  ', text: 'x' }, { heading: 'Assessment', text: 'ok' }] as never })).sections)
      .toEqual([{ heading: 'Assessment', text: 'ok' }]);
  });

  it('carries the signature fields that lock a note', () => {
    const note = noteFromRow(row({ status: 'approved', signed_at: '2026-09-01T11:00:00Z', signed_by: 'phys-1', content_hash: 'abc' }));
    expect(note.signedAt).toEqual(new Date('2026-09-01T11:00:00Z'));
    expect(note.signedBy).toBe('phys-1');
    expect(note.contentHash).toBe('abc');
  });
  it('retains explicit problem roles without guessing roles from headings', () => {
    expect(noteFromRow(row({ sections: [{ heading: 'P1 — Topic — Plan', text: 'Original AI text', role: 'plan' },
      { heading: 'Management', text: 'Other', role: 'not-a-role' }] as never })).sections)
      .toEqual([{ heading: 'P1 — Topic — Plan', text: 'Original AI text', role: 'plan' }, { heading: 'Management', text: 'Other' }]);
  });
});
