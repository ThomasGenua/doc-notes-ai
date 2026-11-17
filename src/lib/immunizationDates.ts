import { isCalendarDate, type CalendarDate } from '@/lib/followUpDates';

export interface ImmunizationDates {
  administered: CalendarDate;
  nextDoseDue?: CalendarDate | '';
  lotExpiration?: CalendarDate | '';
}

export interface ImmunizationDateCheck {
  /** Stop the save: the record would say something that cannot be true. */
  errors: string[];
  /** Save, but the clinician should see it: it can be true and matters if it is. */
  warnings: string[];
}

/**
 * What the dates on a vaccine administration record may say.
 *
 * All three are calendar days compared as 'YYYY-MM-DD' strings, so no time
 * zone is crossed. A dose given after its lot expired is a warning, not an
 * error: it happens, and when it does the record has to be writable so the
 * clinic can act on it.
 */
export function checkImmunizationDates(dates: ImmunizationDates, today: CalendarDate): ImmunizationDateCheck {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (!isCalendarDate(dates.administered)) {
    errors.push('Enter the date the vaccine was given.');
    return { errors, warnings };
  }
  if (dates.administered > today) errors.push('The administered date is in the future.');
  if (dates.nextDoseDue && isCalendarDate(dates.nextDoseDue) && dates.nextDoseDue <= dates.administered) {
    errors.push('The next dose must be due after the date this dose was given.');
  }
  if (dates.lotExpiration && isCalendarDate(dates.lotExpiration) && dates.lotExpiration < dates.administered) {
    warnings.push('This lot had expired when the dose was given.');
  }
  return { errors, warnings };
}
