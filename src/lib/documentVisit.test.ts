import { describe, expect, it } from 'vitest';
import { visitToDocument } from './documentVisit';

describe('which visit a chart should document', () => {
  it('opens the earliest visit that is not finished', () => {
    expect(visitToDocument([
      { id: 'later', status: 'scheduled', scheduledAt: '2026-10-25T15:00:00Z' },
      { id: 'done', status: 'completed', scheduledAt: '2026-10-25T13:00:00Z' },
      { id: 'first', status: 'confirmed', scheduledAt: '2026-10-25T14:00:00Z' },
    ])).toEqual({ appointmentId: 'first', status: 'confirmed' });
  });

  it('keeps the status of a visit that is already in the room or checked in', () => {
    expect(visitToDocument([
      { id: 'room', status: 'in-room', scheduledAt: '2026-10-25T14:00:00Z' },
    ])).toEqual({ appointmentId: 'room', status: 'in-room' });
    expect(visitToDocument([
      { id: 'here', status: 'checked-in', scheduledAt: '2026-10-25T14:00:00Z' },
    ])).toEqual({ appointmentId: 'here', status: 'checked-in' });
  });

  it('opens the scribe with no appointment when every visit is finished or missed', () => {
    expect(visitToDocument([
      { id: 'gone', status: 'no-show', scheduledAt: '2026-10-25T14:00:00Z' },
      { id: 'done', status: 'completed', scheduledAt: '2026-10-25T15:00:00Z' },
      { id: 'off', status: 'cancelled', scheduledAt: '2026-10-25T16:00:00Z' },
    ])).toBeNull();
    expect(visitToDocument([])).toBeNull();
  });
});
