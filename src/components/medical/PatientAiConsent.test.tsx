// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { PatientAiConsent } from './PatientAiConsent';
const { fetchStatus, record } = vi.hoisted(() => ({ fetchStatus: vi.fn(), record: vi.fn() }));
vi.mock('@/lib/api/client', () => ({
  fetchPatientAiConsent: (...args: unknown[]) => fetchStatus(...args),
  recordPatientAiConsent: (...args: unknown[]) => record(...args),
  fetchAiBoundary: async () => ({ data: { consentKind: 'cross-border', consentNotice: 'Synthetic consent notice', consentNoticeVersion: 'test-version' }, error: null }),
}));
afterEach(() => { cleanup(); vi.clearAllMocks(); });
const empty = { data: { active: false, latest: null, history: [] }, error: null };
describe('patient consent isolation', () => {
  it('resets the checkbox and ignores a late save for the previous patient', async () => {
    fetchStatus.mockResolvedValue(empty);
    let resolve!: (result: unknown) => void;
    record.mockImplementation(() => new Promise(done => { resolve = done; }));
    const { rerender } = render(<PatientAiConsent patientId="synthetic-one" />);
    const box = await screen.findByRole('checkbox', { name: 'Synthetic consent notice' });
    await waitFor(() => expect(box.hasAttribute('disabled')).toBe(false));
    fireEvent.click(box);
    rerender(<PatientAiConsent patientId="synthetic-two" />);
    await act(async () => { resolve({ data: {}, error: null }); });
    expect(screen.getByRole('checkbox', { name: 'Synthetic consent notice' }).getAttribute('aria-checked')).toBe('false');
    expect(record).toHaveBeenCalledTimes(1);
    expect(record.mock.calls[0][0]).toBe('synthetic-one');
  });
  it('clears the previous chart status immediately when the patient changes', async () => {
    fetchStatus.mockResolvedValueOnce({ data: { active: true, latest: { occurred_at: new Date().toISOString(), consent_kind: 'cross-border' }, history: [] }, error: null });
    const { rerender } = render(<PatientAiConsent patientId="synthetic-one" />);
    await screen.findByText(/Active consent recorded/);
    fetchStatus.mockImplementation(() => new Promise(() => {}));
    rerender(<PatientAiConsent patientId="synthetic-two" />);
    expect(screen.queryByText(/Active consent recorded/)).toBeNull();
  });
});
