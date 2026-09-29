/**
 * The daily schedule's rules, stated once so the schedule, the appointment
 * dialog and the tests agree on them.
 *
 * Three things live here. What a refused write means (the database refuses
 * for different reasons and a clinician needs to be told which). What a visit
 * may still be done to (cancel, mark as a no-show, change its patient). And
 * how the day is counted — "upcoming" is a visit whose start is still ahead,
 * not every booking that has not been checked in, so a visit the patient never
 * arrived for stops looking like something still to come.
 */
import { canTransitionAppointment } from './appointmentStatus';
import type { Translate } from './uiMessages';

export type ScheduleRefusal = 'overlap' | 'invalid-transition' | 'state-changed' | 'other';

/** The parts of a failed write this module reads. */
export interface ScheduleWriteFailure {
  code?: string | undefined;
  status?: number | undefined;
  message?: string | undefined;
}

/**
 * Why a write to an appointment was refused.
 *
 * The API reports the database's SQLSTATE as `code`: 23P01 is the overlap
 * check, 23514 an impossible status change, 40001 and 55000 a row that moved
 * or is not in a state the action fits. The dialog used to treat any 409 as an
 * overlap, which told a clinician to pick another time for a refusal that had
 * nothing to do with time.
 */
export function classifyScheduleRefusal(error: ScheduleWriteFailure | null | undefined): ScheduleRefusal {
  if (!error) return 'other';
  switch (error.code) {
    case '23P01':
      return 'overlap';
    case '23514':
      return 'invalid-transition';
    case '40001':
    case '55000':
      return 'state-changed';
    default:
      break;
  }
  // A response without a code still names an overlap in its message.
  if (/overlaps another/i.test(error.message ?? '')) return 'overlap';
  return 'other';
}

export type ScheduleAction = 'check-in' | 'start' | 'status' | 'save' | 'book' | 'cancel' | 'no-show';

/** The sentence for a refused write, in the clinician's language. */
export function scheduleRefusalMessage(kind: ScheduleRefusal, action: ScheduleAction, ui: Translate): string {
  switch (kind) {
    case 'overlap':
      return ui('This time overlaps another appointment');
    case 'invalid-transition':
      return ui('That change is not allowed for a visit in this status. The schedule has been refreshed.');
    case 'state-changed':
      return ui('This visit was changed elsewhere, or is no longer in a state where that is allowed. The schedule has been refreshed.');
    default:
      break;
  }
  switch (action) {
    case 'check-in':
      return ui('Failed to check in patient.');
    case 'start':
      return ui('Could not start the encounter.');
    case 'status':
      return ui('Could not change the appointment status.');
    case 'book':
      return ui('Failed to book appointment');
    case 'save':
      return ui('Failed to reschedule appointment');
    case 'cancel':
      return ui('Failed to cancel appointment');
    case 'no-show':
      return ui('Could not record the no-show.');
  }
}

/** A refusal that means the screen is showing a visit as it no longer is. */
export function refusalNeedsRefresh(kind: ScheduleRefusal): boolean {
  return kind === 'invalid-transition' || kind === 'state-changed';
}

/** Statuses from which the patient has been seen or is being seen. */
const STARTED = ['checked-in', 'in-room', 'with-provider', 'checkout', 'completed'];

export function visitHasStarted(status: string, checkedInAt?: Date | null): boolean {
  return STARTED.includes(status) || Boolean(checkedInAt);
}

/**
 * Whether a visit's patient may still be changed from the dialog.
 *
 * The database refuses the change once the visit has started or a note or
 * recording is filed against it; the dialog mirrors that so the picker is
 * disabled with an explanation instead of failing on save. `filedAgainst` is
 * null while it has not been read, which is treated as locked: a picker that
 * is briefly disabled is better than one that is briefly wrong.
 */
export function patientChangeLocked(
  visit: { status: string; checkedInAt?: Date | null },
  filedAgainst: boolean | null,
): boolean {
  return visitHasStarted(visit.status, visit.checkedInAt) || filedAgainst !== false;
}

/** Cancelling is offered only where the status rules allow it. */
export function canCancelVisit(status: string): boolean {
  return status !== 'cancelled' && canTransitionAppointment(status, 'cancelled');
}

/** A booked visit whose start has passed and who never arrived. */
export function isNotCheckedIn(visit: { status: string; scheduledAt: Date }, now: Date): boolean {
  return (visit.status === 'scheduled' || visit.status === 'confirmed') && visit.scheduledAt.getTime() <= now.getTime();
}

/** Recording a no-show is offered only for a booked visit whose start has passed. */
export function canMarkNoShow(visit: { status: string; scheduledAt: Date }, now: Date): boolean {
  return isNotCheckedIn(visit, now) && canTransitionAppointment(visit.status, 'no-show');
}

export interface ScheduleCounts {
  total: number;
  checkedIn: number;
  /** Booked, and the start is still ahead. */
  upcoming: number;
  /** Booked, the start has passed, and the patient has not been checked in. */
  notCheckedIn: number;
  completed: number;
}

export function scheduleCounts(
  visits: ReadonlyArray<{ status: string; scheduledAt: Date }>,
  now: Date,
): ScheduleCounts {
  const counts: ScheduleCounts = { total: visits.length, checkedIn: 0, upcoming: 0, notCheckedIn: 0, completed: 0 };
  for (const visit of visits) {
    if (visit.status === 'completed') counts.completed += 1;
    else if (visit.status === 'checked-in') counts.checkedIn += 1;
    else if (isNotCheckedIn(visit, now)) counts.notCheckedIn += 1;
    else if (visit.status === 'scheduled' || visit.status === 'confirmed') counts.upcoming += 1;
  }
  return counts;
}
