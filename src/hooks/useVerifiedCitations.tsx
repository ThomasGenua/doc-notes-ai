import { useCallback, useRef, useState } from 'react';
import { type Citation, verifyCitations } from '@/lib/citations';

/**
 * Holds a citation list and checks it against PubMed/Crossref in the
 * background.
 *
 * Citations land unverified and are replaced with graded ones a moment later,
 * rather than the caller awaiting verification before showing anything. Each
 * citation costs a rate-limited round trip, so blocking an answer the
 * clinician can already read on a check of its footnotes is the wrong trade.
 */
export function useVerifiedCitations() {
  const [citations, setCitations] = useState<Citation[]>([]);
  const [verifying, setVerifying] = useState(false);
  /**
   * Guards against a slow verification from an earlier run overwriting a newer
   * answer's citations — easy to trigger by re-running a query while the first
   * check is still in flight.
   */
  const runRef = useRef(0);

  const receive = useCallback(async (incoming: Citation[]) => {
    const run = ++runRef.current;
    setCitations(incoming);

    if (!incoming || incoming.length === 0) {
      setVerifying(false);
      return;
    }

    setVerifying(true);
    const verified = await verifyCitations(incoming);
    if (runRef.current !== run) return;
    setCitations(verified);
    setVerifying(false);
  }, []);

  const reset = useCallback(() => {
    runRef.current++;
    setCitations([]);
    setVerifying(false);
  }, []);

  return { citations, verifying, receive, reset };
}
