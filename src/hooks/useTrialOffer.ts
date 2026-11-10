import { useEffect, useState } from 'react';

/**
 * How many free notes a new account gets on this deployment, for the public
 * pages. Null until the server has answered, and if it does not.
 *
 * The number is a server setting and can be zero. A page must therefore be
 * true without it: say what is always the case, and add the free notes only
 * once this returns a number above zero.
 *
 * A plain fetch, and deliberately not the API client. The public pages are
 * rendered to HTML when the site is built (src/prerender.tsx), and the client
 * opens a channel between browser tabs as it loads: imported here, it kept
 * the build from ever finishing. src/prerender.scope.test.ts holds that line.
 */
const API_URL: string = import.meta.env.VITE_API_URL ?? 'http://localhost:8080';

let known: number | null = null;
let asked: Promise<number | null> | null = null;

function ask(): Promise<number | null> {
  asked ??= fetch(`${API_URL}/billing/offer`)
    .then((response) => (response.ok ? response.json() : null))
    .then((body: { trialNoteLimit?: unknown } | null) => {
      const limit = body?.trialNoteLimit;
      known = typeof limit === 'number' && Number.isInteger(limit) && limit >= 0 ? limit : null;
      // No answer may be a server that is starting; the next page asks again.
      if (known === null) asked = null;
      return known;
    })
    .catch(() => {
      asked = null;
      return null;
    });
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
