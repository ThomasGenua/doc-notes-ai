import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { useAiClinicalFunctions } from '@/hooks/useAiClinicalFunctions';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { apiPost } from '@/lib/api/client';
import { useWorkflowClient } from '@/lib/connectedWorkflows';
import type { OntarioFeeMatch } from '@/lib/api/database.types';
import { formatCents } from '@/lib/ohip';

type Result = { matches: OntarioFeeMatch[]; fingerprint: string };

export function OhipFeeReview({
  noteId,
  stamp,
  selected,
  add,
}: {
  noteId: string;
  stamp: string | null;
  selected: string[];
  add: (code: string, unitCents: number | null) => void;
}) {
  const ui = useUiTranslation();
  const enabled = useAiClinicalFunctions();
  const client = useWorkflowClient(noteId);
  const [result, setResult] = useState<Result | null>(null);
  const [consent, confirm] = useState(false);
  const [filtered, setFiltered] = useState<OntarioFeeMatch[] | null>(null);
  const [busy, setBusy] = useState(false);
  const input = stamp === null ? { noteId, partner: true, selected } : { noteId, stamp, selected };

  async function review() {
    if (!enabled || !result || !consent) return;
    setBusy(true);
    client.setError('');
    try {
      const response = await apiPost<{ matches: OntarioFeeMatch[] }>('/ai/ohip-fee-review', {
        ...input,
        fingerprint: result.fingerprint,
        aiConsent: true,
      });
      if (response.data) setFiltered(response.data.matches);
      else client.setError(response.error?.message ?? ui('Unable to verify fee suggestions.'));
    } catch {
      client.setError(ui('Unable to verify fee suggestions.'));
    } finally {
      setBusy(false);
      confirm(false);
    }
  }

  const matches = filtered ?? result?.matches;
  return (
    <fieldset
      className="space-y-3 rounded-lg border border-primary/25 bg-primary/5 p-3 text-sm"
      disabled={busy || client.busy}
      aria-busy={busy || client.busy}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <strong>{ui('Fee review assistant')}</strong>
        <Button
          size="sm"
          variant="outline"
          onClick={async () => {
            setResult(null);
            confirm(false);
            setFiltered(null);
            setResult(await client.run<Result>('ohip/suggestions', input));
          }}
        >
          {ui('Find documented services')}
        </Button>
      </div>
      <p className="text-muted-foreground">
        {ui('Check each excerpt and the fee rules before adding a service. Suggestions may be incomplete.')}
      </p>
      {client.error && <p role="alert">{client.error}</p>}
      {filtered && (
        <p role="status" className="font-medium">
          {ui('Filtered by AI')}
        </p>
      )}
      {matches?.length === 0 && <p role="status">{ui('No matches')}</p>}
      {matches?.map((m) => (
        <div key={m.code} className="space-y-2 rounded-md border bg-background p-3">
          <p className="font-medium">
            {m.code} · {m.description} {m.unitCents != null && ' · ' + formatCents(m.unitCents)}
          </p>
          <blockquote className="break-words border-l-2 pl-3" translate="no">
            {m.quote}
          </blockquote>
          {m.requirements.map((text, index) => (
            <p key={index} className="text-muted-foreground">
              {text}
            </p>
          ))}
          <Button size="sm" variant="outline" onClick={() => add(m.code, m.unitCents)}>
            {ui('Add reviewed service')} · {m.code}
          </Button>
        </div>
      ))}
      {enabled && !!result?.matches.length && !filtered && (
        <div className="space-y-2">
          <label className="flex items-start gap-2">
            <input type="checkbox" checked={consent} onChange={(e) => confirm(e.target.checked)} />
            {ui('I confirmed patient consent to send these excerpts and fee rules for AI review.')}
          </label>
          <Button size="sm" disabled={!consent} onClick={review}>
            {ui('Check matches with AI')}
          </Button>
        </div>
      )}
    </fieldset>
  );
}
