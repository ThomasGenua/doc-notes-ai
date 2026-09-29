// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const invoke = vi.fn();
vi.mock('@/integrations/supabase/client', () => ({ supabase: { functions: { invoke: (...args: unknown[]) => invoke(...args) } } }));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: vi.fn() }) }));

const { CriticalFactsTray } = await import('./CriticalFactsTray');

beforeEach(() => { invoke.mockReset(); });
afterEach(cleanup);

const props = { transcript: 'Patient: I am allergic to penicillin.', note: 'Plan\nRest.', headings: ['Plan'] };

it('does not send the transcript for review without consent for this visit, and says why', () => {
  render(<CriticalFactsTray {...props} aiConsented={false} />);
  const button = screen.getByRole('button', { name: /review encounter/i }) as HTMLButtonElement;
  expect(button.disabled).toBe(true);
  expect(screen.getByText(/Record the patient's consent before sending a transcript/i)).toBeTruthy();
  fireEvent.click(button);
  expect(invoke).not.toHaveBeenCalled();
});

it('sends the consent it was given', async () => {
  invoke.mockResolvedValue({ data: { facts: [] }, error: null });
  render(<CriticalFactsTray {...props} aiConsented />);
  fireEvent.click(screen.getByRole('button', { name: /review encounter/i }));
  await waitFor(() => expect(invoke).toHaveBeenCalled());
  expect(invoke.mock.calls[0]![1].body.aiConsent).toBe(true);
});
