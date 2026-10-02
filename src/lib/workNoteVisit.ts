import { formatInTimeZone } from 'date-fns-tz';
import { CLINIC_TIME_ZONE } from './clinicTime';

/**
 * The clinic day a work or school note may take from a signed note.
 *
 * Only the day moves. A note for an employer or a school does not receive the
 * complaint, the findings, the assessment, or the plan. The day is the clinic
 * calendar day of `created_at`, which is the same instant the visit check
 * already uses, so the date this sets is a day the record can confirm.
 */
export function clinicDayOfNote(createdAt: Date | string | null | undefined): string {
  if (!createdAt) return '';
  const instant = createdAt instanceof Date ? createdAt : new Date(createdAt);
  if (Number.isNaN(instant.getTime())) return '';
  return formatInTimeZone(instant, CLINIC_TIME_ZONE, 'yyyy-MM-dd');
}
