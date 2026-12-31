import { useEffect, useState } from 'react';

// Unmount the review and invalidate outstanding workflow requests when the tab is hidden.
export function useReviewDisclosure() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const close = () => {
      if (document.hidden) setOpen(false);
    };
    document.addEventListener('visibilitychange', close);
    return () => document.removeEventListener('visibilitychange', close);
  }, [open]);
  return [open, setOpen] as const;
}
