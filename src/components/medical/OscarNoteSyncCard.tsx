import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Loader2, RefreshCw, Send } from 'lucide-react';
import { api, type OscarNoteSyncSummary } from '@/lib/api/client';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useToast } from '@/hooks/use-toast';

export function OscarNoteSyncCard({ noteId }: { noteId: string }) {
  const { toast } = useToast();
  const oscarClient = (api as { oscar?: typeof api.oscar }).oscar;
  const [state, setState] = useState<OscarNoteSyncSummary | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    if (!oscarClient) return;
    const { data } = await oscarClient.noteSync(noteId);
    if (data) setState(data);
  }, [noteId, oscarClient]);

  useEffect(() => { void load(); }, [load]);
  if (!oscarClient || !state?.linked) return null;

  const status = state.sync?.status ?? 'NOT_SENT';
  const send = async () => {
    setBusy(true);
    const { error } = await oscarClient.sendNote(noteId, state.consultationId);
    setBusy(false);
    if (error) {
      toast({ title: 'OSCAR note was not sent', description: error.message, variant: 'destructive' });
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

      {state.sync?.last_attempt_at && (
        <p className="text-xs text-muted-foreground">
          Last attempt {new Date(state.sync.last_attempt_at).toLocaleString()} · {state.sync.attempt_count} attempt{state.sync.attempt_count === 1 ? '' : 's'}{state.sync.error_category ? ` · ${state.sync.error_category}` : ''}
        </p>
      )}
    </div>
  );
}
