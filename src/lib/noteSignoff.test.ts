import { describe, it, expect } from 'vitest';
import { countSignoffs } from './noteSignoff';

// Wednesday 11 Nov 2026, local time. Week starts Monday 9 Nov.
const now = new Date(2026, 10, 11, 12);
const at = (d: number) => new Date(2026, 10, d, 10).toISOString();

describe('countSignoffs', () => {
  it('counts approved notes by the week they were signed, not written', () => {
    const c = countSignoffs([
      { status: 'approved', created_at: at(3), updated_at: at(10) },
      { status: 'approved', created_at: at(2), updated_at: at(4) },
    ], now);
    expect(c.signedThisWeek).toBe(1);
    expect(c.signedLastWeek).toBe(1);
  });
  it('treats drafts and pending review as waiting to sign, and rejected as neither', () => {
    const c = countSignoffs([
      { status: 'draft', created_at: at(10), updated_at: at(10) },
      { status: 'pending_review', created_at: at(9), updated_at: at(9) },
      { status: 'rejected', created_at: at(9), updated_at: at(9) },
    ], now);
    expect(c).toEqual({ signedThisWeek: 0, signedLastWeek: 0, waitingToSign: 2 });
  });
});
