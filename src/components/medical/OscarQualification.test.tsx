// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { OscarIntegrationSummary } from '@/lib/api/client';
import { OscarIntegrationSettings } from './OscarIntegrationSettings';
import { OscarSchedulePanel } from './OscarSchedulePanel';

const oscar = vi.hoisted(() => ({
  integrations: vi.fn(),
  schedule: vi.fn(),
  initiate: vi.fn(),
  disconnect: vi.fn(),
  testConnection: vi.fn(),
  searchPatients: vi.fn(),
}));
vi.mock('@/lib/api/client', () => ({ api: { oscar } }));

const integration = (overrides: Partial<OscarIntegrationSummary> = {}): OscarIntegrationSummary => ({
  id: 'synthetic-live', practice_id: 'synthetic-practice', organization_name: 'Synthetic clinic',
  display_name: 'Unqualified installation', base_url: 'https://example.invalid/oscar',
  time_zone: 'America/Toronto', mode: 'live', adapter_profile: 'unverified', status: 'ready',
  connection_status: 'connected', capabilities: { schedule: 'unverified', patient_search: 'unverified' },
  ...overrides,
});
beforeEach(() => {
  vi.resetAllMocks();
  oscar.integrations.mockResolvedValue({ data: { integrations: [integration()], liveModeEnabled: false }, error: null });
  oscar.schedule.mockResolvedValue({ data: { appointments: [] }, error: null });
});
afterEach(cleanup);

it('does not request live schedules or expose patient search while qualification is disabled', async () => {
  render(<OscarSchedulePanel date="2026-11-04" />);
  await screen.findByText(/Live OSCAR access is disabled/);
  await waitFor(() => expect(screen.queryByText(/Loading connected OSCAR schedules/)).toBeNull());
  expect(oscar.schedule).not.toHaveBeenCalled();
  expect(screen.queryByRole('button', { name: 'Search OSCAR' })).toBeNull();
  expect(screen.queryByText(/No appointments were returned/)).toBeNull();
});

it('continues loading only mock schedules when both mock and blocked live connections exist', async () => {
  oscar.integrations.mockResolvedValue({ data: {
    integrations: [integration(), integration({ id: 'synthetic-test', mode: 'test', adapter_profile: 'mock_test' })],
    liveModeEnabled: false,
  }, error: null });
  render(<OscarSchedulePanel date="2026-11-04" />);
  await screen.findByText(/No appointments were returned/);
  expect(oscar.schedule).toHaveBeenCalledExactlyOnceWith('synthetic-test', '2026-11-04');
});

it('disables live connection testing but leaves revocation available', async () => {
  render(<OscarIntegrationSettings />);
  const testConnection = await screen.findByRole('button', { name: 'Test connection' });
  expect(testConnection.hasAttribute('disabled')).toBe(true);
  fireEvent.click(testConnection);
  expect(oscar.testConnection).not.toHaveBeenCalled();
  expect(screen.getByRole('button', { name: 'Disconnect' }).hasAttribute('disabled')).toBe(false);
});

it('does not start OAuth for an unqualified disconnected installation', async () => {
  oscar.integrations.mockResolvedValue({ data: {
    integrations: [integration({ connection_status: null })], liveModeEnabled: false,
  }, error: null });
  render(<OscarIntegrationSettings />);
  const connect = await screen.findByRole('button', { name: 'Connect OSCAR Pro' });
  expect(connect.hasAttribute('disabled')).toBe(true);
  fireEvent.click(connect);
  expect(oscar.initiate).not.toHaveBeenCalled();
});
