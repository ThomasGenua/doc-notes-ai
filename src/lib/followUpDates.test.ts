import { describe, it, expect } from 'vitest';
import {
  addCalendarDays,
  addCalendarMonths,
  clinicTodayDate,
  dueDateAllowed,
  isCalendarDate,
  resolveTiming,
} from './followUpDates';
import { uiMessage, type Translate } from './uiMessages';

/** A Tuesday, chosen so week arithmetic is easy to check by eye. */
const ENCOUNTER = '2026-09-08';

describe('calendar arithmetic', () => {
  it('adds days without a timezone shifting the result', () => {
    expect(addCalendarDays(ENCOUNTER, 14)).toBe('2026-09-22');
    expect(addCalendarDays(ENCOUNTER, 1)).toBe('2026-09-09');
    expect(addCalendarDays(ENCOUNTER, 0)).toBe(ENCOUNTER);
  });

  it('crosses a DST boundary without losing a day', () => {
    // Canada moves the clock on 1 November 2026. Doing this in local time
    // gives 23:00 on the 4th and prints the 4th, one day early.
    expect(addCalendarDays('2026-10-28', 14)).toBe('2026-11-11');
    expect(addCalendarDays('2026-03-01', 14)).toBe('2026-03-15');
  });

  it('crosses a year boundary', () => {
    expect(addCalendarDays('2026-12-28', 7)).toBe('2027-01-04');
  });

  it('clamps a month addition to the end of a shorter month', () => {
    // 31 January + 1 month has no right answer; 3 March is the wrong one.
    expect(addCalendarMonths('2026-01-31', 1)).toBe('2026-02-28');
    expect(addCalendarMonths('2028-01-31', 1)).toBe('2028-02-29');
    expect(addCalendarMonths('2026-09-08', 6)).toBe('2027-03-08');
  });

  it('rejects a date that is well-formed but not a real day', () => {
    expect(isCalendarDate('2026-02-30')).toBe(false);
    expect(isCalendarDate('2026-13-01')).toBe(false);
    expect(isCalendarDate('2026-09-08')).toBe(true);
    expect(isCalendarDate('08/09/2026')).toBe(false);
    expect(isCalendarDate('2026-09-08T00:00:00Z')).toBe(false);
  });
});

