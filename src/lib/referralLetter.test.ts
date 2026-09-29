import { describe, expect, it } from 'vitest';
import {
  buildReferralLetter,
  referralFileName,
  referralLetterProblems,
  specialtyLabel,
  splitList,
  withTitle,
  type ReferralLetterInput,
} from './referralLetter';

/**
 * The words that go to a specialist, and what they must not say.
 *
 * The screen this replaces wrote "Results attached" and "Please see attached
 * records" into every letter, though nothing is ever attached; left allergies
 * out altogether; and signed a letter "Physician" when the profile had no name.
 * Each of those is pinned here as a thing the text cannot contain.
 */

const NOON_UTC = new Date('2026-09-29T16:00:00Z');

function input(over: Partial<ReferralLetterInput> = {}): ReferralLetterInput {
  return {
    language: 'en',
    now: NOON_UTC,
    sender: { name: 'Alice Okonkwo', specialty: 'Family Medicine', licence: '12345' },
    recipient: { specialty: 'Cardiology', doctor: 'Dr. Smith' },
    patient: { name: 'Margaret Adeyemi', dateOfBirth: '1962-04-11' },
    urgency: 'soon',
    reason: 'Exertional chest tightness for three weeks.',
    history: 'Hypertension; former smoker.',
    allergies: ['Penicillin'],
    medications: ['Ramipril 5 mg daily'],
    investigations: 'ECG 2026-09-20: sinus rhythm, no acute changes.',
    ...over,
  };
}

describe('buildReferralLetter', () => {
  it('writes the whole letter in English', () => {
    expect(buildReferralLetter(input())).toBe(
      [
        'REFERRAL LETTER',
        'Date: September 29, 2026',
        'From:\nDr. Alice Okonkwo\nFamily Medicine\nLicence no. 12345',
        'To:\nDr. Smith\nCardiology',
        'Re: Margaret Adeyemi\nDate of birth: 1962-04-11',
        'Urgency: Soon (within 2 weeks)',
        'Dear colleague,',
        'I am referring the patient named above to Cardiology for assessment and management.',
        'Reason for referral\nExertional chest tightness for three weeks.',
        'Relevant history\nHypertension; former smoker.',
        'Allergies\nPenicillin',
        'Current medications\nRamipril 5 mg daily',
        'Investigations and results\nECG 2026-09-20: sinus rhythm, no acute changes.',
        'Please send your findings and recommendations to me, and contact me if you need more information.',
        'Thank you for seeing this patient.',
        'Sincerely,\nDr. Alice Okonkwo\nFamily Medicine',
      ].join('\n\n'),
    );
  });

  it('never says anything is attached', () => {
    const bare = buildReferralLetter(input({ history: '', investigations: '', allergies: [], medications: [] }));
    expect(bare).not.toMatch(/attach/i);
    // A section with nothing to say is left out, not filled with reassurance.
    expect(bare).not.toContain('Investigations and results');
    expect(bare).not.toContain('Relevant history');
  });

  it('says "none recorded in the chart" for an empty allergy or medication list, never "no known allergies"', () => {
    const letter = buildReferralLetter(input({ allergies: [], medications: ['  ', ''] }));
    expect(letter).toContain('Allergies\nNone recorded in the chart');
    expect(letter).toContain('Current medications\nNone recorded in the chart');
    expect(letter).not.toMatch(/no known|NKDA/i);
  });

  it('lists every allergy on its own line', () => {
    expect(buildReferralLetter(input({ allergies: ['Penicillin', ' Sulfa ', ''] }))).toContain('Allergies\nPenicillin\nSulfa');
  });

  it('dates the letter by the clinic day, not the browser or UTC', () => {
    // 01:30 UTC on the 30th is still the evening of the 29th in Toronto.
    const late = buildReferralLetter(input({ now: new Date('2026-09-30T01:30:00Z') }));
    expect(late).toContain('Date: September 29, 2026');
  });

  it('does not double a title the name already has', () => {
    expect(withTitle('Alice Okonkwo')).toBe('Dr. Alice Okonkwo');
    expect(withTitle('Dr. Alice Okonkwo')).toBe('Dr. Alice Okonkwo');
    expect(withTitle('  Dre Marie Tremblay ')).toBe('Dre Marie Tremblay');
    expect(withTitle('Draper Jones')).toBe('Dr. Draper Jones');
    expect(buildReferralLetter(input({ sender: { name: 'Dr. Alice Okonkwo' } }))).not.toContain('Dr. Dr.');
  });

  it('addresses the specialty when no doctor is named', () => {
    expect(buildReferralLetter(input({ recipient: { specialty: 'Dermatology' } }))).toContain('To:\nSpecialist\nDermatology');
  });

  it('carries the urgency in words the specialist can act on', () => {
    expect(buildReferralLetter(input({ urgency: 'urgent' }))).toContain('Urgency: Urgent (within 48 hours)');
    expect(buildReferralLetter(input({ urgency: 'routine' }))).toContain('Urgency: Routine');
  });

  it('leaves out the licence line and date of birth when there are none', () => {
    const letter = buildReferralLetter(input({ sender: { name: 'Alice Okonkwo' }, patient: { name: 'Margaret Adeyemi' } }));
    expect(letter).not.toContain('Licence');
    expect(letter).not.toContain('Date of birth');
  });

  it('keeps a typed specialty exactly as typed', () => {
    expect(buildReferralLetter(input({ recipient: { specialty: 'Sports Medicine' } }))).toContain(
      'referring the patient named above to Sports Medicine for',
    );
  });

  it('keeps the clinician\'s own line breaks', () => {
    expect(buildReferralLetter(input({ reason: 'Line one.\nLine two.' }))).toContain('Reason for referral\nLine one.\nLine two.');
  });
});

