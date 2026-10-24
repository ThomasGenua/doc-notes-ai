import { describe, it, expect } from 'vitest';
import {
  DISPOSITIONS,
  defaultSelected,
  dispositionLabel,
  dispositionReason,
  fingerprintOf,
  isProposable,
  verifyActions,
  type ActionDisposition,
  type RawAction,
} from './followUpActions';
import type { ReviewSource } from './sourceLocator';
import { uiMessage, type Translate } from './uiMessages';

const NOTE_TEXT = [
  'ASSESSMENT: Likely musculoskeletal chest pain.',
  '',
  'PLAN:',
  '- I will refer him to cardiology to rule out an ischaemic cause.',
  '- Patient will book his own physiotherapy through the community clinic.',
  '- Consider an exercise stress test if the cardiology opinion is inconclusive.',
  '- If the pain persists beyond two weeks, we will arrange a chest X-ray.',
  '- ECG done today in clinic, normal.',
  '- Offered the influenza vaccine; patient declined.',
  '- Return immediately if the pain becomes crushing or radiates to the jaw.',
  '- Review in two weeks.',
].join('\n');

const NOTE_SOURCE: ReviewSource = {
  id: 'note',
  kind: 'chart',
  label: 'Signed note',
  text: NOTE_TEXT,
};

function action(overrides: Partial<RawAction> = {}): RawAction {
  return {
    disposition: 'clinic-commitment',
    taskType: 'referral',
    title: 'Refer to cardiology',
    description: '',
    quote: 'I will refer him to cardiology',
    timingText: '',
    ambiguity: '',
    ...overrides,
  };
}

describe('what each disposition is allowed to become', () => {
  it('only pre-selects an explicit clinic commitment', () => {
    // The failure this prevents: a clinician presses Create on a pre-ticked
    // list and finds it queued a referral the note only considered.
    expect(DISPOSITIONS.filter(defaultSelected)).toEqual(['clinic-commitment']);
  });

  it('will not turn a consideration into an instruction on its own', () => {
    // "Consider an exercise stress test" is a thought, not an order. It stays
    // visible and selectable, so a clinician who does want it can say so.
    expect(isProposable('considered')).toBe(true);
    expect(defaultSelected('considered')).toBe(false);
    expect(dispositionReason('considered')).toMatch(/instruction/i);
  });

  it('does not hand the patient’s errands to the clinician', () => {
    expect(defaultSelected('patient-responsibility')).toBe(false);
    expect(dispositionReason('patient-responsibility')).toMatch(/patient/i);
  });

  it('refuses to schedule return precautions at all', () => {
    // A task saying "return if fever develops" is due on a day that may never
    // come, and ages into an overdue item nobody can close.
    expect(isProposable('return-precaution')).toBe(false);
    expect(dispositionReason('return-precaution')).toMatch(/never happen/i);
  });

  it('refuses to create work for what is already done or refused', () => {
    expect(isProposable('completed')).toBe(false);
    expect(isProposable('declined')).toBe(false);
    expect(dispositionReason('completed')).toMatch(/already done/i);
    expect(dispositionReason('declined')).toMatch(/contradict/i);
  });

  it('offers a conditional action but does not select it', () => {
    expect(isProposable('conditional')).toBe(true);
    expect(defaultSelected('conditional')).toBe(false);
    expect(dispositionReason('conditional')).toMatch(/condition/i);
  });

  it('gives every disposition its own reason, so no row is unexplained', () => {
    const reasons = DISPOSITIONS.map((d) => dispositionReason(d));
    expect(new Set(reasons).size).toBe(DISPOSITIONS.length);
    for (const reason of reasons) expect(reason.length).toBeGreaterThan(20);
  });

  it('words the label and reason in the translator’s language', () => {
    const french: Translate = (source, params) => uiMessage('fr', source, params);
    expect(dispositionLabel('considered', french)).toBe('Envisagé seulement');
    expect(dispositionLabel('considered')).toBe('Considered only');
    expect(dispositionReason('considered', french)).toMatch(/^La note a envisagé ceci sans s’y engager\./);
  });
});

