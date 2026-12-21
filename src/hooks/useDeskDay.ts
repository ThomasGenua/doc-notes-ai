import { useCallback, useEffect, useRef, useState } from 'react';
import { api, type ApiError, type FrontDeskOverview, type FrontDeskVisit } from '@/lib/api/client';
import { deskClosed } from '@/lib/officeStaff';

/** How often a desk that is left open asks whether anything is new. */
export const DESK_CHECK_MS = 60_000;

interface Sheet {
  /** The clinic and day these visits are of. */
  key: string;
  visits: FrontDeskVisit[];
  clinicians: FrontDeskOverview['clinicians'] | null;
  more: boolean;
  outOfDate: boolean;
  checkedAt: number;
}

export type DeskDay =
  | { state: 'loading' }
  | { state: 'failed'; error: ApiError }
  | {
    state: 'ready';
    visits: FrontDeskVisit[];
    /** Whose schedules were open when the day was answered. Null from a server that does not say. */
    clinicians: FrontDeskOverview['clinicians'] | null;
    /** The day has more visits than one answer carries. */
    more: boolean;
    /** The last question got no answer, so this may not be how the day stands. */
    outOfDate: boolean;
    /** When the server last said this is how the day stands. */
    checkedAt: number;
  };

/**
 * One day's visits at the front desk, kept current while the page is open.
 *
 * A clinic has more than one desk, and the clinician changes the same book. The
 * day is asked for again when the page is returned to and once a minute while
 * it is on screen, naming the version already shown; until something changes the
 * server answers "unchanged" and nothing is read or recorded again.
 *
 *   * The visits of one day are never shown under another: until the day asked
 *     for has been answered, it is loading.
 *   * A refusal takes the visits off the screen (a seat ended, the staff member
 *     was removed, two-factor is now required).
 *   * No answer at all leaves them there, marked as possibly out of date.
 */
export function useDeskDay(practiceId: string, day: string, refresh: number, enabled: boolean): DeskDay {
  const key = `${practiceId} ${day}`;
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [failure, setFailure] = useState<{ key: string; error: ApiError } | null>(null);
  // The last question asked. The answer to an earlier one is dropped: a slow
  // answer from before a change never replaces the one from after it.
  const asked = useRef(0);
  const waiting = useRef(false);
  const shown = useRef<{ key: string; version?: string } | null>(null);

  const ask = useCallback(async () => {
    const question = asked.current + 1;
    asked.current = question;
    waiting.current = true;
    const known = shown.current?.key === key ? shown.current.version : undefined;
    const { data, error } = await (known ? api.frontDesk.schedule(practiceId, day, known) : api.frontDesk.schedule(practiceId, day));
    if (question !== asked.current) return;
    waiting.current = false;

    if (data && !error) {
      const checkedAt = Date.now();
      shown.current = { key, version: data.version };
      setFailure(null);
      setSheet((current) => (data.unchanged && current?.key === key
        ? { ...current, outOfDate: false, checkedAt }
        : { key, visits: data.visits, clinicians: data.clinicians ?? null, more: data.more === true, outOfDate: false, checkedAt }));
      return;
    }
    const problem = error ?? { message: '' };
    if (deskClosed(problem)) {
      shown.current = null;
      setSheet(null);
    } else {
      setSheet((current) => (current?.key === key ? { ...current, outOfDate: true } : current));
    }
    setFailure({ key, error: problem });
  }, [practiceId, day, key]);

  useEffect(() => {
    if (!enabled) return;
    setFailure(null);
    void ask();
    return () => {
      // An answer still on its way is about a day no longer on screen.
      asked.current += 1;
      waiting.current = false;
    };
  }, [ask, enabled, refresh]);

  useEffect(() => {
    if (!enabled) return;
    const check = () => {
      if (document.visibilityState !== 'hidden' && !waiting.current) void ask();
    };
    const timer = window.setInterval(check, DESK_CHECK_MS);
    window.addEventListener('focus', check);
    document.addEventListener('visibilitychange', check);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', check);
      document.removeEventListener('visibilitychange', check);
    };
  }, [ask, enabled]);

  if (sheet?.key === key) {
    return { state: 'ready', visits: sheet.visits, clinicians: sheet.clinicians, more: sheet.more, outOfDate: sheet.outOfDate, checkedAt: sheet.checkedAt };
  }
  if (failure?.key === key) return { state: 'failed', error: failure.error };
  return { state: 'loading' };
}
