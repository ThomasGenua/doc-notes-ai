// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { instructionVersion, type InstructionRow } from '@/lib/bilingualInstructions';

const mocks = vi.hoisted(() => ({ user: { id: 'doctor' }, from: vi.fn(), invoke: vi.fn(), toast: vi.fn(), updates: [] as Array<Record<string, unknown>>, filters: [] as Array<[string, unknown]>, result: { data: { id: 'row-1' } as unknown, error: null as unknown } }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: mocks.user }) }));
vi.mock('@/hooks/useDemoMode', () => ({ useDemoMode: () => ({ isDemoMode: false }), DEMO_USER: null }));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: mocks.toast }) }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { from: mocks.from, functions: { invoke: mocks.invoke } } }));
vi.mock('./ScribeConsent', () => ({ ScribeConsent: ({ onConsented }: { onConsented: (value: boolean) => void }) => <button onClick={() => onConsented(true)}>Grant test consent</button> }));
import { TranslatedInstructionsButton } from './TranslatedInstructionsButton';

const fixture: InstructionRow = { id: 'row-1', title: 'Test', source_text: 'Use 5 mg.', translated_text: 'Use 5 mg.', language: 'es', status: 'translated', error: null, released_to_patient: false, updated_at: 'version-1' };
let rows: InstructionRow[];
beforeEach(() => {
  rows = [{ ...fixture }]; mocks.updates.length = 0; mocks.filters.length = 0;
  mocks.result = { data: { id: 'row-1' }, error: null }; mocks.toast.mockClear(); mocks.invoke.mockReset();
  mocks.from.mockImplementation(() => {
    let writing = false;
    const query = {
      select: () => query, eq: (key: string, value: unknown) => { if (writing) mocks.filters.push([key, value]); return query; },
      order: () => Promise.resolve({ data: rows, error: null }),
      update: (values: Record<string, unknown>) => { writing = true; mocks.updates.push(values); return query; },
      insert: () => query, single: () => Promise.resolve({ data: fixture, error: null }),
      maybeSingle: () => Promise.resolve(mocks.result),
    }; return query;
  });
});
afterEach(cleanup);
const open = async () => { fireEvent.click(screen.getByRole('button', { name: 'Bilingual instructions' })); await screen.findByText('Draft translation', { exact: false }); };

it('gates printing/release on exact-version review and uses an optimistic concurrency filter', async () => {
  render(<TranslatedInstructionsButton patientId="patient-a" patientName="Fictional A" />);
  await open();
  expect((screen.getByRole('button', { name: 'Release to patient portal' }) as HTMLButtonElement).disabled).toBe(true);
  expect((screen.getByRole('button', { name: 'Print bilingual handout' }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(screen.getByRole('button', { name: 'Release to patient portal' }));
  await waitFor(() => expect(mocks.updates).toHaveLength(1));
  expect(mocks.updates[0].released_to_patient).toBe(true);
  expect(mocks.filters).toContainEqual(['updated_at', fixture.updated_at]);
  expect(mocks.filters).toContainEqual(['patient_id', 'patient-a']);
});

it('does not report a stale update as successful and requires review again', async () => {
  mocks.result.data = null;
  render(<TranslatedInstructionsButton patientId="patient-a" patientName="Fictional A" />); await open();
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(screen.getByRole('button', { name: 'Release to patient portal' }));
  await waitFor(() => expect(mocks.toast).toHaveBeenCalledWith(expect.objectContaining({ title: 'Action not confirmed' })));
  await waitFor(() => expect((screen.getByRole('checkbox') as HTMLInputElement).checked).toBe(false));
});

it('uses the consent-gated translation endpoint and saves its result only against the original row version', async () => {
  rows = [{ ...fixture, translated_text: null, status: 'translation_failed' }];
  mocks.invoke.mockResolvedValue({ data: { content: 'Traducción de prueba.' }, error: null });
  render(<TranslatedInstructionsButton patientId="patient-a" patientName="Fictional A" />); await open();
  expect((screen.getByRole('button', { name: 'Retry translation' }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Grant test consent' }));
  fireEvent.click(screen.getByRole('button', { name: 'Retry translation' }));
  await waitFor(() => expect(mocks.invoke).toHaveBeenCalledWith('translate-patient-instructions', { body: { patientId: 'patient-a', sourceText: fixture.source_text, targetLanguage: 'es', aiConsent: true } }));
  await waitFor(() => expect(mocks.updates).toContainEqual(expect.objectContaining({ translated_text: 'Traducción de prueba.', released_to_patient: false })));
});

it('resets chart-local review/consent state when the patient changes', async () => {
  const { rerender } = render(<TranslatedInstructionsButton patientId="patient-a" patientName="Fictional A" />); await open();
  fireEvent.click(screen.getByRole('checkbox'));
  rerender(<TranslatedInstructionsButton patientId="patient-b" patientName="Fictional B" />);
  expect(screen.queryByRole('checkbox')).toBeNull();
  expect(instructionVersion(fixture)).toContain('version-1');
});