describe('the letter in French', () => {
  const french = buildReferralLetter(input({ language: 'fr' }));

  it('is a demande de consultation with the specialty, urgency and closing in French', () => {
    expect(french).toContain('DEMANDE DE CONSULTATION');
    expect(french).toContain('Cardiologie');
    expect(french).toContain('Chère consœur, cher confrère,');
    expect(french).toContain('Bientôt (dans les 2 semaines)');
    expect(french).toContain('Motif de la consultation\nExertional chest tightness for three weeks.');
    expect(french).toContain('Cordialement,');
    // The clinician's own words are not touched.
    expect(french).toContain('Ramipril 5 mg daily');
  });

  it('dates the letter in French and puts a no-break space before each colon', () => {
    expect(french).toContain('Date\u00a0: 29 septembre 2026');
    expect(french).toContain('De\u00a0:');
    expect(french).toContain('Objet\u00a0: Margaret Adeyemi');
    expect(french).toContain('Degré d’urgence\u00a0: Bientôt');
  });

  it('says nothing is recorded, in French, rather than "aucune allergie"', () => {
    const none = buildReferralLetter(input({ language: 'fr', allergies: [] }));
    expect(none).toContain('Allergies\nAucun élément consigné au dossier');
    expect(none).not.toMatch(/aucune allergie/i);
  });
});

describe('specialtyLabel', () => {
  it('translates a listed specialty and leaves a typed one alone', () => {
    const fr = (s: string) => ({ Cardiology: 'Cardiologie', 'General Surgery': 'Chirurgie générale' } as Record<string, string>)[s] ?? s;
    expect(specialtyLabel('Cardiology', fr)).toBe('Cardiologie');
    expect(specialtyLabel('General Surgery', fr)).toBe('Chirurgie générale');
    expect(specialtyLabel('Sports Medicine', fr)).toBe('Sports Medicine');
  });
});

describe('referralLetterProblems', () => {
  const ok = { sender: { name: 'A' }, recipient: { specialty: 'Cardiology' }, patient: { name: 'P' }, reason: 'r' };

  it('is empty when the letter can be written', () => {
    expect(referralLetterProblems(ok)).toEqual([]);
  });

  it('names everything missing, in the order the screen asks for it, and treats blanks as missing', () => {
    expect(
      referralLetterProblems({ sender: { name: ' ' }, recipient: { specialty: '' }, patient: { name: '' }, reason: '  ' }),
    ).toEqual(['patient', 'specialty', 'reason', 'sender']);
  });

  it('refuses a letter with no signer instead of signing it "Physician"', () => {
    expect(referralLetterProblems({ ...ok, sender: { name: '' } })).toEqual(['sender']);
  });
});

describe('helpers', () => {
  it('splits a list on commas, semicolons and line breaks', () => {
    expect(splitList('Penicillin, Sulfa;\nLatex ,, ')).toEqual(['Penicillin', 'Sulfa', 'Latex']);
    expect(splitList('')).toEqual([]);
  });

  it('names the file without spaces, accents or anything unsafe', () => {
    expect(referralFileName('Zoë O\'Brien-Smith', NOON_UTC)).toBe('referral-Zoe-O-Brien-Smith-2026-09-29.txt');
    expect(referralFileName('   ', NOON_UTC)).toBe('referral-patient-2026-09-29.txt');
    expect(referralFileName('../../etc/passwd', NOON_UTC)).toBe('referral-etc-passwd-2026-09-29.txt');
  });
});
