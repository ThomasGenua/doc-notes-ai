import { useEffect, useState } from 'react';
import { api } from '@/lib/api/client';

/**
 * How many free notes a new account gets on this deployment, for the public
 * pages. Null until the server has answered, and if it does not.
 *
 * The number is a server setting and can be zero. A page must therefore be
 * true without it: say what is always the case, and add the free notes only
 * once this returns a number above zero.
 */
let known: number | null = null;
let asked: Promise<number | null> | null = null;

function ask(): Promise<number | null> {
  asked ??= api.billing.offer().then(
    (result) => {
      const limit = result.data?.trialNoteLimit;
      known = typeof limit === 'number' && Number.isInteger(limit) && limit >= 0 ? limit : null;
      // A failed answer may be a server that is starting; the next page asks again.
      if (known === null) asked = null;
      return known;
    },
    () => { asked = null; return null; },
  );
  return asked;
}

export function useTrialOffer(): number | null {
  const [limit, setLimit] = useState<number | null>(known);
  useEffect(() => {
    let active = true;
    void ask().then((value) => { if (active) setLimit(value); });
    return () => { active = false; };
  }, []);
  return limit;
}

/** For tests: forget what an earlier test was told. */
export function resetTrialOfferForTests(): void {
  known = null;
  asked = null;
}