describe('resolveTiming', () => {
  it.each(['dans deux semaines', 'en dos semanas', 'daqui a duas semanas', 'tra due settimane', '两周后', '二週間後'])('resolves %s from the encounter', wording => {
    expect(resolveTiming(wording, ENCOUNTER)).toMatchObject({ date: '2026-09-22', amount: 2 });
  });
  it.each(['demain', 'mañana', 'amanhã', 'domani', '明天', '明日'])('resolves %s without depending on the UI language', wording => {
    expect(resolveTiming(wording, ENCOUNTER)).toMatchObject({ date: '2026-09-09' });
  });
  it.each(['not in two weeks', 'pas dans deux semaines', 'si persiste dans deux semaines', 'no en dos semanas', 'não em duas semanas', 'non tra due settimane', '不要两周后', '二週間後ではない', 'today or tomorrow', 'not today', 'in two to three weeks', 'dans 2 à 3 semaines', 'en dos o tres semanas', '2-3周后', '二〜三週間後', 'on 2026-09-30 or 2026-10-01', 'not on 2026-10-01', '1.5 weeks', 'in 0 weeks', 'in 999 years'])('does not invent a deadline from %s', wording => {
    expect(resolveTiming(wording, ENCOUNTER).status).toBe('ambiguous');
  });
  it('keeps month clamping and DST-safe arithmetic in other languages', () => {
    expect(resolveTiming('dans un mois', '2028-01-31')).toMatchObject({ date: '2028-02-29' });
    expect(resolveTiming('两周后', '2026-10-28')).toMatchObject({ date: '2026-11-11' });
  });
  it('resolves an interval against the encounter, not against today', () => {
    // The defect this exists to prevent: a note opened three weeks later would
    // otherwise put the two-week review five weeks after the visit.
    expect(resolveTiming('in 2 weeks', ENCOUNTER)).toEqual({
      status: 'resolved',
      date: '2026-09-22',
      unit: 'weeks',
      amount: 2,
    });
  });

  it('reads intervals written as words', () => {
    expect(resolveTiming('review in two weeks', ENCOUNTER)).toMatchObject({ date: '2026-09-22' });
    expect(resolveTiming('recheck in three days', ENCOUNTER)).toMatchObject({ date: '2026-09-11' });
    expect(resolveTiming('in six months', ENCOUNTER)).toMatchObject({ date: '2027-03-08' });
    expect(resolveTiming('in a year', ENCOUNTER)).toMatchObject({ date: '2027-09-08' });
  });

  it('allows a task due today', () => {
    // The old dialog disabled every date before `new Date()` — an instant, not
    // a day — which ruled out all of today from one minute past midnight.
    expect(resolveTiming('today', ENCOUNTER)).toMatchObject({ date: ENCOUNTER });
    expect(dueDateAllowed(ENCOUNTER, ENCOUNTER)).toBe(true);
  });

  it('refuses a date already in the past', () => {
    expect(dueDateAllowed('2026-09-07', ENCOUNTER)).toBe(false);
    expect(dueDateAllowed('2026-09-09', ENCOUNTER)).toBe(true);
  });

  it('leaves vague timing unset rather than inventing a date', () => {
    // "Soon" means something different after a chest-pain visit than after a
    // wart, and a date invented here would be indistinguishable from one the
    // clinician chose.
    for (const vague of ['soon', 'as needed', 'PRN', 'at the next visit', 'when convenient']) {
      const result = resolveTiming(vague, ENCOUNTER);
      expect(result.status, `${vague} must not resolve`).toBe('ambiguous');
    }
  });

  it('refuses a range rather than silently picking an end of it', () => {
    const result = resolveTiming('in 2 to 3 weeks', ENCOUNTER);
    expect(result.status).toBe('ambiguous');
    expect(result.status === 'ambiguous' && result.why).toMatch(/range/i);
  });

  it('reports no timing when none was documented', () => {
    expect(resolveTiming('', ENCOUNTER)).toEqual({ status: 'none' });
    expect(resolveTiming('   ', ENCOUNTER)).toEqual({ status: 'none' });
  });

  it('takes an explicit date in the wording over any interval', () => {
    expect(resolveTiming('on 2026-10-01', ENCOUNTER)).toMatchObject({ date: '2026-10-01' });
  });

  it('does not resolve anything when the encounter date is unknown', () => {
    // Resolving against today instead would produce a plausible date computed
    // from the wrong anchor, which is worse than no date.
    const result = resolveTiming('in 2 weeks', 'not-a-date');
    expect(result.status).toBe('ambiguous');
  });

  it('reports unreadable timing rather than guessing at it', () => {
    const result = resolveTiming('after the wedding', ENCOUNTER);
    expect(result.status).toBe('ambiguous');
  });

  it('words its reason in the translator’s language, quoting the note as written', () => {
    const french: Translate = (source, params) => uiMessage('fr', source, params);
    expect(resolveTiming('soon', ENCOUNTER, french)).toEqual({
      status: 'ambiguous',
      why: 'La note indique « soon », ce qui ne précise aucun délai. Fixez une date si vous en voulez une.',
    });
  });
});

describe('clinicTodayDate', () => {
  it('uses the clinic day, not the UTC day', () => {
    // 03:00 UTC on the 9th is still the evening of the 8th in Toronto. A task
    // created then must not be dated tomorrow.
    expect(clinicTodayDate(new Date('2026-09-09T03:00:00Z'))).toBe('2026-09-08');
    expect(clinicTodayDate(new Date('2026-09-09T13:00:00Z'))).toBe('2026-09-09');
  });
});
