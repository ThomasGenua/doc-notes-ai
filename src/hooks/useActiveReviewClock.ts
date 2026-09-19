import { useEffect, useRef } from 'react';
import { ActiveReviewClock } from '@/lib/reviewBurden';

export function useActiveReviewClock(identity: string) {
  const ref = useRef({ identity, clock: new ActiveReviewClock() });
  if (ref.current.identity !== identity) ref.current = { identity, clock: new ActiveReviewClock() };
  useEffect(() => {
    const clock = ref.current.clock;
    const pause = () => clock.pause(performance.now());
    window.addEventListener('blur', pause);
    document.addEventListener('visibilitychange', pause);
    return () => { window.removeEventListener('blur', pause); document.removeEventListener('visibilitychange', pause); };
  }, [identity]);
  return {
    activity: () => { if (document.visibilityState === 'visible' && document.hasFocus()) ref.current.clock.activity(performance.now()); },
    read: () => ref.current.clock.read(performance.now()),
  };
}
