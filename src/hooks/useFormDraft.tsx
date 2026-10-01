import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from './useAuth';
import { parseTemplateFields, type FormTemplate } from '@/lib/formTemplate';
import { emptyAnswer, type FieldAnswer } from '@/lib/formAnswer';

/**
 * Loading, saving and reopening one form draft.
 *
 * The draft row is the only durable copy. Nothing about a form in progress goes
 * to localStorage: it holds a patient's diagnosis, their medication and their
 * own words about how they are affected, and browser storage survives sign-out,
 * is readable from the console, and is not covered by any retention rule this
 * product has.
 *
 * CONCURRENCY IS TWO LAYERS AND BOTH ARE NEEDED
 *
 * The database refuses a write carrying a stale version — that is the
 * guarantee, and it holds against a second tab, a second device, and a request
 * that arrives out of order. But a refusal at save time means the clinician has
 * already done the work, so this hook also tracks the version it loaded and
 * reports a conflict as soon as one is detected, while their edits are still
 * on screen and recoverable.
 *
 * A failed save leaves `pendingSave` true and the answers untouched in state.
 * The one thing that must never happen is a save that fails silently and lets
 * the clinician close the tab believing their review was kept.
 */

export interface SelectedSource {
  id: string;
  kind: 'note' | 'chart' | 'document';
  /** The version the source was at when it was chosen, where it has one. */
  version: number | null;
}

export interface FormDraft {
  id: string;
  patientId: string;
  templateName: string;
  templateVersion: number;
  formId: string | null;
  template: FormTemplate;
  selectedSources: SelectedSource[];
  answers: Record<string, FieldAnswer>;
  status: 'draft' | 'approved';
  approvedAt: string | null;
  /** The row version this copy was loaded at. Sent back on every write. */
  version: number;
}

type SaveState = 'idle' | 'saving' | 'saved' | 'failed' | 'conflict';

interface DraftRow {
  id: string;
  patient_id: string;
  template_name: string;
  template_version: number;
  form_id: string | null;
  template_snapshot: unknown;
  selected_sources: unknown;
  answers: unknown;
  status: string;
  approved_at: string | null;
  version: number;
}

function toDraft(row: DraftRow): FormDraft {
  const fields = parseTemplateFields(row.template_snapshot);
  const template: FormTemplate = {
    id: row.id,
    name: row.template_name,
    description: '',
    version: row.template_version,
    fields,
  };

  // Every field the snapshot declares gets an answer, even one the stored map
  // has never seen. A field that silently vanished from the review screen is a
  // question the clinician never got asked.
  const stored = (row.answers ?? {}) as Record<string, FieldAnswer>;
  const answers: Record<string, FieldAnswer> = {};
  for (const field of fields) {
    answers[field.id] = stored[field.id] ?? emptyAnswer(field);
  }

  return {
    id: row.id,
    patientId: row.patient_id,
    templateName: row.template_name,
    templateVersion: row.template_version,
    formId: row.form_id,
    template,
    selectedSources: Array.isArray(row.selected_sources)
      ? (row.selected_sources as SelectedSource[])
      : [],
    answers,
    status: row.status === 'approved' ? 'approved' : 'draft',
    approvedAt: row.approved_at,
    version: row.version,
  };
}

export function useFormDraft(draftId: string | null) {
  const { user } = useAuth();
  const [draft, setDraft] = useState<FormDraft | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saveState, setSaveState] = useState<SaveState>('idle');
  /** True while there is work in state that is not in the row. */
  const [unsaved, setUnsaved] = useState(false);

  // Held in a ref as well as state so a save started from a callback always
  // sends the version it actually loaded, not one captured on an earlier render.
  const versionRef = useRef<number | null>(null);

  const load = useCallback(async () => {
    if (!draftId) {
      setDraft(null);
      return;
    }
    setLoading(true);
    setError(null);
    const { data, error: readError } = await supabase
      .from('form_drafts')
      .select(
        'id, patient_id, form_id, template_name, template_version, template_snapshot, selected_sources, answers, status, approved_at, version',
      )
      .eq('id', draftId)
      .maybeSingle();
    setLoading(false);

    if (readError) {
      setError(readError.message || 'This form could not be opened.');
      return;
    }
    if (!data) {
      // Not found and not permitted look the same from here, and should.
      setError('This form could not be opened.');
      return;
    }
    const loaded = toDraft(data as DraftRow);
    versionRef.current = loaded.version;
    setDraft(loaded);
    setUnsaved(false);
    setSaveState('idle');
  }, [draftId]);

  useEffect(() => {
    void load();
  }, [load]);

  /** Applies a change in memory. Nothing is written until save() is called. */
  const update = useCallback((patch: Partial<Omit<FormDraft, 'id' | 'version'>>) => {
    setDraft((prev) => (prev ? { ...prev, ...patch } : prev));
    setUnsaved(true);
    setSaveState('idle');
  }, []);

  const setAnswer = useCallback((fieldId: string, answer: FieldAnswer) => {
    setDraft((prev) =>
      prev ? { ...prev, answers: { ...prev.answers, [fieldId]: answer } } : prev,
    );
    setUnsaved(true);
    setSaveState('idle');
  }, []);

  /**
   * Writes the current state, carrying the version this copy was loaded at.
   *
   * A version conflict is reported rather than retried. Retrying would resend
   * this tab's answers over whatever the other one wrote, which is the exact
   * silent overwrite the version exists to prevent.
   */
  const save = useCallback(async (
    // Applied on top of the current draft for this write, and kept in state if
    // the write succeeds. An approval uses this so the stamp and the row are
    // written in one step, rather than stamped in memory and saved later — or
    // never, if the tab is closed first.
    override?: Partial<Pick<FormDraft, 'answers' | 'status' | 'approvedAt' | 'selectedSources'>>,
  ): Promise<{ ok: boolean; conflict: boolean }> => {
    if (!draft || !user) return { ok: false, conflict: false };
    const next = { ...draft, ...override };
    setSaveState('saving');

    const { data, error: writeError } = await supabase
      .from('form_drafts')
      .update({
        selected_sources: next.selectedSources,
        answers: next.answers,
        status: next.status,
        approved_at: next.approvedAt,
        approved_by: next.status === 'approved' ? user.id : null,
        version: versionRef.current,
      })
      .eq('id', draft.id)
      .select('version')
      .maybeSingle();

    if (writeError) {
      const conflict = /version conflict/i.test(writeError.message ?? '');
      setSaveState(conflict ? 'conflict' : 'failed');
      // Deliberately not clearing `unsaved`: the work is still only in memory.
      return { ok: false, conflict };
    }

    const written = (data as { version?: number } | null)?.version;
    if (typeof written === 'number') versionRef.current = written;
    setDraft((prev) =>
      prev ? { ...prev, ...override, version: typeof written === 'number' ? written : prev.version } : prev,
    );
    setUnsaved(false);
    setSaveState('saved');
    return { ok: true, conflict: false };
  }, [draft, user]);

  return { draft, loading, error, saveState, unsaved, load, update, setAnswer, save };
}
