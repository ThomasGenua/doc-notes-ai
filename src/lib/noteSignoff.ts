import { isSameWeek, subDays, startOfWeek } from 'date-fns';

/**
 * The north-star count: notes the physician signed (approved) per week.
 * A note's sign-off time is its last update once approved; drafts and notes
 * sent back for review are "waiting to sign".
 */
export interface SignoffRow {
  status: string | null;
  created_at: string;
  updated_at: string;
}

export interface SignoffCounts {
  signedThisWeek: number;
  signedLastWeek: number;
  waitingToSign: number;
}

export function countSignoffs(rows: SignoffRow[], now: Date = new Date()): SignoffCounts {
  const lastWeek = subDays(startOfWeek(now, { weekStartsOn: 1 }), 7);
  let signedThisWeek = 0;
  let signedLastWeek = 0;
  let waitingToSign = 0;
  for (const r of rows) {
    if (r.status === 'approved') {
      const at = new Date(r.updated_at);
      if (isSameWeek(at, now, { weekStartsOn: 1 })) signedThisWeek++;
      else if (isSameWeek(at, lastWeek, { weekStartsOn: 1 })) signedLastWeek++;
    } else if (r.status === 'draft' || r.status === 'pending_review') {
      waitingToSign++;
    }
  }
  return { signedThisWeek, signedLastWeek, waitingToSign };
}
