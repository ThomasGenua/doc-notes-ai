// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

/**
 * The screen must not repeat the defect that made it `demo`: a toast that says
 * "saved" while the server refused, and a policy no job reads.
 *
 * These tests drive the real component against a mocked transport. They cover
 * loading, a save that is only confirmed after a 2xx response, a refused save
 * that says nothing was changed, and a load failure that offers a retry.
 */

const transport = vi.hoisted(() => ({ get: vi.fn(), put: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));

vi.mock('@/lib/api/client', () => ({ apiGet: transport.get, apiPut: transport.put }));
vi.mock('sonner', () => ({ toast }));

import { ReminderSettingsView } from './ReminderSettingsView';

const loaded = {
  practice: { id: 'practice-1', name: 'Synthetic Clinic' },
  saved: true,
  settings: {
    enabled: true,
    visitReminderHoursBefore: 48,
    portalMessageNudge: true,
    followUpNudge: true,
    includeClinicName: false,
    channel: 'email' as const,
    updatedAt: '2026-11-26T12:00:00.000Z',
  },
};

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('ReminderSettingsView', () => {
  it('shows a loading state and then the saved policy', async () => {
    let finish: (value: unknown) => void = () => {};
    transport.get.mockReturnValue(new Promise((resolve) => { finish = resolve; }));

    render(<ReminderSettingsView />);
    expect(screen.getByRole('status').textContent).toContain('Loading reminder settings');

    finish({ data: loaded, error: null });
    expect(await screen.findByText('Email reminders for Synthetic Clinic')).toBeTruthy();
    expect((screen.getByLabelText('Hours before the visit') as HTMLInputElement).value).toBe('48');
    expect(screen.getByText('These settings are saved and the hourly reminder job will use them.')).toBeTruthy();
  });

  it('says saved only after the PUT response returns the row', async () => {
    transport.get.mockResolvedValue({ data: loaded, error: null });
    transport.put.mockResolvedValue({
      data: { ...loaded, settings: { ...loaded.settings, visitReminderHoursBefore: 72 } },
      error: null,
    });

    render(<ReminderSettingsView />);
    await screen.findByText('Email reminders for Synthetic Clinic');

    fireEvent.change(screen.getByLabelText('Hours before the visit'), { target: { value: '72' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Settings' }));

    await waitFor(() => expect(transport.put).toHaveBeenCalledTimes(1));
    expect(transport.put).toHaveBeenCalledWith('/reminders/settings', {
      enabled: true,
      visitReminderHoursBefore: 72,
      portalMessageNudge: true,
      followUpNudge: true,
      includeClinicName: false,
      channel: 'email',
    });
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Reminder settings saved'));
    expect(screen.getByText('These settings are saved and the hourly reminder job will use them.')).toBeTruthy();
  });

  it('does not claim success when the server refuses the save', async () => {
    transport.get.mockResolvedValue({ data: loaded, error: null });
    transport.put.mockResolvedValue({ data: null, error: { message: 'Could not save reminder settings' } });

    render(<ReminderSettingsView />);
    await screen.findByText('Email reminders for Synthetic Clinic');
    fireEvent.click(screen.getByRole('button', { name: 'Save Settings' }));

    expect((await screen.findByRole('alert')).textContent).toContain('Nothing was changed');
    expect(toast.success).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledWith('Could not save reminder settings');
    expect(screen.queryByText('These settings are saved and the hourly reminder job will use them.')).toBeNull();
  });

  it('reports a load failure and retries rather than showing defaults as if saved', async () => {
    transport.get
      .mockResolvedValueOnce({ data: null, error: { message: 'Unavailable' } })
      .mockResolvedValueOnce({ data: loaded, error: null });

    render(<ReminderSettingsView />);
    expect((await screen.findByRole('alert')).textContent).toContain('Unavailable');

    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('Email reminders for Synthetic Clinic')).toBeTruthy();
  });

  it('disables saving when the account is not linked to a practice', async () => {
    transport.get.mockResolvedValue({ data: { practice: null, saved: false, settings: loaded.settings }, error: null });

    render(<ReminderSettingsView />);
    expect((await screen.findByRole('alert')).textContent).toContain('Link this account to a practice');
    expect((screen.getByRole('button', { name: 'Save Settings' }) as HTMLButtonElement).disabled).toBe(true);
  });
});
