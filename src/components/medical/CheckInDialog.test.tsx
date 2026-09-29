// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { CheckInDialog } from './CheckInDialog';

/**
 * The dialog stays mounted between patients. "Arrived" was fixed at the first
 * mount and printed in the device's zone, and a note typed for one patient was
 * still in the box for the next.
 */

const SCHEDULED = new Date('2026-09-29T14:00:00Z');

function renderDialog(open: boolean, onConfirm = vi.fn()) {
  const view = render(
    <CheckInDialog open={open} onOpenChange={() => undefined} patientName="Ana First" appointmentTime={SCHEDULED} onConfirm={onConfirm} />,
  );
  const again = (nextOpen: boolean) =>
    view.rerender(
      <CheckInDialog open={nextOpen} onOpenChange={() => undefined} patientName="Ana First" appointmentTime={SCHEDULED} onConfirm={onConfirm} />,
    );
  return { again, onConfirm };
}

const arrived = () => screen.getByText('Arrived:').nextElementSibling!.textContent;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('the arrival time', () => {
  it('is the time the dialog was opened, in the clinic zone', () => {
    vi.setSystemTime(new Date('2026-09-29T13:07:00Z')); // 9:07 in Toronto
    renderDialog(true);
    expect(arrived()).toBe('9:07 AM');
  });

  it('is read again each time the dialog opens, not fixed at the first mount', () => {
    vi.setSystemTime(new Date('2026-09-29T13:07:00Z'));
    const { again } = renderDialog(true);
    expect(arrived()).toBe('9:07 AM');

    again(false);
    vi.setSystemTime(new Date('2026-09-29T17:42:00Z')); // 1:42 PM in Toronto
    again(true);
    expect(arrived()).toBe('1:42 PM');
  });

  it('is shown in the clinic zone whatever zone the device is in', () => {
    // 01:30 UTC is 9:30 the previous evening in Toronto.
    vi.setSystemTime(new Date('2026-09-30T01:30:00Z'));
    renderDialog(true);
    expect(arrived()).toBe('9:30 PM');
  });
});

describe('the check-in note', () => {
  it('does not carry over to the next patient when the dialog is cancelled and reopened', () => {
    vi.setSystemTime(new Date('2026-09-29T13:07:00Z'));
    const { again } = renderDialog(true);
    fireEvent.change(screen.getByLabelText('Check-in Notes (optional)'), { target: { value: 'Wheelchair' } });
    again(false);
    again(true);
    expect((screen.getByLabelText('Check-in Notes (optional)') as HTMLTextAreaElement).value).toBe('');
  });

  it('sends the note that was typed, and nothing when none was', () => {
    vi.setSystemTime(new Date('2026-09-29T13:07:00Z'));
    const first = renderDialog(true);
    fireEvent.change(screen.getByLabelText('Check-in Notes (optional)'), { target: { value: 'Wheelchair' } });
    fireEvent.click(screen.getByRole('button', { name: /Confirm Check-In/ }));
    expect(first.onConfirm).toHaveBeenCalledWith('Wheelchair');
    cleanup();

    const second = renderDialog(true);
    fireEvent.click(screen.getByRole('button', { name: /Confirm Check-In/ }));
    expect(second.onConfirm).toHaveBeenCalledWith(undefined);
  });
});
