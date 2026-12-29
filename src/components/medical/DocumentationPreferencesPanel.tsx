import {proposedWording} from '@/lib/wordingPreferences';
import {apiPost} from '@/lib/api/client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import {
  applyApprovedLayout, DOCUMENTATION_RULE_LABELS, layoutExamples, detectDocumentationEdits, documentationPreferenceAction,
  type DocumentationPreference, type DocumentationRule, type DocumentationState,
} from '@/lib/documentationPreferences';

/** Optional, explicit review. Existing spelling preferences and phrases stay in Settings. */

// Set inside the loading effect, translated where it is shown: the effect does not
// depend on the translator, so it must not call it.
const LOAD_FAILED = '\u0000load-failed';
export function DocumentationPreferencesPanel({ noteId, original, edited, language, locked, onApply }: {
  onApply?: (next:string) => void;
  noteId: string; original: string; edited: string; language?: string; locked: boolean;
}) {
  const ui = useUiTranslation();
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<DocumentationState | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const epoch = useRef(0);
  const operation = useRef(false);
  // An ambiguous retry uses the same request ID and version, even after reload
  // returns the updated row. Changing the intended action creates a new ID.
  const retry = useRef<{ key: string; mutationId: string; version: number; preferenceId?: string } | null>(null);
  const candidates = useMemo(() => detectDocumentationEdits(original, edited, language), [original, edited, language]);

  useEffect(() => {
    // Keep the lifetime counter object bound to this effect's cleanup.
    const requestEpoch = epoch;
    const generation = ++requestEpoch.current;
    setState(null); setMessage(null); setError(null); retry.current = null;
    if (!open) return;
    setBusy(true);
    void documentationPreferenceAction('list', { noteId }).then(result => {
      if (epoch.current === generation) setState(result);
    }).catch(() => {
      if (epoch.current === generation) setError(LOAD_FAILED);
    }).finally(() => { if (epoch.current === generation) setBusy(false); });
    return () => { requestEpoch.current++; };
  }, [noteId, language, open]);

  const run = async (action: 'learn' | 'observe' | 'save' | 'undo' | 'delete' | 'list', ruleId?: DocumentationRule, row?: DocumentationPreference, enabled?: boolean) => {
    if (operation.current || busy) return;
    operation.current = true;
    const generation = epoch.current;
    setBusy(true); setError(null); setMessage(null);
    const key = noteId + ':' + action + ':' + (ruleId ?? '') + ':' + String(enabled);
    if (!retry.current || retry.current.key !== key) retry.current = { key, mutationId: crypto.randomUUID(), version: row?.version ?? 0, preferenceId: row?.id };
    try {
      const result = await documentationPreferenceAction(action, {
        noteId,
        ...(action === 'observe' ? { ruleIds: candidates } : {}),
        ...(ruleId ? { ruleId, enabled, expectedVersion: retry.current.version, preferenceId: retry.current.preferenceId, mutationId: retry.current.mutationId } : {}),
      });
      if (epoch.current !== generation) return;
      setState(result); retry.current = null;
      setMessage(action==='learn'?ui('Matching signed notes reviewed: {count}',{count:result.reviewed??0}):action === 'observe' ? ui('Presentation edits checked.') : action === 'list' ? null : action === 'delete' ? ui('Preference removed.') : ui('Preference saved for future drafts.'));
    } catch (problem) {
      // The service's own message is shown as it came; only this screen's wording is translated.
      if (epoch.current === generation) setError(problem instanceof Error ? problem.message : ui('Could not confirm documentation preferences'));
    } finally {
      operation.current = false;
      if (epoch.current === generation) setBusy(false);
    }
  };

  const activeRules = state?.preferences.filter(p => p.enabled).map(p => p.rule_id) ?? [];
  const proposal = open && !locked && onApply ? applyApprovedLayout(edited, activeRules) : edited;
  const knownRules = [...new Set([...candidates, ...(state?.observations.map(row => row.rule_id) ?? []), ...(state?.preferences.map(row => row.rule_id) ?? [])])];
  return <div className="rounded-lg border border-border p-3 space-y-3">
    <Button type="button" variant="ghost" size="sm" aria-expanded={open} onClick={() => setOpen(value => !value)}>{ui('Documentation preferences')}</Button>
    {open && <>
      <Wording key={noteId+language} original={original} edited={edited} language={language}/>
      <p className="text-sm text-muted-foreground">{ui('Check repeated presentation edits, then approve a preference for future drafts with this section structure and language. Existing notes stay as written.')}</p>
      <p className="text-xs text-muted-foreground">{ui('Layout and vital-sign formatting are checked. Preferences store only a rule name. Examples use placeholders.')}</p>
      <p className="text-xs text-muted-foreground">{ui('Compare my last 40 edited and signed notes. Only exact layout changes with matching headings and language count. Approve each preference separately.')}</p>
      <Button type="button" variant="outline" size="sm" disabled={busy} onClick={()=>void run('learn')}>{ui('Learn layout from signed notes')}</Button>
      {busy && <p role="status">{ui('Loading…')}</p>}
      {/* Translated where they are set, so the catalog check can see each one. */}
      {error && <p role="alert" className="text-sm text-destructive">{error === LOAD_FAILED ? ui('Could not load documentation preferences.') : error}</p>}
      {message && <p role="status" className="text-sm">{message}</p>}
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" variant="outline" disabled={busy || locked || !candidates.length} onClick={() => void run('observe')}>{ui('Check presentation edits')}</Button>
        <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => void run('list')}>{ui('Reload')}</Button>
      </div>
      {!locked && !candidates.length && <p className="text-xs text-muted-foreground">{ui('No supported presentation-only edit found. Clinical wording changes are not learned.')}</p>}
      {onApply && proposal !== edited && <details className="rounded border p-3 space-y-2">
        <summary className="cursor-pointer font-medium">{ui('Preview approved layout on this draft')}</summary>
        <pre translate="no" className="max-h-60 whitespace-pre-wrap break-words overflow-auto text-sm">{proposal}</pre>
        <Button type="button" size="sm" disabled={busy || locked || !!error} onClick={()=>onApply(proposal)}>{ui('Apply layout to draft')}</Button>
      </details>}
      {knownRules.map(id => {
        const row = state?.preferences.find(item => item.rule_id === id);
        const count = state?.observations.find(item => item.rule_id === id)?.count ?? 0;
        return <div key={id} className="rounded border border-border p-3 space-y-2">
          <p className="text-sm font-medium">{ui(DOCUMENTATION_RULE_LABELS[id])}</p>
          <div className="grid grid-cols-2 gap-2 text-xs">{layoutExamples[id].map((example,i)=><div className="rounded bg-muted p-2" key={i}><strong>{i?ui('Preview'):ui('Before')}</strong><pre className="mt-1 whitespace-pre-wrap break-words">{example}</pre></div>)}</div>
          <p className="text-xs text-muted-foreground">{ui('Observed in {count} different notes', { count })} · {ui(row?.enabled ? 'Enabled' : row ? 'Disabled' : 'Awaiting approval')}</p>
          <div className="flex flex-wrap gap-2">
            {!row && count >= 2 && <Button type="button" size="sm" disabled={busy} onClick={() => void run('save', id, undefined, true)}>{ui('Approve for this structure')}</Button>}
            {!row && count < 2 && <p className="text-xs text-muted-foreground">{ui('Check the same edit in two different notes before approval.')}</p>}
            {!row && count > 0 && <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => void run('delete', id)}>{ui('Dismiss suggestion')}</Button>}
            {row && <>
              <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void run('save', id, row, !row.enabled)}>{ui(row.enabled ? 'Disable' : 'Enable')}</Button>
              <Button type="button" size="sm" variant="ghost" disabled={busy || row.previous_enabled === null} onClick={() => void run('undo', id, row)}>{ui('Undo preference change')}</Button>
              <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => void run('delete', id, row)}>{ui('Delete preference')}</Button>
            </>}
          </div>
        </div>;
      })}
    </>}
  </div>;
}

