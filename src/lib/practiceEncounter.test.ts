import { describe, it, expect } from 'vitest';
import { INITIAL_PRACTICE, practiceReducer, restorePractice, practiceOutstanding,
  PRACTICE_DRAFT, PRACTICE_CORRECTED, type PracticeAction } from './practiceEncounter';
import { readScribeSetup } from './scribeOnboarding';

const advance = (...actions: PracticeAction[]) => actions.reduce(practiceReducer, INITIAL_PRACTICE);

describe('isolated practice state', () => {
  it('never advances by ticking an arbitrary completed flag', () => {
    for (const action of ['correct', 'review', 'sign', 'export', 'confirm'] as const)
      expect(practiceReducer(INITIAL_PRACTICE, action)).toEqual(INITIAL_PRACTICE);
    expect(advance('identify', 'review').phase).toBe('review');
  });
  it('requires source correction and allows undo before signing', () => {
    expect(advance('identify', 'correct', 'review').phase).toBe('sign');
    expect(advance('identify', 'correct', 'review', 'undo')).toEqual({ ...INITIAL_PRACTICE, phase: 'review' });
    expect(PRACTICE_CORRECTED).toBe(PRACTICE_DRAFT.replace('three months', 'three weeks'));
  });
  it('keeps finish-day outstanding after export until separately confirmed', () => {
    const signed = advance('identify', 'correct', 'review', 'sign');
    expect(practiceOutstanding(signed)[0].stage).toBe('not-in-emr');
    expect(practiceReducer(signed, 'confirm')).toEqual(signed);
    expect(practiceReducer(signed, 'export')).toEqual(signed);
    const exported = practiceReducer(practiceReducer(signed, 'preview'), 'export');
    expect(practiceOutstanding(exported)[0].stage).toBe('not-in-emr');
    expect(practiceOutstanding(practiceReducer(exported, 'confirm'))).toEqual([]);
  });
  it('round-trips bounded progress only and safely rejects corrupt storage', () => {
    const state = advance('identify', 'correct', 'review');
    expect(restorePractice(JSON.stringify({ ...state, note: 'must not restore', patientId: 'real-id' }))).toEqual(state);
    for (const raw of [null, '{bad', '{}', 'null', '{"version":1,"phase":"done"}'])
      expect(restorePractice(raw)).toEqual(INITIAL_PRACTICE);
    expect(practiceReducer(state, 'restart')).toEqual(INITIAL_PRACTICE);
  });
  it('does not conflate legacy ticks, dismissal, skipped setup or tutorial completion', () => {
    expect(readScribeSetup({ profile: true, dismissed: true })).toBeNull();
    expect(readScribeSetup(advance('identify', 'correct', 'review', 'sign', 'preview', 'export', 'confirm'))).toBeNull();
    expect(readScribeSetup({ scribe_v1: { version: 1, status: 'skipped' } })?.status).toBe('skipped');
  });
});
