// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { TreatmentSuggestionsWidget } from './TreatmentSuggestionsWidget';
const invoke = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/client', () => ({ api: { functions: { invoke } } }));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock('@/hooks/useVerifiedCitations', () => ({ useVerifiedCitations: () => ({ citations: [], verifying: false, receive: vi.fn(), reset: vi.fn() }) }));
afterEach(() => { cleanup(); invoke.mockReset(); });
it('explains why a missing assessment prevents a request', () => {
  render(<TreatmentSuggestionsWidget diagnosis="" patientName="Synthetic" />);
  expect(screen.getByText(/A chief complaint alone is not a diagnosis/)).toBeTruthy();
  expect((screen.getByRole('button', { name: 'Get Suggestions' }) as HTMLButtonElement).disabled).toBe(true);
  expect(invoke).not.toHaveBeenCalled();
});
it.each([{ data: null, error: { message: 'Clinical AI disabled' } }, { data: { suggestions: '' }, error: null }])('shows an inline error when no suggestions can be produced', async result => {
  invoke.mockResolvedValue(result);
  render(<TreatmentSuggestionsWidget diagnosis="Reviewed assessment" patientName="Synthetic" />);
  fireEvent.click(screen.getByRole('button', { name: 'Get Suggestions' }));
  expect((await screen.findByRole('alert')).textContent).toContain('Your note has not changed');
});
