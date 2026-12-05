// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { CheckInDialog } from './CheckInDialog';

afterEach(cleanup);

it('retains the arrival note after a failed check-in and closes after the retry succeeds', async () => {
  const confirm = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  const close = vi.fn();
  render(<CheckInDialog open onOpenChange={close} patientName="Synthetic visit"
    appointmentTime={new Date('2026-01-12T15:00:00Z')} onConfirm={confirm} />);
  const notes = screen.getByLabelText('Check-in Notes (optional)') as HTMLTextAreaElement;
  const button = screen.getByRole('button', { name: 'Confirm Check-In' }) as HTMLButtonElement;
  fireEvent.change(notes, { target: { value: 'Synthetic arrival note' } });
  fireEvent.click(button);
  await waitFor(() => expect(button.disabled).toBe(false));
  expect(close).not.toHaveBeenCalled();
  expect(notes.value).toBe('Synthetic arrival note');
  fireEvent.click(button);
  await waitFor(() => expect(close).toHaveBeenCalledWith(false));
  expect(confirm.mock.calls).toEqual([['Synthetic arrival note'], ['Synthetic arrival note']]);
});