function Wording({ original, edited, language }: { original: string; edited: string; language?: string }) {
  const ui = useUiTranslation(),
    [busy, setBusy] = useState(false),
    [saved, set] = useState<string[]>([]),
    [error, fail] = useState(false);
  const rows = useMemo(() => proposedWording(original, edited, language), [original, edited, language]);
  if (!rows.length) return null;
  return (
    <fieldset disabled={busy} className="rounded border p-3 text-sm">
      <legend>{ui('Wording preferences')}</legend>
      <p>{ui('Only approved wording becomes a dictionary hint for future drafts. Manage it in Settings.')}</p>
      {rows.map((row) => (
        <div key={row.term} className="flex flex-wrap items-center justify-between gap-2">
          <span translate="no">
            {row.term} → {row.preferred} · {row.language}
          </span>
          {saved.includes(row.term) ? (
            ui('Saved')
          ) : (
            <Button
              variant="outline"
              size="sm"
              type="button"
              onClick={async () => {
                setBusy(true);
                fail(false);
                try {
                  const response = await apiPost('/terminology/save', { ...row, enabled: true });
                  if (response.error) fail(true);
                  else set((v) => [...v, row.term]);
                } catch {
                  fail(true);
                } finally {
                  setBusy(false);
                }
              }}
            >
              {ui('Approve wording')}
            </Button>
          )}
        </div>
      ))}
      {error && <p role="alert">{ui('Dictionary change failed')}</p>}
    </fieldset>
  );
}
