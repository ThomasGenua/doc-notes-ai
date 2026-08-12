// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, cleanup, fireEvent, act } from '@testing-library/react';

/**
 * The property under test is a refusal, not a feature: this screen must never
 * turn the stored patient name into a patient id on its own.
 *
 * Matching genetic results to a patient by name is the defect pgx_panels was
 * created to remove — two patients whose names normalise alike would share
 * genotype-driven prescribing alerts, so one patient's DPYD Poor Metabolizer
 * status could suppress a fluorouracil warning on another's prescription. A
 * convenience that pre-selected "the obvious match" would be used, and it would
 * be wrong on exactly the cases that matter.
 */

const inserted: unknown[] = [];
let insertError: { message: string } | null = null;

vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    from: (table: string) => {
      if (table === 'patients') {
        return {
          select: () => ({
            order: async () => ({
              data: [
                { id: 'pat-1', first_name: 'Margaret', last_name: 'Okonkwo', date_of_birth: '1974-03-11' },
                { id: 'pat-2', first_name: 'Margarete', last_name: 'Okonkwo', date_of_birth: '1981-07-02' },
              ],
              error: null,
            }),
          }),
        };
      }
      return {
        insert: async (row: unknown) => {
          if (!insertError) inserted.push(row);
          return { error: insertError };
        },
      };
    },
  },
}));

vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'phys-1' } }) }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const { LegacyPgxImportDialog } = await import('./LegacyPgxImportDialog');
const { LEGACY_PGX_KEY } = await import('@/lib/legacyPgxPanels');

const panel = {
  id: 'panel-1',
  patientName: 'Margaret Okonkwo',
  lab: 'Genome Labs',
  reportedAt: '2026-03-01',
  results: [{ gene: 'DPYD', diplotype: '*2A/*2A', phenotype: 'Poor Metabolizer' }],
};

beforeEach(() => {
  inserted.length = 0;
  insertError = null;
  localStorage.setItem(LEGACY_PGX_KEY, JSON.stringify([panel]));
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.clearAllMocks();
});

const open = () =>
  render(<LegacyPgxImportDialog open onOpenChange={() => {}} onImported={() => {}} />);

describe('LegacyPgxImportDialog', () => {
  it('shows the stored name as a label, not as a selection', async () => {
    open();
    await screen.findByText(/Margaret Okonkwo/);

    // The button still asks for a patient — nothing was chosen on our behalf,
    // even though a patient with exactly that name exists in the list.
    expect(screen.getByRole('button', { name: /choose patient/i })).toBeTruthy();
  });

  it('will not import until a patient has been chosen', async () => {
    open();
    await screen.findByText(/Margaret Okonkwo/);

    const importButton = screen.getByRole('button', { name: /import to chart/i }) as HTMLButtonElement;
    expect(importButton.disabled).toBe(true);

    await act(async () => { fireEvent.click(importButton); });
    expect(inserted).toHaveLength(0);
  });

  it('imports against the patient the clinician picked', async () => {
    open();
    await screen.findByText(/Margaret Okonkwo/);

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /choose patient/i })); });
    // Two near-identical names are offered; the clinician picks the second,
    // which no name match would have chosen.
    const option = await screen.findByText(/Margarete Okonkwo/);
    await act(async () => { fireEvent.click(option); });

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /import to chart/i }));
    });

    await waitFor(() => expect(inserted).toHaveLength(1));
    expect((inserted[0] as { patient_id: string }).patient_id).toBe('pat-2');
    expect((inserted[0] as { physician_id: string }).physician_id).toBe('phys-1');
  });

  it('clears the browser copy only after the row is written', async () => {
    open();
    await screen.findByText(/Margaret Okonkwo/);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /choose patient/i })); });
    await act(async () => { fireEvent.click(await screen.findByText(/Margarete Okonkwo/)); });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /import to chart/i }));
    });

    await waitFor(() => expect(localStorage.getItem(LEGACY_PGX_KEY)).toBeNull());
  });

  it('keeps the browser copy when the write fails', async () => {
    // Otherwise a failed import destroys the only copy of a genetic result.
    insertError = { message: 'network' };
    open();
    await screen.findByText(/Margaret Okonkwo/);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /choose patient/i })); });
    await act(async () => { fireEvent.click(await screen.findByText(/Margarete Okonkwo/)); });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /import to chart/i }));
    });

    await waitFor(() => expect(inserted).toHaveLength(0));
    expect(localStorage.getItem(LEGACY_PGX_KEY)).not.toBeNull();
    expect(screen.getByText(/Margaret Okonkwo/)).toBeTruthy();
  });

  it('warns that the stored name is not a match', async () => {
    open();
    expect(await screen.findByText(/stored name is not a match/i)).toBeTruthy();
  });
});
