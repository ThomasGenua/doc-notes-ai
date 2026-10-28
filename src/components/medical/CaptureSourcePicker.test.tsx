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
it('says how a phone visit is heard, because only the clinician knows whether it is on a desk phone', () => {
  const props = { mode: 'microphone' as const, disabled: false, recording: false, confirmed: false, onConfirm: vi.fn(), onChange: vi.fn() };
  const view = render(<CaptureSourcePicker {...props} visit="phone" />);
  expect(screen.getByText(/put the call on speaker/)).toBeTruthy();
  expect(screen.getByRole('option', { name: /desk phone on speaker/ })).toBeTruthy();
  view.rerender(<CaptureSourcePicker {...props} visit="video" />);
  expect(screen.queryByText(/put the call on speaker/)).toBeNull();
});
