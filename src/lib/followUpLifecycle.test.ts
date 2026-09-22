import { describe, it, expect } from 'vitest';
import {
  availableActions,
  CANCELLATION_REASONS,
  catalogSources,
  closureSummary,
  COMPLETION_OUTCOMES,
  isOpenStatus,
  lifecycleErrorMessage,
  needsReload,
  outcomeChoices,
  rescheduleIssue,
  statusLabel,
  submitIssue,
} from './followUpLifecycle';
import { UI_MESSAGES } from './uiMessages';

/**
 * The decisions behind the four buttons, checked without a DOM.
 *
 * The one that carries the feature is the vocabulary: there is no way to close
 * a reminder that reads as "the referral was sent", because no such value
 * exists to pick. Everything else here is about not letting a clinician act on
 * a row the screen is wrong about.
 */

const TODAY = '2026-09-22';

describe('the closure vocabulary', () => {
  it('offers no way to say the clinical act happened here', () => {
    // Named in full so widening it is a visible diff with this comment
    // attached. Every value says something about the REMINDER; none of them
    // asserts that a referral went, an order was placed, an appointment was
    // booked or a patient was contacted, because this application cannot
    // observe any of those.
    expect(COMPLETION_OUTCOMES.map((c) => c.value)).toEqual([
      'actioned-elsewhere',
      'no-action-needed',
    ]);
    expect(CANCELLATION_REASONS.map((c) => c.value)).toEqual([
      'no-longer-indicated',
      'patient-declined',
      'duplicate',
      'created-in-error',
    ]);
    for (const choice of [...COMPLETION_OUTCOMES, ...CANCELLATION_REASONS]) {
      expect(choice.value).not.toBe('done');
      expect(choice.value).not.toBe('sent');
      expect(choice.detail.length).toBeGreaterThan(0);
    }
  });

  it('says what "carried out elsewhere" commits the clinician to, before they pick it', () => {
    const actioned = COMPLETION_OUTCOMES.find((c) => c.value === 'actioned-elsewhere');
    expect(actioned?.detail).toMatch(/did not do it and cannot check/i);
  });

  it('does not let a withdrawal be mistaken for a completion', () => {
    expect(closureSummary('completed', 'actioned-elsewhere')).toEqual({
      template: 'Closed — {reason}',
      reason: 'The work was carried out elsewhere',
    });
    expect(closureSummary('cancelled', 'patient-declined')).toEqual({
      template: 'Withdrawn — {reason}',
      reason: 'The patient declined',
    });
  });

  it('says so when a closed reminder has no recorded reason', () => {
    // Rows from before this existed, and rows closed on the task screen, which
    // writes the status directly. A bare "Closed" would read as a decision
    // somebody recorded here.
    expect(closureSummary('completed', null)).toEqual({ template: 'Closed — no reason recorded', reason: null });
    expect(closureSummary('cancelled', null)).toEqual({ template: 'Withdrawn — no reason recorded', reason: null });
  });

  it('names a stored status through a table, never by handing the value to the translator', () => {
    // The catalog is for interface copy. A column value goes through an
    // explicit map so an unanticipated value is shown as itself, and so no
    // path exists by which stored text reaches the translator.
    expect(statusLabel('pending')).toBe('Pending');
    expect(statusLabel('cancelled')).toBe('Withdrawn');
    expect(statusLabel('deferred')).toBe('deferred');
  });

  it('has every string it hands to the translator in the catalog, in six languages', () => {
    // The coverage test cannot see through a dynamic ui() argument, so the
    // strings that reach it through these maps are checked here by name.
    for (const source of catalogSources()) {
      expect(Object.prototype.hasOwnProperty.call(UI_MESSAGES, source), source).toBe(true);
      expect(UI_MESSAGES[source as keyof typeof UI_MESSAGES]).toHaveLength(6);
    }
  });

  it('says nothing about a reminder that is still open', () => {
    expect(closureSummary('pending', null)).toBeNull();
    expect(closureSummary('in-progress', null)).toBeNull();
  });
});

describe('what can be done to a reminder', () => {
  it('offers closing, moving and withdrawing while it is open', () => {
    expect(availableActions('pending')).toEqual(['complete', 'reschedule', 'cancel']);
    expect(availableActions('in-progress')).toEqual(['complete', 'reschedule', 'cancel']);
    expect(isOpenStatus('pending')).toBe(true);
  });

  it('offers only reopening once it is closed', () => {
    // Not rescheduling: putting a new date on something finished changes two
    // things at once, and leaves no moment at which anybody decided it was
    // live again.
    expect(availableActions('completed')).toEqual(['reopen']);
    expect(availableActions('cancelled')).toEqual(['reopen']);
  });

  it('offers nothing for a status it does not recognise', () => {
    // The task screen writes status directly and nothing constrains the
    // column. An unexpected value is a reason to look, not to guess.
    expect(availableActions('deferred')).toEqual([]);
    expect(availableActions('')).toEqual([]);
  });

  it('asks for an outcome only where one means something', () => {
    expect(outcomeChoices('complete')).toBe(COMPLETION_OUTCOMES);
    expect(outcomeChoices('cancel')).toBe(CANCELLATION_REASONS);
    expect(outcomeChoices('reopen')).toEqual([]);
    expect(outcomeChoices('reschedule')).toEqual([]);
  });
});

