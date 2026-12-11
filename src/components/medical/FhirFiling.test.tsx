// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const { post } = vi.hoisted(() => ({ post: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ apiPost: post }));
import { FhirFiling } from './FhirFiling';

const receipt = (matchesCurrent: boolean) => ({
  id: 'filing-1',
  remoteId: 'D1',
  verifiedAt: '2026-12-11T12:00:00Z',
  matchesCurrent,
});
const preview = {
  reviewHash: 'a'.repeat(64),
  patient: 'Synthetic Fixture',
  birthDate: '1981-03-02',
  day: '2026-12-11',
  destination: 'Synthetic EHR',
  text: 'Reviewed synthetic note',
};
const status = (records: object[]) => ({ enabled: true, name: 'Synthetic EHR', records });

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

function open() {
  render(<FhirFiling noteId="note-1" />);
  fireEvent.click(screen.getByText('File through a clinic FHIR connection'));
  fireEvent.click(screen.getByRole('button', { name: 'Check clinic connection' }));
}

async function file() {
  fireEvent.change(await screen.findByLabelText('EMR patient ID'), { target: { value: 'P1' } });
  fireEvent.change(screen.getByLabelText('EMR encounter ID'), { target: { value: 'E1' } });
  fireEvent.click(screen.getByRole('button', { name: 'Match chart and preview signed copy' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Confirm destination and file signed copy' }));
}

it('distinguishes a historical receipt from the current signed note and addenda', async () => {
  post.mockResolvedValue({
    data: status([receipt(false), { ...receipt(true), id: 'filing-2', remoteId: 'D2' }]),
    error: null,
  });
  open();
  await screen.findByText('Earlier signed copy in the EMR · DocumentReference/D1');
  expect(screen.getByText('Verified in the EMR · DocumentReference/D2')).toBeTruthy();
  expect(screen.queryByText('Verified in the EMR · DocumentReference/D1')).toBeNull();
});

it.each(['file', 'reconcile'])('refreshes source-specific receipts after %s, not just the remote ID', async (action) => {
  let checks = 0;
  post.mockImplementation(async (path: string) => ({
    data: path.endsWith('/status')
      ? status(++checks === 1
        ? action === 'file' ? [] : [{ ...receipt(false), remoteId: null, verifiedAt: null }]
        : [receipt(false)])
      : path.endsWith('/preview') ? preview : { remoteId: 'D1' },
    error: null,
  }));
  open();
  if (action === 'file') await file();
  else fireEvent.click(await screen.findByRole('button', { name: 'Reconcile previous filing with the EMR' }));

  await screen.findByText('Earlier signed copy in the EMR · DocumentReference/D1');
  expect(checks).toBe(2);
  expect(screen.queryByText('Verified in the EMR · DocumentReference/D1')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Confirm destination and file signed copy' })).toBeNull();
});

it.each(['disabled', 'failed'])('removes the last receipt when the connection recheck is %s', async (outcome) => {
  let filed = false;
  let recheck = false;
  post.mockImplementation(async (path: string) => {
    if (path.endsWith('/status')) {
      if (recheck) return outcome === 'disabled'
        ? { data: { enabled: false }, error: null }
        : { data: null, error: { message: 'Connection check unavailable.' } };
      return { data: status(filed ? [receipt(true)] : []), error: null };
    }
    if (path.endsWith('/preview')) return { data: preview, error: null };
    filed = true;
    return { data: { remoteId: 'D1' }, error: null };
  });
  open();
  await file();
  await screen.findByText('Verified in the EMR · DocumentReference/D1');
  recheck = true;
  fireEvent.click(screen.getByRole('button', { name: 'Check clinic connection' }));
  await waitFor(() => expect(screen.queryByText('Verified in the EMR · DocumentReference/D1')).toBeNull());
  if (outcome === 'failed') expect((await screen.findByRole('alert')).textContent).toBe('Connection check unavailable.');
  else await screen.findByText(/Your practice has no configured FHIR destination/);
});
