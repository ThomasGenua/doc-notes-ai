import { supabase } from '@/integrations/supabase/client';
import type { Json } from '@/integrations/supabase/types';
import type { PGxPanel, PGxResult } from '@/utils/pgxRules';
import { PGX_STORAGE_KEY } from '@/utils/pgxRules';

/**
 * Pharmacogenomic panels, read from and written to `pgx_panels`.
 *
 * These used to live in localStorage, where a patient's genetic results
 * existed in one browser, produced no audit rows, sat outside RLS and were
 * lost when the cache cleared. This module is the replacement; `pgxRules.ts`
 * keeps the CPIC rules and the matching logic, which are pure and unchanged.
 */

interface PanelRow {
  id: string;
  patient_name: string;
  lab: string;
  reported_at: string;
  results: Json;
  notes: string | null;
}

function toPanel(row: PanelRow): PGxPanel {
  return {
    id: row.id,
    patientName: row.patient_name,
    lab: row.lab,
    reportedAt: row.reported_at,
    // jsonb comes back as unknown; the column is only ever written from
    // PGxResult[] by this module.
    results: (row.results as unknown as PGxResult[]) ?? [],
    notes: row.notes ?? undefined,
  };
}

/**
 * The error is returned rather than swallowed into an empty list.
 *
 * The prescribing workflow renders "no pharmacogenomic panel on file" when this
 * comes back empty, and a failed read is not the same clinical statement as an
 * absent panel: one means nothing is known, the other tells the prescriber the
 * patient was checked. The caller has to be able to tell them apart.
 */
export async function fetchPgxPanels(): Promise<{ panels: PGxPanel[]; error: Error | null }> {
  const { data, error } = await supabase
    .from('pgx_panels')
    .select('id, patient_name, lab, reported_at, results, notes')
    .order('reported_at', { ascending: false });

  if (error) {
    return { panels: [], error: new Error(error.message) };
  }
  return { panels: (data ?? []).map((row) => toPanel(row as PanelRow)), error: null };
}

export async function insertPgxPanel(
  panel: Omit<PGxPanel, 'id'>,
  physicianId: string,
  patientId?: string | null,
): Promise<{ error: Error | null }> {
  const { error } = await supabase.from('pgx_panels').insert({
    physician_id: physicianId,
    patient_id: patientId ?? null,
    patient_name: panel.patientName,
    lab: panel.lab,
    reported_at: panel.reportedAt,
    results: panel.results as unknown as Json,
    notes: panel.notes ?? null,
  });
  return { error: error ? new Error(error.message) : null };
}

export async function deletePgxPanel(id: string): Promise<{ error: Error | null }> {
  const { error } = await supabase.from('pgx_panels').delete().eq('id', id);
  return { error: error ? new Error(error.message) : null };
}

/**
 * Moves anything left in the old browser store into the table, once.
 *
 * Without this, migrating the feature would silently strand every panel a
 * clinician had already entered — the browser was the only copy. The local
 * store is removed only after the insert succeeds, so a failure leaves the
 * data where it is and the import is retried on the next load rather than
 * losing it in between.
 *
 * Returns how many were imported, so the UI can say what happened rather than
 * having records appear without explanation.
 */
export async function importLegacyPgxPanels(physicianId: string): Promise<number> {
  let legacy: PGxPanel[] = [];
  try {
    const raw = localStorage.getItem(PGX_STORAGE_KEY);
    if (!raw) return 0;
    legacy = JSON.parse(raw) as PGxPanel[];
  } catch {
    return 0;
  }
  if (!Array.isArray(legacy) || legacy.length === 0) {
    try { localStorage.removeItem(PGX_STORAGE_KEY); } catch { /* ignore */ }
    return 0;
  }

  const { error } = await supabase.from('pgx_panels').insert(
    legacy.map((panel) => ({
      physician_id: physicianId,
      // The browser version matched panels to patients by name alone, so
      // there is no id to carry across.
      patient_id: null,
      patient_name: panel.patientName,
      lab: panel.lab,
      reported_at: panel.reportedAt,
      results: (panel.results ?? []) as unknown as Json,
      notes: panel.notes ?? null,
    })),
  );

  if (error) {
    console.error('could not import legacy pgx panels; leaving them in place', error);
    return 0;
  }

  try { localStorage.removeItem(PGX_STORAGE_KEY); } catch { /* ignore */ }
  return legacy.length;
}
