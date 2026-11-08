import { describe, expect, it } from 'vitest';
import { isOverdueUnsigned, unsignedAge } from './unsignedNotes';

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
  it('shows days once a note is 48 hours old', () => {
    expect(unsignedAge('2026-11-05T12:00:00Z', now)).toEqual({ unit: 'days', value: 3 });
    expect(unsignedAge('2026-11-07T02:00:00Z', now)).toEqual({ unit: 'hours', value: 34 });
  });
});
