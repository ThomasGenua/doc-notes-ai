import { describe, expect, it } from 'vitest';
import { checkImmunizationDates } from './immunizationDates';

const today = '2026-11-16';

describe('checkImmunizationDates', () => {
  it('accepts a dose given today with a later next dose', () => {
    expect(checkImmunizationDates({ administered: today, nextDoseDue: '2027-05-16', lotExpiration: '2027-01-31' }, today))
      .toEqual({ errors: [], warnings: [] });
  });

  it('refuses a dose given in the future', () => {
    expect(checkImmunizationDates({ administered: '2026-11-17' }, today).errors).toEqual(['The administered date is in the future.']);
  });

  it('refuses a next dose due on or before this one', () => {
    expect(checkImmunizationDates({ administered: '2026-11-10', nextDoseDue: '2026-11-10' }, today).errors).toHaveLength(1);
    expect(checkImmunizationDates({ administered: '2026-11-10', nextDoseDue: '2026-11-01' }, today).errors).toHaveLength(1);
  });

  it('warns, but does not refuse, a dose from an expired lot', () => {
    const check = checkImmunizationDates({ administered: '2026-11-10', lotExpiration: '2026-11-09' }, today);
    expect(check.errors).toEqual([]);
    expect(check.warnings).toEqual(['This lot had expired when the dose was given.']);
    expect(checkImmunizationDates({ administered: '2026-11-10', lotExpiration: '2026-11-10' }, today).warnings).toEqual([]);
  });

  it('requires an administered date', () => {
    expect(checkImmunizationDates({ administered: '' }, today).errors).toEqual(['Enter the date the vaccine was given.']);
  });
});
