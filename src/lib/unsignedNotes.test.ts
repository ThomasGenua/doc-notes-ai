import { describe, expect, it } from 'vitest';
import { isOverdueUnsigned, unsignedAge, unsignedSince } from './unsignedNotes';

const now = new Date('2026-11-08T12:00:00Z');
describe('unsigned note reminder', () => {
  it('flags a draft exactly 24 hours old', () => {
    expect(isOverdueUnsigned({ status: 'draft', created_at: '2026-11-07T12:00:00Z' }, now)).toBe(true);
  });
  it('does not flag a draft 23 hours old', () => {
    expect(isOverdueUnsigned({ status: 'draft', created_at: '2026-11-07T13:00:00Z' }, now)).toBe(false);
  });
  it('never flags a signed note', () => {
    expect(isOverdueUnsigned({ status: 'signed', created_at: '2026-10-01T00:00:00Z' }, now)).toBe(false);
  });
  it('starts a pre-charted draft’s clock at its visit, not when it was written', () => {
    const created = '2026-11-05T12:00:00Z';
    expect(isOverdueUnsigned({ status: 'draft', created_at: created }, now, '2026-11-08T09:00:00Z')).toBe(false);
    expect(isOverdueUnsigned({ status: 'draft', created_at: created }, now, '2026-11-07T09:00:00Z')).toBe(true);
    expect(unsignedSince(created, '2026-11-01T09:00:00Z')).toBe(created);
    expect(unsignedSince(created, null)).toBe(created);
  });
  it('shows days once a note is 48 hours old', () => {
    expect(unsignedAge('2026-11-05T12:00:00Z', now)).toEqual({ unit: 'days', value: 3 });
    expect(unsignedAge('2026-11-07T02:00:00Z', now)).toEqual({ unit: 'hours', value: 34 });
  });
});
