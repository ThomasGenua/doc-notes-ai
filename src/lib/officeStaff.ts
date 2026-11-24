import type { ClinicPracticeBilling, FrontDeskVisit, StaffSeatState } from '@/lib/api/client';

/**
 * Office staff seats and the front desk, as the screens say them.
 *
 * The server decides who holds a seat (server/src/frontdesk/seat-rule.ts): every
 * active staff member in the order they joined, the first `seats` of them
 * covered. It also decides what the front desk may do to a visit; the actions
 * below only keep the screen from offering what it would refuse.
 */

export type StaffSeatsState =
  | { kind: 'none' }
  | { kind: 'ended' }
  | { kind: 'covered'; seats: number; used: number; free: number }
  | { kind: 'over'; seats: number; used: number; uncovered: number };

/** States in which the seats exist and are managed in Stripe's portal, not bought again. */
const ESTABLISHED = new Set(['active', 'past_due', 'unpaid', 'paused']);

/** What a practice's office staff seats cover, for its owner. */
export function staffSeatsState(staff: ClinicPracticeBilling['staff']): StaffSeatsState {
  const plan = staff?.subscription;
  if (!staff || !plan) return { kind: 'none' };
  if (!ESTABLISHED.has(plan.status)) return plan.status === 'canceled' ? { kind: 'ended' } : { kind: 'none' };
  const used = Math.max(0, staff.seatsUsed);
  return used > plan.seats
    ? { kind: 'over', seats: plan.seats, used, uncovered: used - plan.seats }
    : { kind: 'covered', seats: plan.seats, used, free: plan.seats - used };
}

/** Seats to start checkout with: the staff the practice has now, at least one. */
export function suggestedStaffSeats(staff: ClinicPracticeBilling['staff']): number {
  return Math.min(500, Math.max(1, staff?.seatsUsed ?? 0));
}

/** What a staff member reads about their own seat. Catalog source strings, translated where shown. */
export const STAFF_SEAT_MESSAGES: Record<StaffSeatState, string> = {
  covered: 'Your front desk seat is covered by the clinic.',
  payment_due: 'The clinic’s last payment for office staff seats did not go through. The front desk keeps working while the practice owner fixes it.',
  over_seats: 'Your clinic has more office staff than seats. Ask the practice owner to add one.',
  no_plan: 'Your clinic has not added an office staff seat for you yet. Ask the practice owner to add one.',
  ended: 'Your clinic’s office staff seats have ended. Ask the practice owner to renew them.',
};

export type DeskAction = 'confirm' | 'check-in' | 'move' | 'no-show' | 'cancel';

/**
 * What the front desk may do with a visit where it stands. Before check-in the
 * visit is the desk's to confirm, move or close; once the patient is in it is
 * the clinician's, except for a patient who leaves before being seen.
 */
export function deskActions(status: string): DeskAction[] {
  switch (status) {
    case 'scheduled': return ['confirm', 'check-in', 'move', 'no-show', 'cancel'];
    case 'confirmed': return ['check-in', 'move', 'no-show', 'cancel'];
    case 'checked-in': return ['cancel'];
    default: return [];
  }
}

/** The status each action sets. Moving a visit changes its time, not its status. */
export const DESK_ACTION_STATUS: Record<Exclude<DeskAction, 'move'>, string> = {
  confirm: 'confirmed',
  'check-in': 'checked-in',
  'no-show': 'no-show',
  cancel: 'cancelled',
};

/** Catalog source strings for the actions. */
export const DESK_ACTION_LABELS: Record<DeskAction, string> = {
  confirm: 'Confirm',
  'check-in': 'Check In',
  move: 'Reschedule',
  'no-show': 'No Show',
  cancel: 'Cancel visit',
};

export const DESK_VISIT_TYPES = [
  { value: 'follow-up', label: 'Follow-up' },
  { value: 'new-patient', label: 'New Patient' },
  { value: 'urgent', label: 'Urgent' },
  { value: 'annual-physical', label: 'Annual' },
  { value: 'telehealth', label: 'Video visit' },
  { value: 'phone', label: 'Phone visit' },
] as const;

export const DESK_VISIT_TYPE_LABELS: Record<string, string> = {
  'follow-up': 'Follow-up',
  'new-patient': 'New Patient',
  urgent: 'Urgent',
  'annual-physical': 'Annual',
  telehealth: 'Video visit',
  phone: 'Phone visit',
};

export const DESK_VISIT_STATUS_LABELS: Record<string, string> = {
  scheduled: 'Scheduled',
  confirmed: 'Confirmed',
  'checked-in': 'Checked In',
  'in-room': 'In Room',
  'with-provider': 'With Provider',
  checkout: 'Checkout',
  completed: 'Completed',
  cancelled: 'Cancelled',
  'no-show': 'No Show',
};

export const DESK_VISIT_DURATIONS = [10, 15, 20, 30, 45, 60] as const;

/** Each clinician's visits, in the order the clinicians are listed; a clinician with none still has a group. */
export function visitsByClinician<C extends { id: string }>(visits: FrontDeskVisit[], clinicians: C[]): Array<{ clinician: C; visits: FrontDeskVisit[] }> {
  return clinicians.map((clinician) => ({
    clinician,
    visits: visits
      .filter((visit) => visit.clinicianId === clinician.id)
      .sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt) || a.id.localeCompare(b.id)),
  }));
}

/** The day before or after a yyyy-MM-dd day, as a yyyy-MM-dd day. Calendar arithmetic, no time zone. */
export function shiftDay(day: string, by: number): string {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  const shifted = new Date(Date.UTC(y, m - 1, d + by));
  return shifted.toISOString().slice(0, 10);
}
