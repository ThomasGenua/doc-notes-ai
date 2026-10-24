import { describe, it, expect } from 'vitest';
import {
  blockingIssue,
  buildDrafts,
  editDraft,
  selectable,
  selectedPayload,
  type Draft,
  type ExistingTask,
} from './followUpReview';
import { verifyActions, type RawAction } from './followUpActions';
import { addCalendarDays, clinicTodayDate } from './followUpDates';
import type { ReviewSource } from './sourceLocator';

const ENCOUNTER = '2026-09-08';
const TODAY = '2026-09-08';

const NOTE_TEXT = [
  'PLAN:',
  '- I will refer him to cardiology; review in two weeks.',
  '- Consider an exercise stress test.',
  '- Return if the pain becomes crushing.',
  '- Repeat the lipid panel soon.',
].join('\n');

const NOTE_SOURCE: ReviewSource = { id: 'note', kind: 'chart', label: 'Note', text: NOTE_TEXT };

function raw(overrides: Partial<RawAction> = {}): RawAction {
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

function draftsFor(actions: RawAction[], existing: ExistingTask[] = [], today = TODAY): Draft[] {
  return buildDrafts({
    proposals: verifyActions(actions, NOTE_SOURCE),
    encounterDate: ENCOUNTER,
    existing,
    today,
  });
}

function existingTask(fingerprint: string): ExistingTask {
  return {
    id: 'task-1',
    title: 'Refer to cardiology',
    proposal_fingerprint: fingerprint,
    due_date: null,
    status: 'pending',
    source_changed: false,
    source_note_version: 1,
  };
}

describe('what arrives selected', () => {
  it('selects an explicit commitment whose citation checked out', () => {
    const [draft] = draftsFor([raw()]);
    expect(draft.selected).toBe(true);
  });

  it('does not select a proposal whose quote is not in the note', () => {
    // It may still be a real commitment, so it is shown — but the one piece of
    // evidence for it did not check out, so it does not arrive ticked.
    const [draft] = draftsFor([raw({ quote: 'I will refer him to neurology' })]);
    expect(draft.proposal.citationFailed).toBe(true);
    expect(draft.selected).toBe(false);
  });

  it('does not re-select something already created from this note', () => {
    const proposals = verifyActions([raw()], NOTE_SOURCE);
    const drafts = buildDrafts({
      proposals,
      encounterDate: ENCOUNTER,
      existing: [existingTask(proposals[0].fingerprint)],
      today: TODAY,
    });
    expect(drafts[0].alreadyCreated).toBe(true);
    expect(drafts[0].selected).toBe(false);
    expect(selectable(drafts[0])).toBe(false);
  });

  it('never selects a consideration, a patient errand, or a return precaution', () => {
    const drafts = draftsFor([
      raw({ disposition: 'considered', quote: 'Consider an exercise stress test' }),
      raw({ disposition: 'patient-responsibility' }),
      raw({ disposition: 'return-precaution', quote: 'Return if the pain becomes crushing' }),
    ]);
    expect(drafts.map((d) => d.selected)).toEqual([false, false, false]);
  });
});

describe('dates', () => {
  it('resolves documented timing against the encounter and asks for confirmation', () => {
    const [draft] = draftsFor([raw({ timingText: 'in two weeks' })]);
    expect(draft.dueDate).toBe('2026-09-22');
    // Offered, not accepted. Whether "two weeks" meant two weeks from the visit
    // is not something the arithmetic can settle.
    expect(draft.dateConfirmed).toBe(false);
    expect(blockingIssue(draft)).toMatch(/confirm/i);
  });

  it('creates the task once the calculated date is confirmed', () => {
    const [draft] = draftsFor([raw({ timingText: 'in two weeks' })]);
    const confirmed = { ...draft, dateConfirmed: true };
    expect(blockingIssue(confirmed)).toBeNull();
    expect(selectedPayload([confirmed])[0].due_date).toBe('2026-09-22');
  });

  it('leaves vague timing unset and blocks nothing', () => {
    // "Soon" is not a date. The task is created without one rather than with a
    // date nobody chose.
    const [draft] = draftsFor([raw({ timingText: 'soon', quote: 'Repeat the lipid panel soon' })]);
    expect(draft.dueDate).toBeNull();
    expect(draft.timing.status).toBe('ambiguous');
    expect(blockingIssue(draft)).toBeNull();
    expect(selectedPayload([{ ...draft, selected: true }])[0].due_date).toBe('');
  });

  it('does not offer a resolved date that has already passed', () => {
    // A two-week review documented in a note being cleared a month later. The
    // arithmetic is right and the answer is useless: a task overdue the moment
    // it exists is indistinguishable from one that was missed.
    const [draft] = draftsFor([raw({ timingText: 'in two weeks' })], [], '2026-10-15');
    expect(draft.dueDate).toBeNull();
  });

  it('accepts a task due today', () => {
    const [draft] = draftsFor([raw({ timingText: 'today' })]);
    expect(draft.dueDate).toBe(ENCOUNTER);
    expect(blockingIssue({ ...draft, dateConfirmed: true })).toBeNull();
  });

  it('does not change its mind about a date because the review ran past midnight', () => {
    // buildDrafts took a `today` and blockingIssue read the wall clock, so the
    // same due date could be offered by one and refused by the other. A
    // clinician reviewing at 23:59 confirmed a same-day task and had Create
    // blocked at 00:00 with "That due date has already passed" — about a date
    // they had just been asked to confirm, with nothing they could do to
    // satisfy it.
    //
    // It is written with a real clock rather than a fixture because that is
    // the bug: this whole suite pins `today`, and the mismatch was only
    // visible where something did not. The dates are derived from the actual
    // date so the test cannot decay into passing — which is how the defect
    // stayed hidden until the fixtures aged past it.
    const yesterday = addCalendarDays(clinicTodayDate(), -1);
    const [draft] = buildDrafts({
      proposals: verifyActions([raw({ timingText: 'today' })], NOTE_SOURCE),
      encounterDate: yesterday,
      existing: [],
      today: yesterday,
    });

    expect(draft.dueDate).toBe(yesterday);
    expect(blockingIssue({ ...draft, dateConfirmed: true })).toBeNull();
    expect(selectedPayload([{ ...draft, selected: true, dateConfirmed: true }])).toHaveLength(1);
  });

  it('measures a hand-typed date against the review, not the visit', () => {
    // The other half of what `asOf` has to be. Anchoring it to the encounter
    // would pass every test above — the resolved dates are already filtered
    // against `today` in buildDrafts — and would quietly allow this: a note
    // from a month ago, cleared today, with a date the clinician typed that
    // sits between the visit and now. It would be created already overdue,
    // which is the one outcome the rule exists to prevent.
    const [draft] = draftsFor([raw()], [], '2026-10-08');
    const edited = editDraft(draft, { dueDate: '2026-09-20' });

    expect(edited.dueDate).toBe('2026-09-20');
    expect(blockingIssue({ ...edited, selected: true })).toMatch(/already passed/);
  });

  it('treats a date the clinician sets as already confirmed', () => {
    // They just chose it. Asking them to confirm their own choice is the kind
    // of extra click that teaches people to click without reading.
    const [draft] = draftsFor([raw({ timingText: 'in two weeks' })]);
    const edited = editDraft(draft, { dueDate: '2026-10-01' });
    expect(edited.dateConfirmed).toBe(true);
    expect(edited.edited.dueDate).toBe(true);
    expect(blockingIssue(edited)).toBeNull();
  });

  it('refuses a due date in the past even when set by hand', () => {
    const [draft] = draftsFor([raw()]);
    const edited = editDraft(draft, { dueDate: '2020-01-01' });
    expect(blockingIssue(edited)).toMatch(/passed/i);
  });
});

describe('clinician edits', () => {
  it('marks an edited title as the clinician’s, not the model’s', () => {
    const [draft] = draftsFor([raw()]);
    expect(draft.edited.title).toBe(false);
    const edited = editDraft(draft, { title: 'Refer to cardiology — urgent' });
    expect(edited.edited.title).toBe(true);
  });

  it('stops marking a field as edited when it is put back', () => {
    const [draft] = draftsFor([raw()]);
    const changed = editDraft(draft, { title: 'Something else' });
    const restored = editDraft(changed, { title: draft.proposal.title });
    expect(restored.edited.title).toBe(false);
  });

  it('keeps the original fingerprint when the title is rewritten', () => {
    // Renaming a proposal is not creating a second action. Recomputing the
    // identity here would let one proposal be created twice by editing it in
    // between, which is exactly the duplicate the server index prevents.
    const [draft] = draftsFor([raw()]);
    const edited = editDraft(draft, { title: 'Cardiology referral' });
    expect(selectedPayload([{ ...edited, selected: true, dateConfirmed: true }])[0].fingerprint)
      .toBe(draft.proposal.fingerprint);
  });

  it('sends the supporting quote with the task', () => {
    const [draft] = draftsFor([raw()]);
    expect(selectedPayload([draft])[0].source_quote).toBe('I will refer him to cardiology');
  });
});

describe('what gets created', () => {
  it('creates only what is selected', () => {
    const drafts = draftsFor([
      raw({ title: 'Refer to cardiology' }),
      raw({ disposition: 'considered', title: 'Stress test', quote: 'Consider an exercise stress test' }),
    ]);
    expect(selectedPayload(drafts).map((t) => t.title)).toEqual(['Refer to cardiology']);
  });

  it('creates a consideration once the clinician explicitly selects it', () => {
    const drafts = draftsFor([
      raw({ disposition: 'considered', title: 'Stress test', quote: 'Consider an exercise stress test' }),
    ]);
    const chosen = [{ ...drafts[0], selected: true }];
    expect(selectedPayload(chosen).map((t) => t.title)).toEqual(['Stress test']);
  });

  it('creates nothing for a dismissed row, even if it was selected', () => {
    const drafts = draftsFor([raw()]);
    expect(selectedPayload([{ ...drafts[0], dismissed: true }])).toEqual([]);
  });

  it('will not create something the clinic must not act on', () => {
    // Selecting a return precaution or a completed action is not offered, and
    // a selection flag set some other way still does not produce a payload.
    const drafts = draftsFor([
      raw({ disposition: 'return-precaution', quote: 'Return if the pain becomes crushing' }),
      raw({ disposition: 'completed' }),
    ]);
    const forced = drafts.map((d) => ({ ...d, selected: true }));
    expect(selectedPayload(forced)).toEqual([]);
  });

  it('will not create a task with an empty title', () => {
    const [draft] = draftsFor([raw()]);
    const emptied = editDraft(draft, { title: '   ' });
    expect(blockingIssue({ ...emptied, selected: true })).toMatch(/title/i);
    expect(selectedPayload([{ ...emptied, selected: true }])).toEqual([]);
  });

  it('keeps two similar proposals apart in the payload', () => {
    const drafts = draftsFor([
      raw({ title: 'Refer to cardiology', quote: 'I will refer him to cardiology' }),
      raw({ title: 'Refer to respirology', quote: 'I will refer him to cardiology' }),
    ]);
    const payload = selectedPayload(drafts);
    expect(payload).toHaveLength(2);
    expect(new Set(payload.map((t) => t.fingerprint)).size).toBe(2);
  });
});