describe('verifyActions', () => {
  it('locates a real quote in the note', () => {
    const [proposal] = verifyActions([action()], NOTE_SOURCE);
    expect(proposal.match.status).toBe('located');
    expect(proposal.citationFailed).toBe(false);
  });

  it('marks a quote that is not in the note rather than displaying it', () => {
    // The model is the thing being checked, so it cannot also be the witness.
    // A fabricated quote printed where a clinician reads for evidence is worse
    // than no quote at all, because it looks like it worked.
    const [proposal] = verifyActions(
      [action({ quote: 'I will refer him to neurology urgently' })],
      NOTE_SOURCE,
    );
    expect(proposal.citationFailed).toBe(true);
  });

  it('does not treat a missing quote as a failed citation', () => {
    // Offering no quote is allowed by the prompt and is a weaker proposal, not
    // a broken one. Conflating the two would put a warning on the honest case.
    const [proposal] = verifyActions([action({ quote: '' })], NOTE_SOURCE);
    expect(proposal.match.status).toBe('no-quote');
    expect(proposal.citationFailed).toBe(false);
  });

  it('keeps an unrecognised disposition out of the pre-selected set', () => {
    // A new or malformed label must not arrive ticked. This is the one
    // direction the default may not fail in.
    const [proposal] = verifyActions([action({ disposition: 'definitely-do-it' })], NOTE_SOURCE);
    expect(proposal.disposition).toBe('considered');
    expect(defaultSelected(proposal.disposition)).toBe(false);
  });

  it('falls back to a general task type rather than guessing a clinical one', () => {
    const [proposal] = verifyActions([action({ taskType: 'surgery' })], NOTE_SOURCE);
    expect(proposal.taskType).toBe('general');
  });

  it('carries the documented timing wording through untouched', () => {
    const [proposal] = verifyActions([action({ timingText: 'in two weeks' })], NOTE_SOURCE);
    expect(proposal.timingText).toBe('in two weeks');
  });
});

describe('fingerprintOf', () => {
  it('is stable across a repeated extraction of the same action', () => {
    // What makes re-running the extraction safe: the same action proposes the
    // same identity, and the server refuses the duplicate.
    expect(fingerprintOf({ title: 'Refer to cardiology', quote: 'I will refer him to cardiology' }))
      .toBe(fingerprintOf({ title: 'refer to  cardiology ', quote: 'I will refer him to cardiology' }));
  });

  it('keeps two referrals to different services apart', () => {
    // The rule that matters more than deduplication: distinct actions must not
    // be merged because their wording is alike. Losing one is clinical.
    const cardiology = fingerprintOf({ title: 'Refer to cardiology', quote: 'refer to cardiology' });
    const respirology = fingerprintOf({ title: 'Refer to respirology', quote: 'refer to respirology' });
    expect(cardiology).not.toBe(respirology);
  });

  it('keeps two actions documented in one sentence apart', () => {
    // The quote alone would merge these, which is why the title is in the key.
    const sentence = 'refer to cardiology and book bloods';
    expect(fingerprintOf({ title: 'Refer to cardiology', quote: sentence }))
      .not.toBe(fingerprintOf({ title: 'Book bloods', quote: sentence }));
  });

  it('keeps two identically-named actions from different passages apart', () => {
    // And the title alone would merge these, which is why the quote is too.
    expect(fingerprintOf({ title: 'Chase result', quote: 'chase the ECG result' }))
      .not.toBe(fingerprintOf({ title: 'Chase result', quote: 'chase the biopsy result' }));
  });
});

describe('the whole plan, classified', () => {
  it('proposes the commitment and holds back everything else', () => {
    // The end-to-end shape of requirement 2, on one realistic plan: nine
    // documented lines, one of which is work the clinic owes.
    const raw: RawAction[] = [
      action({ disposition: 'clinic-commitment', title: 'Refer to cardiology' }),
      action({
        disposition: 'patient-responsibility',
        title: 'Book physiotherapy',
        quote: 'Patient will book his own physiotherapy',
      }),
      action({
        disposition: 'considered',
        title: 'Exercise stress test',
        quote: 'Consider an exercise stress test',
      }),
      action({
        disposition: 'conditional',
        title: 'Chest X-ray if pain persists beyond two weeks',
        quote: 'If the pain persists beyond two weeks, we will arrange a chest X-ray',
      }),
      action({ disposition: 'completed', title: 'ECG', quote: 'ECG done today in clinic, normal' }),
      action({
        disposition: 'declined',
        title: 'Influenza vaccine',
        quote: 'Offered the influenza vaccine; patient declined',
      }),
      action({
        disposition: 'return-precaution',
        title: 'Return if pain becomes crushing',
        quote: 'Return immediately if the pain becomes crushing',
      }),
    ];

    const proposals = verifyActions(raw, NOTE_SOURCE);

    // Every quote came from the note, so nothing is flagged.
    expect(proposals.filter((p) => p.citationFailed)).toEqual([]);

    const preselected = proposals.filter((p) => defaultSelected(p.disposition));
    expect(preselected.map((p) => p.title)).toEqual(['Refer to cardiology']);

    // The conditional one keeps its condition in the title, so creating it
    // cannot turn "if it persists" into "do it".
    const conditional = proposals.find((p) => p.disposition === 'conditional')!;
    expect(conditional.title).toMatch(/if pain persists/i);

    // Nothing already done or refused can be created at all.
    expect(proposals.filter((p) => !isProposable(p.disposition)).map((p) => p.disposition).sort())
      .toEqual(['completed', 'declined', 'return-precaution']);
  });
});
