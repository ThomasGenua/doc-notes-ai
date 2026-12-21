import type { ClinicPracticeBilling, FrontDeskVisit, StaffSeatState } from '@/lib/api/client';
import { formatClinicTime } from '@/lib/clinicTime';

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

const ACTIONS_BY_STATUS: Record<string, DeskAction[]> = {
  scheduled: ['confirm', 'check-in', 'move', 'no-show', 'cancel'],
  confirmed: ['check-in', 'move', 'no-show', 'cancel'],
  'checked-in': ['cancel'],
};

/** Where a visit stands against the clock, in the clinic's days (yyyy-MM-dd). */
export interface VisitClock {
  day: string;
  today: string;
  /** Its time has come. */
  due: boolean;
}

/**
 * What the front desk may do with a visit where it stands. Before check-in the
 * visit is the desk's to confirm, move or close; once the patient is in it is
 * the clinician's, except for a patient who leaves before being seen.
 *
 * With the clock, nobody is checked in on a day that has not come, or marked a
 * no-show before their time: neither can be undone at the desk, and next
 * week's list looks exactly like today's.
 */
export function deskActions(status: string, clock?: VisitClock): DeskAction[] {
  const actions = ACTIONS_BY_STATUS[status] ?? [];
  if (!clock) return [...actions];
  return actions.filter((action) => (action === 'check-in' ? clock.day <= clock.today : action === 'no-show' ? clock.due : true));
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

/** What a caller chose on the clinic's phone line (server/src/frontdesk/reception.ts). */
export const DESK_CALL_REASONS: Record<string, string> = {
  book: 'Wants to book a visit',
  change: 'Wants to change a visit',
  cancel: 'Wants to cancel a visit',
  callback: 'Asked for a call back',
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

/**
 * What a refused front desk request means, by the server's code
 * (docs/front-desk.md, Routes). Catalog source strings, translated where shown:
 * the server answers in English, and the desk is used in French.
 */
export const DESK_REFUSALS: Record<string, string> = {
  not_practice_staff: 'The front desk is for a clinic’s office staff. This account is not office staff in a practice.',
  staff_seat_required: 'Your clinic has not added an office staff seat for you yet. Ask the practice owner to add one.',
  two_factor_required: 'Your clinic requires two-factor authentication at the front desk. Turn it on in Account security, then come back here.',
  clinician_not_shared: 'That clinician’s schedule is not open to the front desk.',
  patient_not_found: 'That patient is not on this clinician’s list.',
  visit_overlaps: 'That time overlaps another visit for this clinician.',
  visit_started: 'This visit has started. Only the clinician can change it now.',
  visit_change_refused: 'That change is not allowed for this visit.',
  time_out_of_range: 'Choose a time from today up to two years ahead.',
  search_too_short: 'Type at least two letters of the name, a date of birth or a health card number.',
  invalid_request: 'That was not accepted. Check what you entered and try again.',
  rate_limited: 'Too many requests in a short time. Wait a moment and try again.',
};

const DESK_CLOSED = new Set(['not_practice_staff', 'staff_seat_required', 'two_factor_required']);

/**
 * Whether a refusal closes the desk itself, whatever was asked: the account is
 * signed out or suspended, is not office staff any more, has no seat, or needs
 * two-factor. What is on screen is then no longer theirs to see.
 */
export function deskClosed(error: { code?: string; status?: number } | null | undefined): boolean {
  if (!error) return false;
  return DESK_CLOSED.has(error.code ?? '') || error.status === 401 || error.status === 402 || error.status === 403;
}

const OPENING = 9 * 60;
const LAST_START = 23 * 60 + 55;
const nextFive = (minutes: number) => Math.ceil(minutes / 5) * 5;
const minutesOf = (hhmm: string) => {
  const [hours, minutes] = hhmm.split(':').map(Number) as [number, number];
  return hours * 60 + minutes;
};

/**
 * The time a new booking starts out at: the clinician's first gap long enough
 * for it, from nine in the morning, or from now when the day is today. Only a
 * starting point, in the clinic's clock. The server still refuses an overlap.
 */
export function nextFreeTime(visits: FrontDeskVisit[], clinicianId: string, day: string, duration: number, now: Date): string {
  const fromNow = formatClinicTime(now, 'yyyy-MM-dd') === day ? nextFive(minutesOf(formatClinicTime(now, 'HH:mm'))) : 0;
  let start = Math.max(OPENING, fromNow);
  const taken = visits
    .filter((visit) => visit.clinicianId === clinicianId && visit.status !== 'cancelled' && visit.status !== 'no-show')
    .map((visit) => {
      const from = minutesOf(formatClinicTime(new Date(visit.scheduledAt), 'HH:mm'));
      return { from, until: from + visit.durationMinutes };
    })
    .sort((a, b) => a.from - b.from);
  for (const visit of taken) {
    if (visit.until <= start) continue;
    if (visit.from >= start + duration) break;
    start = nextFive(visit.until);
  }
  const at = Math.min(start, LAST_START);
  return `${String(Math.floor(at / 60)).padStart(2, '0')}:${String(at % 60).padStart(2, '0')}`;
}
