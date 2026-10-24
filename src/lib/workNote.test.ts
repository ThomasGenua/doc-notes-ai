import { describe, expect, it } from 'vitest';
import { attestedAbsence, attestedPurpose, buildWorkNote, calendarDayLong, isCalendarDay, workNoteFileName, workNoteProblems, type WorkNoteInput } from './workNote';

/**
 * What a patient hands an employer or a school, and what it must not say.
 *
 * The recipient is not a clinician. The note says who was seen and when, that
 * the clinician is vouching for it, and — only if the clinician chose to — that
 * the patient is excused between two days. It says nothing about why unless the
 * clinician types it, and it never names a pronoun.
 */

const NOW = new Date('2026-09-29T16:00:00Z');

function input(over: Partial<WorkNoteInput> = {}): WorkNoteInput {
  return {
    language: 'en',
    now: NOW,
    sender: { name: 'Alice Okonkwo', specialty: 'Family Medicine', licence: '12345' },
    patient: { name: 'Margaret Adeyemi' },
    purpose: 'work',
    seenOn: '2026-09-28',
    excusedFrom: '2026-09-28',
    excusedTo: '2026-10-02',
    returnOn: '2026-10-05',
    ...over,
  };
}

describe('buildWorkNote', () => {
  it('writes the whole note in English', () => {
    expect(buildWorkNote(input({ addressee: 'Northwind Logistics', restrictions: 'No lifting over 10 kg for two weeks.' }))).toBe(
      [
        'MEDICAL NOTE',
        'Date: September 29, 2026',
        'To: Northwind Logistics',
        'Re: Margaret Adeyemi',
        'This is to confirm that Margaret Adeyemi was seen at this practice on September 28, 2026.',
        'Please excuse Margaret Adeyemi from work from September 28, 2026 to October 2, 2026, inclusive.',
        'Expected return: October 5, 2026.',
        'Restrictions or accommodations: No lifting over 10 kg for two weeks.',
        'This note states only what is written above.',
        'Sincerely,\nDr. Alice Okonkwo\nFamily Medicine\nLicence no. 12345',
      ].join('\n\n'),
    );
  });

  it('says nothing about the illness unless the clinician types it', () => {
    const note = buildWorkNote(input());
    expect(note).not.toMatch(/diagnos|condition|illness|reason|because|suffer|treat/i);
    expect(buildWorkNote(input({ details: 'Recovering from a minor procedure.' }))).toContain('Recovering from a minor procedure.');
  });

  it('never names a pronoun', () => {
    for (const language of ['en', 'fr'] as const) {
      const note = buildWorkNote(input({ language, restrictions: 'x', details: 'y' }));
      expect(note).not.toMatch(/\b(he|she|his|her|him|hers)\b/i);
    }
  });

  it('is addressed "to whom it may concern" when nobody is named', () => {
    expect(buildWorkNote(input())).toContain('To: To whom it may concern');
    expect(buildWorkNote(input({ addressee: '   ' }))).toContain('To whom it may concern');
  });

  it('leaves out the absence, the return and the restrictions when there are none, and still attests the visit', () => {
    const note = buildWorkNote(input({ excusedFrom: '', excusedTo: '', returnOn: '' }));
    expect(note).toContain('was seen at this practice on September 28, 2026.');
    expect(note).not.toMatch(/excuse|return|Restrictions/i);
  });

  it('includes the date of birth only when it is given', () => {
    expect(buildWorkNote(input())).not.toContain('Date of birth');
    expect(buildWorkNote(input({ patient: { name: 'Margaret Adeyemi', dateOfBirth: '1962-04-11' } }))).toContain('Date of birth: 1962-04-11');
  });

  it('names the setting: work, school, or usual activities', () => {
    expect(buildWorkNote(input({ purpose: 'school' }))).toContain('from school from');
    expect(buildWorkNote(input({ purpose: 'other' }))).toContain('from usual activities from');
  });

  it('gives the day it is, whatever the browser\'s time zone', () => {
    // A calendar day is not an instant: the first of March is the first of March
    // in Toronto, in Honolulu and in Auckland.
    expect(calendarDayLong('2026-03-01', 'en')).toBe('March 1, 2026');
    expect(calendarDayLong('2026-12-31', 'fr')).toBe('31 décembre 2026');
  });

  it('dates the note by the clinic day', () => {
    expect(buildWorkNote(input({ now: new Date('2026-09-30T01:30:00Z') }))).toContain('Date: September 29, 2026');
  });

  it('does not double a title', () => {
    expect(buildWorkNote(input({ sender: { name: 'Dr. Alice Okonkwo' } }))).not.toContain('Dr. Dr.');
  });

  it('leaves out the licence and specialty lines when there are none', () => {
    const note = buildWorkNote(input({ sender: { name: 'Alice Okonkwo' } }));
    expect(note.endsWith('Sincerely,\nDr. Alice Okonkwo')).toBe(true);
  });
});

