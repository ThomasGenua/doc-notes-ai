import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, Upload } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  confirmEmrExport,
  DEFAULT_EMR_DESTINATION,
  fetchEmrHandoff,
  handoffLabel,
  recordEmrExportAttempt,
  type EmrExportMethod,
  type EmrHandoff,
} from '@/lib/emrHandoff';
import { useToast } from '@/hooks/use-toast';
import { ADDENDA_CARRYING_LABELS, filedCopyState, type NoteAddendum } from '@/lib/addenda';

/**
 * Approval completes the visit. It is not proof the note reached the clinic's
 * certified EMR, which remains the system of record during the pilot. This
 * panel is the ledger for that handoff.
 *
 * AND IT HAS TO NOTICE WHEN THE FILED COPY GOES OUT OF DATE
 *
 * Signing is irreversible, so every correction afterwards is an addendum. This
 * panel used to hide its own controls the moment a handoff was confirmed —
 * which meant a clinician who filed a note and then corrected it had a chart
 * entry the EMR did not have, no way to record having re-filed it, and a
 * heading that still read "Filed in clinic EMR". The most consequential
 * documentation in the product went invisible at exactly the point it mattered
 * most.
 *
 * A confirmed handoff with a later addendum is now its own state: it says the
 * filed copy predates the corrections, lists them, and re-opens the controls.
 * The ledger's refusal to re-open a confirmed handoff is unchanged for every
 * other case — the server checks the addendum itself, so this screen cannot
 * talk its way past it.
 */

const METHODS: { value: EmrExportMethod; label: string }[] = [
  { value: 'download', label: 'PDF download' },
  { value: 'print', label: 'Print' },
  { value: 'clipboard', label: 'Clipboard' },
  { value: 'manual', label: 'Typed / pasted into EMR' },
  { value: 'interface', label: 'Existing EMR interface' },
];

