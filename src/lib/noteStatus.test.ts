import { describe, it, expect } from 'vitest';
import { toDbStatus, fromDbStatus, DEFAULT_STATUS } from './noteStatus';
import type { NoteStatus } from '@/types/medical';

/** Every status the trigger on patient_notes accepts. */
const DB_STATUSES = [
  'draft',
  'transcript_pending',
  'soap_pending',
  'approved',
  'rejected',
] as const;

const UI_STATUSES: NoteStatus[] = ['draft', 'pending_review', 'approved', 'rejected'];

describe('toDbStatus', () => {
  it('maps the UI status a save previously failed on', () => {
    // 'pending_review' is not in the trigger's allowed set. Sending it raised
    // `invalid note status: pending_review` and lost the save.
    expect(toDbStatus('pending_review')).toBe('soap_pending');
  });

  it.each(UI_STATUSES)('produces a status the database accepts for %s', (status) => {
    expect(DB_STATUSES).toContain(toDbStatus(status) as (typeof DB_STATUSES)[number]);
  });

  it('defaults an absent status rather than sending undefined', () => {
    expect(toDbStatus(undefined)).toBe(DEFAULT_STATUS);
  });
});

describe('fromDbStatus', () => {
  it.each(DB_STATUSES)('reads %s as a status the UI can render', (status) => {
    expect(UI_STATUSES).toContain(fromDbStatus(status));
  });

  it('collapses both pending states onto the one the UI has', () => {
    expect(fromDbStatus('soap_pending')).toBe('pending_review');
    expect(fromDbStatus('transcript_pending')).toBe('pending_review');
  });

  it('treats an unknown or missing status as part of the record', () => {
    // Notes predating the column were backfilled to 'approved'. Defaulting to
    // a pending state would drop history into a review queue nobody asked for.
    expect(fromDbStatus(null)).toBe('approved');
    expect(fromDbStatus(undefined)).toBe('approved');
    expect(fromDbStatus('')).toBe('approved');
    expect(fromDbStatus('something_else')).toBe('approved');
  });

  it('is not fooled by inherited object properties', () => {
    // The lookup is a plain object, so a status named after an Object.prototype
    // member must not resolve to a function.
    expect(fromDbStatus('constructor')).toBe('approved');
    expect(fromDbStatus('toString')).toBe('approved');
  });
});

describe('round trip', () => {
  it.each(UI_STATUSES)('preserves %s through a save and reload', (status) => {
    // A note saved and reloaded must come back in the state the clinician left
    // it in — this is the whole contract between the two vocabularies.
    expect(fromDbStatus(toDbStatus(status))).toBe(status);
  });

  it.each(DB_STATUSES)('leaves %s stable once it has been through the UI', (status) => {
    // Loading and re-saving must reach a fixed point rather than drifting on
    // every edit. transcript_pending is the one that legitimately moves, and
    // it moves exactly once.
    const once = toDbStatus(fromDbStatus(status));
    const twice = toDbStatus(fromDbStatus(once));
    expect(twice).toBe(once);
  });
});
