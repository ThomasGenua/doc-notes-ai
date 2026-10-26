// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { CaptureSourcePicker } from './CaptureSourcePicker';
afterEach(() => { cleanup(); vi.useRealTimers(); });
it('requires an explicit participant confirmation and warns on a silent call source', () => {
  vi.useFakeTimers(); const onConfirm = vi.fn();
  const props = { mode: 'telehealth' as const, disabled: false, recording: true, confirmed: false, onConfirm, onChange: vi.fn() };
  const view = render(<CaptureSourcePicker {...props} levels={{ microphone: 0.5, call: 0 }} />);
  fireEvent.click(screen.getByRole('checkbox')); expect(onConfirm).toHaveBeenCalledWith(true);
  act(() => { vi.advanceTimersByTime(14000); });
  view.rerender(<CaptureSourcePicker {...props} levels={{ microphone: 0.5, call: 0 }} />);
  act(() => { vi.advanceTimersByTime(1000); });
  expect(screen.getByRole('alert').textContent).toContain('call audio');
  expect(screen.getByRole('alert').textContent).toContain('normal silence');
  view.rerender(<CaptureSourcePicker {...props} recording={false} />);
  expect(screen.queryByRole('alert')).toBeNull();
});
