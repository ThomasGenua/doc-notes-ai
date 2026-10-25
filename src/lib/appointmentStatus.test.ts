import { describe, expect, it } from 'vitest';
import {
  canFinishVisit,
  canOfferCheckIn,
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

  it('offers check-in only while the visit is still booked', () => {
    expect(canOfferCheckIn('scheduled')).toBe(true);
    expect(canOfferCheckIn('confirmed')).toBe(true);
    expect(canOfferCheckIn('checked-in')).toBe(false);
    expect(canOfferCheckIn('in-room')).toBe(false);
    expect(canOfferCheckIn('with-provider')).toBe(false);
    expect(canOfferCheckIn('checkout')).toBe(false);
    expect(canOfferCheckIn('completed')).toBe(false);
    expect(canOfferCheckIn('cancelled')).toBe(false);
    expect(canOfferCheckIn('no-show')).toBe(false);
  });

  it('finishes a visit only after it has been checked in', () => {
    expect(canFinishVisit('scheduled')).toBe(false);
    expect(canFinishVisit('confirmed')).toBe(false);
    expect(canFinishVisit('checked-in')).toBe(true);
    expect(canFinishVisit('in-room')).toBe(true);
    expect(canFinishVisit('with-provider')).toBe(true);
    expect(canFinishVisit('checkout')).toBe(true);
    expect(canFinishVisit('completed')).toBe(false);
    expect(canFinishVisit('cancelled')).toBe(false);
    expect(canFinishVisit('no-show')).toBe(false);
  });
});
