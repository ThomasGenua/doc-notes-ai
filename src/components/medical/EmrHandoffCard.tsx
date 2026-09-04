import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, ClipboardCopy, Download, Upload } from 'lucide-react';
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
import {
  EMR_EXPORT_PROFILES,
  loadPreferredProfileId,
  profileById,
  savePreferredProfileId,
  type EmrExportNote,
  type EmrExportProfile,
} from '@/lib/emrExportProfiles';
import { useToast } from '@/hooks/use-toast';

/**
 * Approval completes the visit. It is not proof the note reached the clinic's
 * certified EMR, which remains the system of record during the pilot. This
 * panel is the ledger for that handoff.
 *
 * When the caller passes the note's content, the panel also formats it for
 * the practice's EMR (OSCAR Pro, PS Suite, Accuro, Med Access, or plain
 * text): copy or download, with that EMR's filing steps beside it. Formatting
 * is not an interface — the attempt/confirm ledger stays the record.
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
  exportNote,
}: {
  noteId: string;
  documentHash?: string | null;
  refreshKey?: number;
  /** The signed note's content; enables per-EMR formatted copy/download. */
  exportNote?: EmrExportNote | null;
}) {
  const { toast } = useToast();
  const [handoff, setHandoff] = useState<EmrHandoff | null>(null);
  const [destination, setDestination] = useState(DEFAULT_EMR_DESTINATION);
  const [method, setMethod] = useState<EmrExportMethod>('download');
  const [busy, setBusy] = useState(false);
  const [profileId, setProfileId] = useState<EmrExportProfile['id']>(loadPreferredProfileId);
  const [showSteps, setShowSteps] = useState(false);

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

  const confirmed = handoff?.status === 'export_confirmed';
  const profile = profileById(profileId);

  const recordAttemptFor = async (via: EmrExportMethod, dest: string) => {
    const { data, error } = await recordEmrExportAttempt({
      noteId,
      destination: dest,
      method: via,
      documentHash: documentHash ?? handoff?.document_hash ?? null,
    });
    if (error || !data) {
      toast({
        title: 'Export done, but the ledger write failed',
        description: error?.message ?? 'Record the attempt manually before confirming.',
        variant: 'destructive',
      });
      return;
    }
    setHandoff(data);
    setDestination(data.destination || dest);
    setMethod(via);
  };

  const copyForEmr = async () => {
    if (!exportNote) return;
    try {
      await navigator.clipboard.writeText(profile.format(exportNote));
    } catch {
      toast({ title: 'Clipboard unavailable', description: 'Use Download instead.', variant: 'destructive' });
      return;
    }
    toast({ title: `Copied in ${profile.label} format`, description: 'Paste into the EMR, then confirm below.' });
    await recordAttemptFor('clipboard', profile.destination);
  };

  const downloadForEmr = async () => {
    if (!exportNote) return;
    const blob = new Blob([profile.format(exportNote)], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = profile.fileName(exportNote);
    anchor.click();
    URL.revokeObjectURL(url);
    await recordAttemptFor('download', profile.destination);
  };

  return (
    <div className="mx-4 md:mx-6 mt-4 rounded-lg border border-border bg-muted/30 p-4 space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-foreground">{handoffLabel(handoff?.status)}</h2>
          <p className="text-xs text-muted-foreground mt-1">
            The clinic&apos;s certified EMR is the system of record. Approving this note
            completed the visit; it did not file the document in the EMR.
          </p>
        </div>
        {confirmed && <CheckCircle2 className="w-5 h-5 text-success shrink-0" />}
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
      {handoff?.document_hash && (
        <p className="text-xs font-mono text-muted-foreground break-all">
          Document hash {handoff.document_hash}
        </p>
      )}

      {!confirmed && exportNote && (
        <div className="rounded-md border border-border bg-background/60 p-3 space-y-2">
          <div className="flex flex-wrap items-end gap-2">
            <div className="space-y-1">
              <Label htmlFor="emr-profile">Practice EMR</Label>
              <select
                id="emr-profile"
                className="flex h-10 rounded-md border border-input bg-background px-3 text-sm"
                value={profileId}
                onChange={(e) => {
                  const next = e.target.value as EmrExportProfile['id'];
                  setProfileId(next);
                  savePreferredProfileId(next);
                }}
              >
                {EMR_EXPORT_PROFILES.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </select>
            </div>
            <Button variant="outline" size="sm" className="min-h-11" onClick={() => void copyForEmr()}>
              <ClipboardCopy className="w-4 h-4 mr-2" />
              Copy for {profile.label}
            </Button>
            <Button variant="outline" size="sm" className="min-h-11" onClick={() => void downloadForEmr()}>
              <Download className="w-4 h-4 mr-2" />
              Download .txt
            </Button>
            <Button variant="ghost" size="sm" className="min-h-11" onClick={() => setShowSteps((s) => !s)}>
              {showSteps ? 'Hide filing steps' : 'Filing steps'}
            </Button>
          </div>
          {showSteps && (
            <ol className="text-xs text-muted-foreground list-decimal pl-4 space-y-0.5">
              {profile.instructions.map((step) => (
                <li key={step}>{step}</li>
              ))}
            </ol>
          )}
          <p className="text-xs text-muted-foreground">
            Copy or download records an export attempt automatically. Confirm below only after
            you can see the note filed in {profile.label}.
          </p>
        </div>
      )}

      {!confirmed && (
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

      {!confirmed && (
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
