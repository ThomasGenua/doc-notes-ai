// @vitest-environment jsdom
// The Supabase client is constructed at module load and reads `localStorage`;
// the pure functions under test never touch it.
import { describe, it, expect } from 'vitest';
import { analyzeCareGaps, renderOutreachMessage, CARE_GAP_MEASURES, type CareGapInput } from './careGaps';

/**
 * These rules decide who gets contacted about overdue preventive care, so the
 * failure that matters is a patient who is overdue not appearing — the outreach
 * screen has no other way to find them.
 */

const NOW = new Date('2026-06-01T00:00:00.000Z');
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000).toISOString();
const yearsAgo = (n: number) => new Date(NOW.getFullYear() - n, 5, 1).toISOString();

function input(over: Partial<CareGapInput> = {}): CareGapInput {
  return {
    patients: [{ id: 'p1', first_name: 'Ada', last_name: 'Lovelace', date_of_birth: yearsAgo(50) }],
    immunizations: [],
    vitals: [],
    annualPhysicals: [],
    now: NOW,
    ...over,
  };
}

const measuresFor = (gaps: ReturnType<typeof analyzeCareGaps>) => gaps.map((g) => g.measure).sort();

describe('analyzeCareGaps', () => {
  it('flags every measure for a 50-year-old with an empty chart', () => {
    expect(measuresFor(analyzeCareGaps(input()))).toEqual(['bp', 'covid', 'flu', 'wellness']);
  });

  it('clears a measure only when the record is inside its window', () => {
    const recent = analyzeCareGaps(
      input({
        immunizations: [
          { patient_id: 'p1', vaccine_name: 'Influenza quadrivalent', administered_date: daysAgo(30) },
          { patient_id: 'p1', vaccine_name: 'COVID-19 mRNA booster', administered_date: daysAgo(30) },
        ],
        vitals: [{ patient_id: 'p1', blood_pressure_systolic: 128, recorded_at: daysAgo(30) }],
        annualPhysicals: [{ patient_id: 'p1' }],
      }),
    );
    expect(recent).toEqual([]);
  });

  it('does not clear a measure on a record that has aged out', () => {
    // 400 days is outside the 365-day window; the patient is overdue again and
    // must reappear in the cohort rather than staying silently covered.
    const stale = analyzeCareGaps(
      input({
        immunizations: [
          { patient_id: 'p1', vaccine_name: 'Influenza', administered_date: daysAgo(400) },
        ],
      }),
    );
    expect(measuresFor(stale)).toContain('flu');
  });

  it('does not let one patient’s record clear another’s gap', () => {
    const gaps = analyzeCareGaps(
      input({
        patients: [
          { id: 'p1', first_name: 'Ada', last_name: 'L', date_of_birth: yearsAgo(50) },
          { id: 'p2', first_name: 'Grace', last_name: 'H', date_of_birth: yearsAgo(50) },
        ],
        immunizations: [{ patient_id: 'p1', vaccine_name: 'Influenza', administered_date: daysAgo(10) }],
      }),
    );
    expect(gaps.filter((g) => g.measure === 'flu').map((g) => g.patientId)).toEqual(['p2']);
  });

  it('holds the age-gated measures back for a younger patient', () => {
    const gaps = analyzeCareGaps(
      input({ patients: [{ id: 'p1', first_name: 'Kid', last_name: 'K', date_of_birth: yearsAgo(20) }] }),
    );
    expect(measuresFor(gaps)).toEqual(['covid', 'flu']);
  });

  it('still flags the un-gated measures when a date of birth is missing', () => {
    // Age-gated checks cannot be evaluated without one, but flu and COVID can.
    // Dropping the patient entirely would hide them from outreach for good.
    const gaps = analyzeCareGaps(
      input({ patients: [{ id: 'p1', first_name: 'No', last_name: 'DOB', date_of_birth: null }] }),
    );
    expect(measuresFor(gaps)).toEqual(['covid', 'flu']);
  });

  it('does not treat a vitals row with no systolic reading as a BP check', () => {
    const gaps = analyzeCareGaps(
      input({ vitals: [{ patient_id: 'p1', blood_pressure_systolic: null, recorded_at: daysAgo(1) }] }),
    );
    expect(measuresFor(gaps)).toContain('bp');
  });

  it('raises COVID priority for patients 65 and over', () => {
    const older = analyzeCareGaps(
      input({ patients: [{ id: 'p1', first_name: 'E', last_name: 'E', date_of_birth: yearsAgo(70) }] }),
    );
    expect(older.find((g) => g.measure === 'covid')?.priority).toBe('high');

    const younger = analyzeCareGaps(input());
    expect(younger.find((g) => g.measure === 'covid')?.priority).toBe('low');
  });

  it('sorts high priority first, so a truncated view shows the worst', () => {
    const gaps = analyzeCareGaps(
      input({ patients: [{ id: 'p1', first_name: 'E', last_name: 'E', date_of_birth: yearsAgo(70) }] }),
    );
    expect(gaps[0].priority).toBe('high');
  });

  it('returns nothing for an empty panel rather than inventing a cohort', () => {
    expect(analyzeCareGaps(input({ patients: [] }))).toEqual([]);
  });

  it('emits only measures the outreach screen offers', () => {
    // The screen builds its dropdown from CARE_GAP_MEASURES. A gap with a
    // measure absent from that list would be computed and then unreachable.
    const offered = new Set(CARE_GAP_MEASURES.map((m) => m.id));
    for (const gap of analyzeCareGaps(input())) {
      expect(offered.has(gap.measure), `${gap.measure} is not offered`).toBe(true);
    }
  });
});

describe('renderOutreachMessage', () => {
  it('fills both placeholders', () => {
    const { text, unresolved } = renderOutreachMessage(
      "Hi {{patient.firstName}}, you're due for {{measure}}.",
      { firstName: 'Ada', measure: 'annual flu vaccine' },
    );
    expect(text).toBe("Hi Ada, you're due for annual flu vaccine.");
    expect(unresolved).toEqual([]);
  });

  it('reports a placeholder it does not know, rather than sending it', () => {
    // A patient receiving "call {{clinic.phone}}" is the outcome this exists
    // to prevent; the caller refuses to send when anything is unresolved.
    const { unresolved } = renderOutreachMessage('Call {{clinic.phone}} about {{measure}}.', {
      firstName: 'Ada',
      measure: 'a BP check',
    });
    expect(unresolved).toEqual(['clinic.phone']);
  });

  it('tolerates whitespace inside the braces', () => {
    const { text } = renderOutreachMessage('Hi {{ patient.firstName }}.', {
      firstName: 'Ada',
      measure: 'x',
    });
    expect(text).toBe('Hi Ada.');
  });

  it('replaces every occurrence, not just the first', () => {
    const { text, unresolved } = renderOutreachMessage('{{measure}} — again, {{measure}}.', {
      firstName: 'Ada',
      measure: 'flu shot',
    });
    expect(text).toBe('flu shot — again, flu shot.');
    expect(unresolved).toEqual([]);
  });
});
