import { useEffect, useRef } from 'react';
import { unsavedWork, type UnsavedWork } from '@/lib/unsavedWork';

/** Register once per editor identity; callbacks always read its latest state. */
export function useUnsavedWork(identity: string, entry: UnsavedWork) {
  const latest = useRef(entry);
  latest.current = entry;
  useEffect(() => unsavedWork.register({
    dirty: () => latest.current.dirty(),
    save: () => latest.current.save(),
    discard: () => latest.current.discard(),
    abandon: () => latest.current.abandon?.(),
    kept: () => latest.current.kept?.() ?? false,
  }), [identity]);
}