describe('moving a due date', () => {
  it('accepts a date in the future', () => {
    expect(rescheduleIssue('2026-11-03', '2026-10-15', TODAY)).toBeNull();
  });

  it('accepts today, because a reminder can be due today', () => {
    expect(rescheduleIssue(TODAY, '2026-10-15', TODAY)).toBeNull();
  });

  it('refuses a date that has already passed', () => {
    expect(rescheduleIssue('2026-09-21', '2026-10-15', TODAY)).toMatch(/already passed/);
  });

  it('refuses something that is not a date at all', () => {
    expect(rescheduleIssue('next tuesday', '2026-10-15', TODAY)).toMatch(/YYYY-MM-DD/);
    expect(rescheduleIssue('2026-13-01', '2026-10-15', TODAY)).toMatch(/YYYY-MM-DD/);
  });

  it('refuses a move to the date it already has', () => {
    expect(rescheduleIssue('2026-10-15', '2026-10-15', TODAY)).toMatch(/already the due date/);
  });

  it('allows clearing the date, because no due date is a real answer', () => {
    expect(rescheduleIssue(null, '2026-10-15', TODAY)).toBeNull();
  });

  it('refuses clearing a date that is already clear', () => {
    expect(rescheduleIssue(null, null, TODAY)).toMatch(/already has no due date/);
  });
});

describe('whether an action can be submitted', () => {
  const open = { status: 'pending', due_date: '2026-10-15' };

  it('will not close a reminder without saying what closing it means', () => {
    expect(submitIssue('complete', { outcome: null, dueDate: null }, open, TODAY)).toMatch(
      /Choose what closing this reminder means/,
    );
  });

  it('will not accept a withdrawal reason as a completion outcome', () => {
    expect(
      submitIssue('complete', { outcome: 'patient-declined', dueDate: null }, open, TODAY),
    ).toMatch(/Choose what closing/);
    expect(
      submitIssue('cancel', { outcome: 'actioned-elsewhere', dueDate: null }, open, TODAY),
    ).toMatch(/Choose why/);
  });

  it('accepts a complete choice and a cancel choice in their own places', () => {
    expect(
      submitIssue('complete', { outcome: 'no-action-needed', dueDate: null }, open, TODAY),
    ).toBeNull();
    expect(submitIssue('cancel', { outcome: 'duplicate', dueDate: null }, open, TODAY)).toBeNull();
  });

  it('asks for nothing extra to reopen', () => {
    expect(
      submitIssue('reopen', { outcome: null, dueDate: null }, { status: 'completed', due_date: null }, TODAY),
    ).toBeNull();
  });

  it('refuses an action the reminder is not in a state for', () => {
    // The same rule the database enforces, applied before the request so the
    // clinician is told rather than shown a conflict.
    expect(
      submitIssue(
        'complete',
        { outcome: 'actioned-elsewhere', dueDate: null },
        { status: 'completed', due_date: null },
        TODAY,
      ),
    ).toMatch(/cannot be done to this reminder/);
    expect(
      submitIssue('reopen', { outcome: null, dueDate: null }, open, TODAY),
    ).toMatch(/cannot be done to this reminder/);
  });
});

describe('what a refusal is told to the clinician', () => {
  it('names the case where somebody else moved it', () => {
    // The API replaces Postgres's own messages — they can quote row contents —
    // so the code is all there is to work with, and "that value is not
    // allowed" would leave a clinician re-clicking a button that cannot work.
    const message = lifecycleErrorMessage({ status: 409, code: '40001', message: 'generic' });
    expect(message).toMatch(/changed somewhere else/);
    expect(message).toMatch(/reloaded/);
  });

  it('tells a wrong-state refusal apart from a concurrent change', () => {
    expect(lifecycleErrorMessage({ status: 409, code: '55000' })).toMatch(/no longer in a state/);
  });

  it('falls back to a reload message for a conflict it cannot name', () => {
    expect(lifecycleErrorMessage({ status: 409 })).toMatch(/changed while you were looking/);
  });

  it('says plainly when the reminder is not theirs', () => {
    expect(lifecycleErrorMessage({ status: 403, message: 'You are not permitted' })).toMatch(
      /not yours to change/,
    );
  });

  it('passes a message through when it has one and nothing better to say', () => {
    expect(lifecycleErrorMessage({ message: 'Network error' })).toBe('Network error');
    expect(lifecycleErrorMessage(null)).toBe('That did not save.');
  });

  it('knows which failures mean the list on screen is wrong', () => {
    expect(needsReload({ status: 409, code: '40001' })).toBe(true);
    expect(needsReload({ status: 409 })).toBe(true);
    expect(needsReload({ code: '55000' })).toBe(true);
    // A network failure says nothing about the row; reloading would hide the
    // fact that the action never reached the server.
    expect(needsReload({})).toBe(false);
    expect(needsReload({ status: 403 })).toBe(false);
  });
});
