// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, fireEvent, cleanup } from '@testing-library/react';

/**
 * The Reminder Settings screen used to write to localStorage, where no
 * reminder job could ever read the values — a clinician on a second
 * workstation saw the defaults, and nothing they configured took effect.
 * It now persists server-side (GET/POST /clinical/reminder-settings). This
 * test pins that saving calls the API and that localStorage is left untouched.
 */

const apiGet = vi.fn();
const apiPost = vi.fn();

vi.mock('@/lib/api/client', () => ({ apiGet, apiPost }));

const toastSuccess = vi.fn();
const toastError = vi.fn();
vi.mock('sonner', () => ({
  toast: { success: (...a: unknown[]) => toastSuccess(...a), error: (...a: unknown[]) => toastError(...a) },
}));

const { USER } = vi.hoisted(() => ({ USER: { id: 'phys-1' } }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: USER }) }));

const { ReminderSettingsView } = await import('./ReminderSettingsView');

beforeEach(() => {
  localStorage.clear();
  apiGet.mockReset();
  apiPost.mockReset();
  toastSuccess.mockReset();
  toastError.mockReset();
  apiGet.mockResolvedValue({ data: null, error: null });
  apiPost.mockResolvedValue({ data: null, error: null });
});

afterEach(() => cleanup());

describe('ReminderSettingsView persists to the account, not the browser', () => {
  it('loads settings from the API on mount', async () => {
    render(<ReminderSettingsView />);
    await waitFor(() => expect(apiGet).toHaveBeenCalledWith('/clinical/reminder-settings'));
  });

  it('saves through the API and never writes localStorage', async () => {
    render(<ReminderSettingsView />);
    await waitFor(() => expect(apiGet).toHaveBeenCalled());

    fireEvent.click(screen.getByRole('button', { name: /save settings/i }));

    await waitFor(() => expect(apiPost).toHaveBeenCalled());
    const [path, body] = apiPost.mock.calls[0] as [string, unknown];
    expect(path).toBe('/clinical/reminder-settings');
    expect((body as { enabled: boolean }).enabled).toBe(true);

    expect(localStorage.length).toBe(0);
    expect(toastSuccess).toHaveBeenCalled();
  });

  it('does not claim saved when the write fails', async () => {
    apiPost.mockResolvedValue({ data: null, error: { message: 'permission denied' } });
    render(<ReminderSettingsView />);
    await waitFor(() => expect(apiGet).toHaveBeenCalled());

    fireEvent.click(screen.getByRole('button', { name: /save settings/i }));

    await waitFor(() => expect(toastError).toHaveBeenCalled());
    expect(toastSuccess).not.toHaveBeenCalled();
    expect(localStorage.length).toBe(0);
  });
});
