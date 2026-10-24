// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
const mocks = vi.hoisted(() => ({ user: { id: 'doctor' }, invoke: vi.fn(), toast: vi.fn(), insert: vi.fn() }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: mocks.user }) }));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: mocks.toast }) }));
vi.mock('./ScribeConsent', () => ({ ScribeConsent: ({ onConsented, disabled }: { onConsented: (value: boolean) => void; disabled: boolean }) => <button disabled={disabled} onClick={() => onConsented(true)}>Grant test consent</button> }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: {
  functions: { invoke: mocks.invoke },
  from: (table: string) => {
    const chain = { select: () => chain, eq: () => chain, is: () => chain,
      order: async () => ({ data: table === 'patients' ? [{ id: 'a', first_name: 'Fictional', last_name: 'Alpha' }, { id: 'b', first_name: 'Fictional', last_name: 'Beta' }] : [], error: null }), insert: mocks.insert };
    return chain;
  },
} }));
import { PriorAuthView } from './PriorAuthView';
beforeEach(() => { mocks.invoke.mockReset(); mocks.invoke.mockResolvedValue({ data: { content: 'Fictional letter' }, error: null }); mocks.insert.mockReset(); mocks.insert.mockResolvedValue({ error: null }); });
afterEach(cleanup);
it('requires a chart and consent, sends them, and clears chart-specific fields on patient change', async () => {
  render(<PriorAuthView />); fireEvent.click(screen.getByRole('button', { name: 'New Prior Auth' }));
  await screen.findByRole('option', { name: 'Alpha, Fictional' });
  const generate = screen.getByRole('button', { name: 'Generate with AI' }) as HTMLButtonElement;
  expect(generate.disabled).toBe(true);
  fireEvent.change(screen.getByLabelText('Patient *'), { target: { value: 'a' } });
  fireEvent.change(screen.getByPlaceholderText('Medication name'), { target: { value: 'Documented drug' } });
  expect(generate.disabled).toBe(true); expect(mocks.invoke).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Grant test consent' }));
  fireEvent.click(generate);
  await waitFor(() => expect(mocks.invoke).toHaveBeenCalledWith('prior-auth-letter', { body: expect.objectContaining({ patientId: 'a', aiConsent: true, medicationName: 'Documented drug' }) }));
  await waitFor(() => expect((screen.getByLabelText('Patient *') as HTMLSelectElement).disabled).toBe(false));
  fireEvent.change(screen.getByLabelText('Patient *'), { target: { value: 'b' } });
  expect((screen.getByPlaceholderText('Medication name') as HTMLInputElement).value).toBe('');
  expect((screen.getByPlaceholderText('Enter medical necessity justification or use AI to generate...') as HTMLTextAreaElement).value).toBe('');
  fireEvent.change(screen.getByPlaceholderText('Medication name'), { target: { value: 'Different documented drug' } });
  expect(generate.disabled).toBe(true);
});

it('locks the source fields and creation while a letter is being generated', async () => {
  let complete!: (value: unknown) => void;
  mocks.invoke.mockImplementation(() => new Promise(resolve => { complete = resolve; }));
  render(<PriorAuthView />); fireEvent.click(screen.getByRole('button', { name: 'New Prior Auth' }));
  await screen.findByRole('option', { name: 'Alpha, Fictional' });
  fireEvent.change(screen.getByLabelText('Patient *'), { target: { value: 'a' } });
  fireEvent.change(screen.getByPlaceholderText('Medication name'), { target: { value: 'Documented drug' } });
  fireEvent.click(screen.getByRole('button', { name: 'Grant test consent' }));
  fireEvent.click(screen.getByRole('button', { name: 'Generate with AI' }));
  for (const placeholder of ['Medication name', 'E11.9', 'Type 2 Diabetes Mellitus', 'Blue Cross Blue Shield', 'ABC123456', 'Enter medical necessity justification or use AI to generate...']) {
    expect((screen.getByPlaceholderText(placeholder) as HTMLInputElement).disabled).toBe(true);
  }
  expect((screen.getByRole('button', { name: 'Create Request' }) as HTMLButtonElement).disabled).toBe(true);
  await act(async () => complete({ data: { content: 'Fictional letter' }, error: null }));
  expect((screen.getByPlaceholderText('Medication name') as HTMLInputElement).disabled).toBe(false);
  expect((screen.getByPlaceholderText('Enter medical necessity justification or use AI to generate...') as HTMLTextAreaElement).value).toBe('Fictional letter');
});