describe('the note in French', () => {
  const french = buildWorkNote(input({ language: 'fr', addressee: 'Groupe Nordvent' }));

  it('is an attestation médicale with French dates, punctuation and closing', () => {
    expect(french).toContain('ATTESTATION MÉDICALE');
    expect(french).toContain('Date\u00a0: 29 septembre 2026');
    expect(french).toContain('À\u00a0: Groupe Nordvent');
    expect(french).toContain('Objet\u00a0: Margaret Adeyemi');
    expect(french).toContain('a consulté à cette clinique le 28 septembre 2026');
    expect(french).toContain('du 28 septembre 2026 au 2 octobre 2026 inclusivement');
    expect(french).toContain('Retour prévu\u00a0: 5 octobre 2026.');
    expect(french).toContain('Cordialement,');
  });

  it('is addressed "à qui de droit" when nobody is named', () => {
    expect(buildWorkNote(input({ language: 'fr' }))).toContain('À qui de droit');
  });
});

describe('workNoteProblems', () => {
  const ok = input();

  it('is empty for a complete note, with or without an absence', () => {
    expect(workNoteProblems(ok)).toEqual([]);
    expect(workNoteProblems({ ...ok, excusedFrom: '', excusedTo: '', returnOn: '' })).toEqual([]);
  });

  it('needs a patient, a real visit day and a signer, in that order', () => {
    expect(workNoteProblems({ ...ok, patient: { name: ' ' }, seenOn: '', sender: { name: '' } })).toEqual(['patient', 'seenOn', 'sender']);
    expect(workNoteProblems({ ...ok, seenOn: '2026-02-30' })).toEqual(['seenOn']);
  });

  it('wants both ends of an absence or neither, in the right order', () => {
    expect(workNoteProblems({ ...ok, excusedTo: '', returnOn: '' })).toEqual(['absenceIncomplete']);
    expect(workNoteProblems({ ...ok, excusedFrom: '', returnOn: '' })).toEqual(['absenceIncomplete']);
    expect(workNoteProblems({ ...ok, excusedFrom: '2026-10-03', returnOn: '' })).toEqual(['absenceOrder']);
    expect(workNoteProblems({ ...ok, excusedFrom: '2026-13-01', returnOn: '' })).toEqual(['absenceIncomplete']);
  });

  it('will not say a patient was seen on a day that has not come', () => {
    expect(workNoteProblems({ ...ok, today: '2026-09-29', seenOn: '2026-09-30', excusedFrom: '', excusedTo: '', returnOn: '' })).toEqual(['seenInFuture']);
    expect(workNoteProblems({ ...ok, today: '2026-09-29', seenOn: '2026-09-29', excusedFrom: '', excusedTo: '', returnOn: '' })).toEqual([]);
    // An absence that runs on past today is ordinary.
    expect(workNoteProblems({ ...ok, today: '2026-09-29', seenOn: '2026-09-29', excusedFrom: '2026-09-29', excusedTo: '2026-10-03', returnOn: '2026-10-06' })).toEqual([]);
  });

  it('accepts a single-day absence', () => {
    expect(workNoteProblems({ ...ok, excusedFrom: '2026-09-28', excusedTo: '2026-09-28', returnOn: '2026-09-29' })).toEqual([]);
  });

  it('wants a return day after the last day of the absence, and only with an absence', () => {
    expect(workNoteProblems({ ...ok, returnOn: '2026-10-02' })).toEqual(['returnBeforeEnd']);
    expect(workNoteProblems({ ...ok, returnOn: '2026-10-01' })).toEqual(['returnBeforeEnd']);
    expect(workNoteProblems({ ...ok, excusedFrom: '', excusedTo: '', returnOn: '2026-10-05' })).toEqual(['returnWithoutAbsence']);
  });
});

describe('helpers', () => {
  it('recognises only real calendar days', () => {
    expect(isCalendarDay('2026-02-28')).toBe(true);
    expect(isCalendarDay('2028-02-29')).toBe(true);
    expect(isCalendarDay('2026-02-29')).toBe(false);
    expect(isCalendarDay('2026-2-1')).toBe(false);
    expect(isCalendarDay('')).toBe(false);
    expect(isCalendarDay(undefined)).toBe(false);
  });

  it('keeps only a purpose the clinician chose', () => {
    expect(attestedPurpose('school')).toBe('school');
    expect(attestedPurpose('work')).toBe('work');
    expect(attestedPurpose('other')).toBe('other');
    expect(attestedPurpose('illness')).toBeNull();
    expect(attestedPurpose(undefined)).toBeNull();
  });

  it('attests an absence only when the clinician excused a real period', () => {
    expect(attestedAbsence({ excuse: true, excusedFrom: '2026-09-20', excusedTo: '2026-09-22', returnOn: '2026-09-23' })).toEqual({ from: '2026-09-20', to: '2026-09-22', returnOn: '2026-09-23' });
    expect(attestedAbsence({ excuse: false, excusedFrom: '2026-09-20', excusedTo: '2026-09-22', returnOn: '2026-09-23' })).toBeNull();
    expect(attestedAbsence({ excuse: true, excusedFrom: '2026-09-22', excusedTo: '2026-09-20' })).toBeNull();
    expect(attestedAbsence({ excuse: true, excusedFrom: '2026-09-20', excusedTo: '2026-09-22', returnOn: '2026-09-22' })?.returnOn).toBe('');
    expect(attestedAbsence({ excuse: true, excusedFrom: '2026-02-30', excusedTo: '2026-03-02' })).toBeNull();
  });

  it('names the file safely', () => {
    expect(workNoteFileName('Zoë O\'Brien', NOW)).toBe('medical-note-Zoe-O-Brien-2026-09-29.txt');
    expect(workNoteFileName('', NOW)).toBe('medical-note-patient-2026-09-29.txt');
  });
});
