// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { useReloadBlocker } from './useReloadBlocker';
import { reloadBlocked } from '@/lib/updateSafety';
afterEach(cleanup);
it('tracks current recording state, warns on browser reload and releases only its own blocker', () => {
  const Capture = ({ active }: { active: boolean }) => { useReloadBlocker(() => active); return null; };
  const first = render(<Capture active />), second = render(<Capture active />);
  expect(reloadBlocked()).toBe(true);
  const event = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(event); expect(event.defaultPrevented).toBe(true);
  first.rerender(<Capture active={false} />); expect(reloadBlocked()).toBe(true);
  second.unmount(); expect(reloadBlocked()).toBe(false);
  const safe = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(safe); expect(safe.defaultPrevented).toBe(false);
});
