// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

const mocks = vi.hoisted(() => ({
  user: { id: 'doctor' },
  inserted: [] as Array<Record<string, unknown>>,
  refuse: (_row: Record<string, unknown>) => null as string | null,
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}));

vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: mocks.user }) }));
vi.mock('sonner', () => ({ toast: mocks.toast }));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    from: () => ({
      insert: async (row: Record<string, unknown>) => {
        const reason = mocks.refuse(row);
        if (reason) return { error: { message: reason } };
        mocks.inserted.push(row);
        return { error: null };
      },
    }),
  },
}));

import { PatientImportDialog } from './PatientImportDialog';

const csv = (text: string) => new File([text], 'patients.csv', { type: 'text/csv' });

async function upload(text: string, onComplete = vi.fn(), onOpenChange = vi.fn()) {
  render(<PatientImportDialog open onOpenChange={onOpenChange} onImportComplete={onComplete} />);
  const input = document.querySelector('input[type="file"]') as HTMLInputElement;
  fireEvent.change(input, { target: { files: [csv(text)] } });
  await screen.findByText('Preview Import');
  return { onComplete, onOpenChange };
}

beforeEach(() => {
  mocks.inserted.length = 0;
  mocks.refuse = () => null;
  for (const fn of Object.values(mocks.toast)) fn.mockReset();
});
afterEach(cleanup);

describe('importing patients from a CSV', () => {
  it('reads quoted fields, so a comma in a name or address does not shift the columns', async () => {
    await upload('First Name,Last Name,Address,Phone\r\nAda,"Okoye, Jr.","12 Main St, Unit 4",416-555-0100\r\n');
    fireEvent.click(screen.getByRole('button', { name: 'Preview Import' }));
    const cells = await screen.findAllByRole('cell');
    expect(cells.map((c) => c.textContent)).toEqual(['Ada', 'Okoye, Jr.', '416-555-0100', '12 Main St, Unit 4']);
  });

  it('shows every mapped field in the preview', async () => {
    await upload('First Name,Last Name,DOB,Sex,Phone,Email,Address\nAda,Okoye,1962-04-11,F,416-555-0100,a@example.com,1 Main St\n');
    fireEvent.click(screen.getByRole('button', { name: 'Preview Import' }));
    const headerRow = (await screen.findAllByRole('columnheader')).map((h) => h.textContent);
    expect(headerRow).toEqual(['First Name', 'Last Name', 'Date of Birth', 'Gender', 'Phone', 'Email', 'Address']);
    const cells = screen.getAllByRole('cell').map((c) => c.textContent);
    expect(cells).toEqual(['Ada', 'Okoye', '1962-04-11', 'F', '416-555-0100', 'a@example.com', '1 Main St']);
  });

  it('rejects a date of birth that is not YYYY-MM-DD, or is not real, or is in the future — and says which line', async () => {
    await upload(
      'First Name,Last Name,DOB\nAda,Okoye,04/11/1962\nBen,Larsson,2999-01-01\nCara,Diaz,2026-02-30\nDan,Wu,1980-01-02\n',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Preview Import' }));
    await screen.findByText('1 valid');
    expect(screen.getByText('3 invalid')).toBeTruthy();
    expect(screen.getByText('Line 2: Ada Okoye')).toBeTruthy();
    expect(screen.getByText('Line 3: Ben Larsson')).toBeTruthy();
    expect(screen.getByText('Line 4: Cara Diaz')).toBeTruthy();
    expect(screen.getAllByText('Date of birth must be written YYYY-MM-DD, and be a real date')).toHaveLength(2);
    expect(screen.getByText('Date of birth cannot be in the future')).toBeTruthy();
  });

  it('sends the date of birth exactly as validated', async () => {
    await upload('First Name,Last Name,DOB\nAda,Okoye,1962-04-11\n');
    fireEvent.click(screen.getByRole('button', { name: 'Preview Import' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Import 1 Patients' }));
    await waitFor(() => expect(mocks.inserted).toHaveLength(1));
    expect(mocks.inserted[0]).toMatchObject({ physician_id: 'doctor', first_name: 'Ada', last_name: 'Okoye', date_of_birth: '1962-04-11' });
  });

  it('reports success only when every row went in', async () => {
    const { onComplete, onOpenChange } = await upload('First Name,Last Name\nAda,Okoye\nBen,Larsson\n');
    fireEvent.click(screen.getByRole('button', { name: 'Preview Import' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Import 2 Patients' }));
    await waitFor(() => expect(mocks.toast.success).toHaveBeenCalledWith('Imported 2 of 2 patients'));
    expect(mocks.toast.warning).not.toHaveBeenCalled();
    expect(mocks.toast.error).not.toHaveBeenCalled();
    expect(onComplete).toHaveBeenCalled();
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('warns, and lists the rows the server refused with the reason, when only some went in', async () => {
    mocks.refuse = (row) => (row.first_name === 'Ben' ? 'That record already exists' : null);
    const { onComplete } = await upload('First Name,Last Name\nAda,Okoye\nBen,Larsson\n');
    fireEvent.click(screen.getByRole('button', { name: 'Preview Import' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Import 2 Patients' }));

    const result = await screen.findByTestId('import-result');
    expect(mocks.toast.warning).toHaveBeenCalledWith('Imported 1 of 2 patients', expect.anything());
    expect(mocks.toast.success).not.toHaveBeenCalled();
    expect(within(result).getByText('Line 3: Ben Larsson')).toBeTruthy();
    expect(within(result).getByText('That record already exists')).toBeTruthy();
    expect(onComplete).toHaveBeenCalled();
  });

  it('is an error, not a green toast, when nothing went in', async () => {
    mocks.refuse = () => 'You are not permitted to perform this action';
    const { onComplete } = await upload('First Name,Last Name\nAda,Okoye\n');
    fireEvent.click(screen.getByRole('button', { name: 'Preview Import' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Import 1 Patients' }));
    await screen.findByTestId('import-result');
    expect(mocks.toast.error).toHaveBeenCalledWith('No patients were imported', expect.anything());
    expect(mocks.toast.success).not.toHaveBeenCalled();
    expect(onComplete).not.toHaveBeenCalled();
    expect(screen.getByText('You are not permitted to perform this action')).toBeTruthy();
  });

  it('also lists the rows it skipped for a bad date when it reports the result', async () => {
    const { onComplete } = await upload('First Name,Last Name,DOB\nAda,Okoye,04/11/1962\nBen,Larsson,1980-01-02\n');
    fireEvent.click(screen.getByRole('button', { name: 'Preview Import' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Import 1 Patients' }));
    const result = await screen.findByTestId('import-result');
    expect(within(result).getByText('Imported 1 of 2 patients')).toBeTruthy();
    expect(within(result).getByText('Line 2: Ada Okoye')).toBeTruthy();
    expect(mocks.toast.warning).toHaveBeenCalled();
    expect(onComplete).toHaveBeenCalled();
  });
});
