import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Loader2, RefreshCw, Send } from 'lucide-react';
import { api, apiGet, apiPost, type OscarNoteSyncSummary } from '@/lib/api/client';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useToast } from '@/hooks/use-toast';

export function OscarNoteSyncCard({ noteId }: { noteId: string }) {
  const { toast } = useToast();
  const oscarClient = (api as { oscar?: typeof api.oscar }).oscar;
  const [state, setState] = useState<OscarNoteSyncSummary | null>(null);
  const [busy, setBusy] = useState(false);
  const [receipt, setReceipt] = useState('');
  const [resolution, setResolution] = useState('');
  const [reason, setReason] = useState('');
  const [errorMessage, setErrorMessage] = useState('');
  const load = useCallback(async () => {
    if (!oscarClient) return;
    const { data, error } = await oscarClient.noteSync(noteId);
    setErrorMessage(error?.message ?? '');
    setState(data ?? null);
  }, [noteId, oscarClient]);

  useEffect(() => { void load(); }, [load]);
  if (errorMessage && !state) return <p role="alert">{errorMessage}</p>;
  if (!oscarClient || !state?.linked) return null;
  const reconcile = async () => {
    if (!state.sync?.id || !reason.trim() || !resolution || busy) return;
    setBusy(true);
    try {
      const response = await apiPost('/oscar/syncs/' + encodeURIComponent(state.sync.id) + '/reconcile', {resolution,note:reason.trim()});
      if (response.error) { setErrorMessage(response.error.message); return; }
      setReason(''); setResolution(''); await load();
    } finally { setBusy(false); }
  };

  const status = state.sync?.status ?? 'NOT_SENT';
  const inspect = async () => {
    if (!state.sync?.id || busy) return;
    setBusy(true); setReceipt(''); setErrorMessage('');
    try {
      const r = await apiGet<{receipt:{reference:string;receivedAt:string}|null}>('/oscar/syncs/' + encodeURIComponent(state.sync.id) + '/mock-receipt');
      if (r.error || !r.data) { setErrorMessage(r.error?.message ?? 'Could not check the mock chart.'); return; }
      setReceipt(r.data.receipt ? 'Matching signed note in the mock chart · ' + r.data.receipt.reference
        : 'No matching receipt in the mock chart. Older test filings may predate receipt tracking.');
    } finally { setBusy(false); }
  };
  const send = async () => {
    setBusy(true);
    const { error } = await oscarClient.sendNote(noteId, state.consultationId);
    setBusy(false);
    if (error) {
      toast({ title: 'OSCAR filing could not be confirmed', description: error.message, variant: 'destructive' });
    } else {
      toast({ title: 'Sent to Mock/Test OSCAR', description: 'The test adapter confirmed the idempotent write-back.' });
    }
    await load();
  };

  return (
    <div className="mx-4 mt-4 space-y-3 rounded-lg border border-border bg-muted/30 p-4 md:mx-6">
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-sm font-semibold">OSCAR Pro write-back</h2>
            <Badge variant={state.mode === 'test' ? 'secondary' : 'outline'}>
              {state.mode === 'test' ? 'Mock/Test OSCAR' : 'Live OSCAR'}
            </Badge>
            <Badge variant={status === 'SENT' ? 'default' : 'outline'}>{status}</Badge>
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            {state.integrationName}. Only this finalized, signed note is eligible for write-back.
          </p>
        </div>
        {status === 'SENT' && <CheckCircle2 className="h-5 w-5 text-primary" />}
      </div>

      {state.mode === 'live' ? (
        <p className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900">
          Live write-back remains disabled until the request schema for this OSCAR installation's note endpoint has been verified. GPTDoc will not invent a clinical payload.
        </p>
      ) : status === 'UNKNOWN' ? (
        <p className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          OSCAR may already contain this note. Confirm the patient record in OSCAR before taking any further action; automatic retry is disabled to prevent a duplicate clinical note.
        </p>
      ) : status !== 'SENT' ? (
        <Button size="sm" disabled={busy || status === 'SENDING'} onClick={() => void send()}>
          {busy || status === 'SENDING' ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : status === 'FAILED' ? <RefreshCw className="mr-2 h-4 w-4" /> : <Send className="mr-2 h-4 w-4" />}
          {status === 'FAILED' ? 'Retry test write-back' : 'Send to Mock/Test OSCAR'}
        </Button>
      ) : null}

      {state.mode === 'test' && (status === 'SENT' || status === 'UNKNOWN') && <>
        <Button variant="outline" disabled={busy} onClick={()=>void inspect()}>Inspect mock destination chart</Button>
        {receipt && <p role="status">{receipt}</p>}
      </>}
      {(status === 'UNKNOWN' || status === 'SENT') && (state.sync?.reconciled_at ?
        <p role="status">Recorded chart check: {state.sync.resolution} · {new Date(state.sync.reconciled_at).toLocaleString()}</p> :
        <fieldset disabled={busy} className="space-y-2">
          <legend>Record the result of checking the destination chart</legend>
          <label>Outcome <select value={resolution} onChange={e=>setResolution(e.target.value)}>
            <option value="">Choose what you verified</option><option value="sent">Present exactly once</option>
            <option value="not_sent">Absent</option><option value="duplicate">Already filed by an earlier attempt</option>
            <option value="abandoned">Investigation abandoned</option></select></label>
          <label className="block">Verification details <textarea maxLength={500} value={reason} onChange={e=>setReason(e.target.value)}/></label>
          <Button disabled={!resolution || !reason.trim()} onClick={()=>void reconcile()}>Save chart check</Button>
        </fieldset>)}
      {errorMessage && <p role="alert">{errorMessage}</p>}
      {state.sync?.last_attempt_at && (
        <p className="text-xs text-muted-foreground">
          Last attempt {new Date(state.sync.last_attempt_at).toLocaleString()} · {state.sync.attempt_count} attempt{state.sync.attempt_count === 1 ? '' : 's'}{state.sync.error_category ? ` · ${state.sync.error_category}` : ''}
        </p>
      )}
    </div>
  );
}