export function EmrHandoffCard({
  noteId,
  documentHash,
  refreshKey = 0,
  addenda = [],
}: {
  noteId: string;
  documentHash?: string | null;
  refreshKey?: number;
  /** Corrections written after signing, so a filed copy can be told it is stale. */
  addenda?: readonly NoteAddendum[];
}) {
  const { toast } = useToast();
  const [handoff, setHandoff] = useState<EmrHandoff | null>(null);
  const [destination, setDestination] = useState(DEFAULT_EMR_DESTINATION);
  const [method, setMethod] = useState<EmrExportMethod>('download');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const { data } = await fetchEmrHandoff(noteId);
    if (data) {
      setHandoff(data);
      setDestination(data.destination || DEFAULT_EMR_DESTINATION);
      if (data.method) setMethod(data.method);
    }
  }, [noteId]);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  const attempt = async () => {
    setBusy(true);
    const { data, error } = await recordEmrExportAttempt({
      noteId,
      destination,
      method,
      documentHash: documentHash ?? handoff?.document_hash ?? null,
    });
    setBusy(false);
    if (error || !data) {
      toast({
        title: 'Could not record the export attempt',
        description: error?.message ?? 'The ledger did not accept this write.',
        variant: 'destructive',
      });
      return;
    }
    setHandoff(data);
    toast({ title: 'Export attempt recorded', description: handoffLabel(data.status) });
  };

  const confirm = async () => {
    setBusy(true);
    const { data, error } = await confirmEmrExport({
      noteId,
      destination,
      method,
      documentHash: documentHash ?? handoff?.document_hash ?? null,
    });
    setBusy(false);
    if (error || !data) {
      toast({
        title: 'Could not confirm the EMR handoff',
        description: error?.message ?? 'Record an export attempt first.',
        variant: 'destructive',
      });
      return;
    }
    setHandoff(data);
    toast({ title: 'Handoff confirmed', description: 'The clinic EMR remains the system of record.' });
  };

  const filed = useMemo(
    () => filedCopyState(handoff?.confirmed_at ? new Date(handoff.confirmed_at) : null, addenda),
    [handoff?.confirmed_at, addenda],
  );
  const amended = filed.status === 'amended';
  /** Done means filed AND current. A stale copy is not a finished handoff. */
  const settled = filed.status === 'current';

  return (
    <div className="mx-4 md:mx-6 mt-4 rounded-lg border border-border bg-muted/30 p-4 space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-foreground">
            {amended ? 'Filed in clinic EMR — amended since' : handoffLabel(handoff?.status)}
          </h2>
          <p className="text-xs text-muted-foreground mt-1">
            The clinic&apos;s certified EMR is the system of record. Approving this note
            completed the visit; it did not file the document in the EMR.
          </p>
        </div>
        {settled && <CheckCircle2 className="w-5 h-5 text-success shrink-0" />}
        {amended && <AlertTriangle className="w-5 h-5 text-warning shrink-0" />}
      </div>

      {handoff?.attempted_at && (
        <p className="text-xs text-muted-foreground">
          Last attempt {new Date(handoff.attempted_at).toLocaleString()}
          {handoff.method ? ` via ${handoff.method}` : ''}
          {handoff.retry_count > 0 ? ` · ${handoff.retry_count} retr${handoff.retry_count === 1 ? 'y' : 'ies'}` : ''}
          {handoff.failure_code ? ` · last failure: ${handoff.failure_code}` : ''}
        </p>
      )}
      {handoff?.confirmed_at && (
        <p className="text-xs text-muted-foreground">
          Confirmed {new Date(handoff.confirmed_at).toLocaleString()} at {handoff.destination}
        </p>
      )}
      {filed.status === 'amended' && (
        <div className="rounded-md border border-warning/40 bg-warning/10 p-3 space-y-2 text-sm">
          <p>
            This note was corrected after it was filed, so the copy in the EMR predates{' '}
            {filed.since.length} addend{filed.since.length === 1 ? 'um' : 'a'}. File it again to
            bring the system of record up to date.
          </p>
          <ul className="space-y-1">
            {filed.since.map((a) => (
              <li key={a.id} className="text-xs text-muted-foreground break-words">
                <span className="font-medium text-foreground">
                  {new Date(a.createdAt).toLocaleString()}
                </span>{' '}
                — {a.reason}
              </li>
            ))}
          </ul>
          <p className="text-xs text-muted-foreground">
            {/* Which documents actually carry the corrections. A patient
                handout and a work note deliberately do not, and discovering
                that from a filed document would be the wrong moment. */}
            Corrections are included in the {ADDENDA_CARRYING_LABELS.join(', ')} exports.
          </p>
        </div>
      )}

      {handoff?.document_hash && (
        <p className="text-xs font-mono text-muted-foreground break-all">
          Document hash {handoff.document_hash}
        </p>
      )}

      {!settled && (
        <div className="grid sm:grid-cols-2 gap-3">
          <div className="space-y-1">
            <Label htmlFor="emr-destination">Destination</Label>
            <Input
              id="emr-destination"
              value={destination}
              onChange={(e) => setDestination(e.target.value)}
              placeholder="clinic EMR"
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="emr-method">Method</Label>
            <select
              id="emr-method"
              className="flex h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
              value={method}
              onChange={(e) => setMethod(e.target.value as EmrExportMethod)}
            >
              {METHODS.map((m) => (
                <option key={m.value} value={m.value}>
                  {m.label}
                </option>
              ))}
            </select>
          </div>
        </div>
      )}

      {!settled && (
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" className="min-h-11" onClick={attempt} disabled={busy}>
            <Upload className="w-4 h-4 mr-2" />
            Record export attempt
          </Button>
          <Button
            size="sm"
            className="min-h-11"
            onClick={confirm}
            disabled={busy || handoff?.status !== 'export_attempted'}
          >
            Confirm received in EMR
          </Button>
        </div>
      )}
    </div>
  );
}
