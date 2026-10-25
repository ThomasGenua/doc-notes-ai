/**
 * Appointment status transitions the daily schedule is allowed to make.
 *
 * The database trigger is the enforcement; this list is what the UI offers
 * and what the tests assert against, so a drift between the two is a failed
 * test rather than a 23514 at the front desk.
 */

export const APPOINTMENT_STATUSES = [
  'scheduled',
  'confirmed',
  'checked-in',
  'in-room',
  'with-provider',
  'checkout',
  'completed',
  'cancelled',
  'no-show',
] as const;

export type AppointmentStatus = (typeof APPOINTMENT_STATUSES)[number];

const ALLOWED: Record<AppointmentStatus, AppointmentStatus[]> = {
  scheduled: ['confirmed', 'checked-in', 'cancelled', 'no-show'],
  confirmed: ['scheduled', 'checked-in', 'cancelled', 'no-show'],
  'checked-in': ['in-room', 'with-provider', 'checkout', 'completed', 'cancelled'],
  'in-room': ['with-provider', 'checkout', 'completed', 'cancelled'],
  'with-provider': ['checkout', 'completed', 'cancelled'],
  checkout: ['completed', 'cancelled'],
  completed: [],
  cancelled: [],
  'no-show': [],
};

export function isAppointmentStatus(value: string): value is AppointmentStatus {
  return (APPOINTMENT_STATUSES as readonly string[]).includes(value);
}

export function canTransitionAppointment(from: string, to: string): boolean {
  if (from === to) return true;
  if (!isAppointmentStatus(from) || !isAppointmentStatus(to)) return false;
  return ALLOWED[from].includes(to);
}

export function canStartEncounter(status: string): boolean {
  return status === 'checked-in' || status === 'in-room' || status === 'with-provider';
}

/**
 * Check-in is offered only while the visit is still booked.
 * An equal status counts as an allowed transition, so a visit that is already
 * checked in is excluded here rather than offered a second time.
 */
export function canOfferCheckIn(status: string): boolean {
  return status !== 'checked-in' && canTransitionAppointment(status, 'checked-in');
}

/**
 * A visit can be marked finished only from a status the database already
 * allows to move to completed. A booked visit is not one of those: it has
 * not started, and finishing it would skip check-in.
 */
export function canFinishVisit(status: string): boolean {
  return status !== 'completed' && canTransitionAppointment(status, 'completed');
}

export function ageInYears(dateOfBirth?: Date): number | undefined {
  if (!dateOfBirth || Number.isNaN(dateOfBirth.getTime())) return undefined;
  const now = new Date();
  let age = now.getFullYear() - dateOfBirth.getFullYear();
  const month = now.getMonth() - dateOfBirth.getMonth();
  if (month < 0 || (month === 0 && now.getDate() < dateOfBirth.getDate())) age -= 1;
  return age;
}
