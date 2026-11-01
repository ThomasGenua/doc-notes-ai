// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
const invoke = vi.fn();
vi.mock('@/lib/api/client', () => ({ api: { functions: { invoke: (...args: unknown[]) => invoke(...args) } } }));
vi.mock('@/hooks/useUiTranslation', () => ({ useUiTranslation: () => (s: string) => s }));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock('@/hooks/useVerifiedCitations', () => ({ useVerifiedCitations: () => ({ citations: [], verifying: false, receive: vi.fn(), reset: vi.fn() }) }));
import { TreatmentSuggestionsWidget } from './TreatmentSuggestionsWidget';
afterEach(cleanup);
beforeEach(() => invoke.mockReset());
const props = { diagnosis: 'Test complaint', patientName: 'Test Patient', patientId: 'patient-1', aiConsented: true };
describe('treatment suggestions', () => {
  it('explains missing consent and sends nothing', () => {
    render(<TreatmentSuggestionsWidget {...props} aiConsented={false} />);
    expect(screen.getByRole('status').textContent).toContain('record their consent');
    fireEvent.click(screen.getByRole('button', { name: 'Get Suggestions' }));
    expect(invoke).not.toHaveBeenCalled();
  });
  it('displays a successful response from one click with the consent acknowledgement', async () => {
    invoke.mockResolvedValue({ data: { suggestions: 'Review the documented plan.', citations: [] }, error: null });
    render(<TreatmentSuggestionsWidget {...props} />);
    fireEvent.click(screen.getByRole('button', { name: 'Get Suggestions' }));
    expect(await screen.findByText('Review the documented plan.')).toBeTruthy();
    expect(invoke).toHaveBeenCalledOnce();
    expect(invoke).toHaveBeenCalledWith('treatment-suggestions', expect.objectContaining({ body: expect.objectContaining({ aiConsent: true, patient: expect.objectContaining({ id: 'patient-1' }) }) }));
  });
  it.each([{ data: {}, error: null }, { data: null, error: { message: 'disabled' } }])('shows an inline failure for an empty or refused response', async (response) => {
    invoke.mockResolvedValue(response);
    render(<TreatmentSuggestionsWidget {...props} />);
    fireEvent.click(screen.getByRole('button', { name: 'Get Suggestions' }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('could not be generated'));
    expect(screen.getByRole('button', { name: 'Regenerate' })).toBeTruthy();
  });
});
