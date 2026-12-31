import { useMemo, useState } from 'react';
import { reviewDirections } from '@/lib/medicationDirections';
import { checkChanges } from '@/lib/noteRefineNumbers';

// The acknowledgement belongs to this exact comparison. Reverting an edit
// cannot restore an earlier acknowledgement, even for identical wording.
export function useRevisionReview(
  baseline: string,
  draft: string | null,
  source?: string | null,
  finding?: string | null,
) {
  const review = useMemo(() => {
    if (draft === null || draft === baseline) return null;
    const check = checkChanges(
      baseline,
      draft,
      finding ? [source, finding].filter(Boolean).join('\n') : source,
    );
    const medications = reviewDirections({ baseline, draft, source, finding });
    return check || medications.length ? { check, medications } : null;
  }, [baseline, draft, source, finding]);
  const [accepted, setAccepted] = useState<typeof review>(null);
  return {
    review,
    confirmed: review === null || accepted === review,
    confirm: (ok: boolean) => setAccepted(ok ? review : null),
  };
}
