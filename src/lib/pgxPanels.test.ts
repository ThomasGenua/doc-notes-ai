// @vitest-environment jsdom
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { PGX_STORAGE_KEY } from '@/utils/pgxRules';

/**
 * The import is the only step in this migration that can lose a record.
 *
 * Panels lived in one browser and nowhere else, so `importLegacyPgxPanels`
 * reads them, writes them to Postgres and then deletes the local copy. Every
 * failure mode of that sequence ends with genetic results that no longer
 * exist, which is why it is pinned down here rather than left to the happy
 * path working in a manual test.
 */

const insert = vi.fn();
const select = vi.fn();

vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    from: () => ({
      insert: (rows: unknown) => insert(rows),
      select: (cols: string) => select(cols),
      delete: () => ({ eq: () => Promise.resolve({ error: null }) }),
    }),
  },
}));

const { fetchPgxPanels, importLegacyPgxPanels } = await import('./pgxPanels');

const LEGACY = [
  {
    id: 'local-1',
    patientName: 'A Patient',
    lab: 'Lab Genomics',
    reportedAt: '2026-01-02T00:00:00.000Z',
    results: [{ gene: 'HLA-B*5701', diplotype: '*57:01', phenotype: 'Positive' }],
    notes: 'abacavir contraindicated',
  },
];

beforeEach(() => {
  localStorage.clear();
  insert.mockReset();
  select.mockReset();
});

describe('importLegacyPgxPanels', () => {
  it('writes the browser copy to the table and then removes it', async () => {
    localStorage.setItem(PGX_STORAGE_KEY, JSON.stringify(LEGACY));
    insert.mockResolvedValue({ error: null });

    const moved = await importLegacyPgxPanels('phys-1');

    expect(moved).toBe(1);
    expect(localStorage.getItem(PGX_STORAGE_KEY)).toBeNull();

    const [rows] = insert.mock.calls[0] as [Array<Record<string, unknown>>];
    expect(rows[0]).toMatchObject({
      physician_id: 'phys-1',
      patient_name: 'A Patient',
      lab: 'Lab Genomics',
      notes: 'abacavir contraindicated',
    });
    // The browser matched panels to patients by name alone, so there is no id
    // to carry across and inventing one would attach results to a patient the
    // clinician never chose.
    expect(rows[0].patient_id).toBeNull();
    expect(rows[0].results).toEqual(LEGACY[0].results);
  });

  it('leaves the browser copy in place when the insert fails', async () => {
    // The whole point of the ordering. If the delete ran regardless, a
    // transient network failure during the first load after deploy would
    // destroy the panels instead of retrying on the next one.
    localStorage.setItem(PGX_STORAGE_KEY, JSON.stringify(LEGACY));
    insert.mockResolvedValue({ error: { message: 'network' } });

    const moved = await importLegacyPgxPanels('phys-1');

    expect(moved).toBe(0);
    expect(localStorage.getItem(PGX_STORAGE_KEY)).toBe(JSON.stringify(LEGACY));
  });

  it('does not write anything when there is nothing to import', async () => {
    expect(await importLegacyPgxPanels('phys-1')).toBe(0);
    expect(insert).not.toHaveBeenCalled();
  });

  it('leaves unparseable content alone rather than discarding it', async () => {
    // Corrupt JSON is still the only copy of something. Deleting it because it
    // could not be read is the same loss by another route.
    localStorage.setItem(PGX_STORAGE_KEY, '{not json');

    expect(await importLegacyPgxPanels('phys-1')).toBe(0);
    expect(insert).not.toHaveBeenCalled();
    expect(localStorage.getItem(PGX_STORAGE_KEY)).toBe('{not json');
  });

  it('clears an empty store without a round trip', async () => {
    localStorage.setItem(PGX_STORAGE_KEY, '[]');

    expect(await importLegacyPgxPanels('phys-1')).toBe(0);
    expect(insert).not.toHaveBeenCalled();
    expect(localStorage.getItem(PGX_STORAGE_KEY)).toBeNull();
  });
});

describe('fetchPgxPanels', () => {
  it('reports a failed read rather than returning an empty list', async () => {
    // "No panel on file" and "could not check" render as the same reassurance
    // to a prescriber and mean opposite things. Collapsing the error into []
    // is what makes the prescribing panel claim a patient was screened when
    // nothing was read.
    select.mockReturnValue({ order: () => Promise.resolve({ data: null, error: { message: 'down' } }) });

    const { panels, error } = await fetchPgxPanels();

    expect(panels).toEqual([]);
    expect(error).toBeInstanceOf(Error);
  });

  it('maps a row to the shape the CPIC rules match against', async () => {
    select.mockReturnValue({
      order: () =>
        Promise.resolve({
          data: [
            {
              id: 'row-1',
              patient_name: 'A Patient',
              lab: 'Lab Genomics',
              reported_at: '2026-01-02T00:00:00.000Z',
              results: [{ gene: 'CYP2C19', diplotype: '*2/*2', phenotype: 'Poor Metabolizer' }],
              notes: null,
            },
          ],
          error: null,
        }),
    });

    const { panels, error } = await fetchPgxPanels();

    expect(error).toBeNull();
    expect(panels).toEqual([
      {
        id: 'row-1',
        patientName: 'A Patient',
        lab: 'Lab Genomics',
        reportedAt: '2026-01-02T00:00:00.000Z',
        results: [{ gene: 'CYP2C19', diplotype: '*2/*2', phenotype: 'Poor Metabolizer' }],
        notes: undefined,
      },
    ]);
  });

  it('survives a row whose results column is null', async () => {
    // jsonb has a default, but a row written by anything other than this
    // module could still arrive without it, and a crash here takes out the
    // prescribing panel rather than one card.
    select.mockReturnValue({
      order: () =>
        Promise.resolve({
          data: [{ id: 'r', patient_name: 'P', lab: 'L', reported_at: 'now', results: null, notes: null }],
          error: null,
        }),
    });

    const { panels } = await fetchPgxPanels();
    expect(panels[0].results).toEqual([]);
  });
});
