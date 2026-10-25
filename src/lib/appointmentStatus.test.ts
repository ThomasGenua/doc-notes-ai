import { describe, expect, it } from 'vitest';
import {
  appointmentStatusPath,
  canFinishVisit,
  canOfferCheckIn,
  canOfferCheckout,
  canOfferInRoom,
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

  it('reaches a finished visit without a jump the schedule rejects', () => {
    expect(appointmentStatusPath('scheduled', 'completed')).toEqual(['checked-in', 'completed']);
    expect(appointmentStatusPath('confirmed', 'with-provider')).toEqual(['checked-in', 'with-provider']);
    expect(appointmentStatusPath('checked-in', 'with-provider')).toEqual(['with-provider']);
    expect(appointmentStatusPath('in-room', 'completed')).toEqual(['completed']);
    expect(appointmentStatusPath('with-provider', 'completed')).toEqual(['completed']);
    expect(appointmentStatusPath('checkout', 'completed')).toEqual(['completed']);
    expect(appointmentStatusPath('with-provider', 'with-provider')).toEqual([]);
    expect(appointmentStatusPath('completed', 'completed')).toEqual([]);
    expect(appointmentStatusPath('checkout', 'with-provider')).toBeNull();
    expect(appointmentStatusPath('cancelled', 'completed')).toBeNull();
    expect(appointmentStatusPath('no-show', 'with-provider')).toBeNull();
    expect(appointmentStatusPath('scheduled', 'completed')).not.toContain('cancelled');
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

  it('offers a room only after the patient has arrived', () => {
    expect(canOfferInRoom('scheduled')).toBe(false);
    expect(canOfferInRoom('confirmed')).toBe(false);
    expect(canOfferInRoom('checked-in')).toBe(true);
    expect(canOfferInRoom('in-room')).toBe(false);
    expect(canOfferInRoom('with-provider')).toBe(false);
    expect(canOfferInRoom('checkout')).toBe(false);
    expect(canOfferInRoom('completed')).toBe(false);
    expect(canOfferInRoom('cancelled')).toBe(false);
    expect(canOfferInRoom('no-show')).toBe(false);
  });

  it('offers checkout only while the patient is with the clinician', () => {
    expect(canOfferCheckout('scheduled')).toBe(false);
    expect(canOfferCheckout('checked-in')).toBe(false);
    expect(canOfferCheckout('in-room')).toBe(false);
    expect(canOfferCheckout('with-provider')).toBe(true);
    expect(canOfferCheckout('checkout')).toBe(false);
    expect(canOfferCheckout('completed')).toBe(false);
    expect(canOfferCheckout('cancelled')).toBe(false);
    expect(canOfferCheckout('no-show')).toBe(false);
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
