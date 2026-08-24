import { describe, expect, it } from 'vitest';
import {
  canStartEncounter,
  canTransitionAppointment,
} from './appointmentStatus';

describe('appointment status transitions', () => {
  it('allows the clinic-day path from booked to completed', () => {
    expect(canTransitionAppointment('scheduled', 'checked-in')).toBe(true);
    expect(canTransitionAppointment('checked-in', 'with-provider')).toBe(true);
    expect(canTransitionAppointment('with-provider', 'completed')).toBe(true);
  });

  it('refuses skipping backwards out of a completed visit', () => {
    expect(canTransitionAppointment('completed', 'scheduled')).toBe(false);
    expect(canTransitionAppointment('cancelled', 'checked-in')).toBe(false);
    expect(canTransitionAppointment('scheduled', 'completed')).toBe(false);
  });

  it('starts an encounter only after check-in', () => {
    expect(canStartEncounter('scheduled')).toBe(false);
    expect(canStartEncounter('checked-in')).toBe(true);
    expect(canStartEncounter('with-provider')).toBe(true);
    expect(canStartEncounter('completed')).toBe(false);
  });
});
