import { useUiTranslation } from '@/hooks/useUiTranslation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FhirFiling } from './FhirFiling';
import { AlertTriangle, Check, CheckCircle2, ClipboardCopy, Download, TextCursorInput, Upload } from 'lucide-react';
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
import { ADDENDA_CARRYING_LABELS, filedCopyState, type NoteAddendum } from '@/lib/addenda';
import { splitByHeadings } from '@/lib/noteTemplate';
import { offerToEmrHelper, pingEmrHelper } from '@/lib/emrHelper';

/**
 * Approval completes the visit. It is not proof the note reached the clinic's
 * certified EMR, which remains the system of record during the pilot. This
 * panel is the ledger for that handoff.
 *
 * When the caller passes the note's content, the panel also formats it for
 * the practice's EMR (OSCAR Pro, PS Suite, Accuro, Med Access, or plain
 * text): copy or download, with that EMR's filing steps beside it. Formatting
 * is not an interface — the attempt/confirm ledger stays the record.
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
 *
 * AND IT HAS TO PUT THE CORRECTIONS IN THE COPY IT HANDS OVER
 *
 * The copy and download used to format the signed note alone, so a note
 * amended before it was first filed could be recorded as exported, confirmed,
 * and still carry the uncorrected text into the EMR. The formatted output now
 * ends with the addenda, dated and with their reasons, and Confirm stays
 * disabled while any addendum was written after the last export attempt — that
 * attempt's copy cannot have contained it.
 *
 * SECTION BY SECTION, FOR AN EMR WITH A FIELD PER SECTION
 *
 * Each of the note's own sections can be copied on its own, so it can be pasted
 * into the matching field. The first section copied records one export attempt
 * for the pass; recording one per section would show four "retries" for one
 * filing. A corrected note offers only the whole-note copy, because a section
 * copied on its own cannot carry the addenda.
 *
 * AND, WHERE THE EMR HELPER IS INSTALLED, WITHOUT THE CLIPBOARD
 *
 * The EMR helper is a browser extension (extension/) that types the note into
 * the field the clinician clicks in a web EMR. When it answers on this page,
 * one more button sends it the same formatted note and the same sections, under
 * the same rule for a corrected note. A browser without the helper shows
 * nothing new. Sending is recorded on the ledger as "Typed / pasted into EMR",
 * once per send; it is still an attempt, and Confirm still waits for the
 * clinician to have seen the note in the EMR.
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
  addenda = [],
  headings = [],
}: {
  noteId: string;
  documentHash?: string | null;
  refreshKey?: number;
  /** The signed note's content; enables per-EMR formatted copy/download. */
  exportNote?: EmrExportNote | null;
  /** Corrections written after signing, so a filed copy can be told it is stale. */
  addenda?: readonly NoteAddendum[];
  /** The note's own section headings, for copying one section at a time. */
  headings?: readonly string[];
}) {
  const ui = useUiTranslation();
  const { toast } = useToast();
  const [handoff, setHandoff] = useState<EmrHandoff | null>(null);
  const [destination, setDestination] = useState(DEFAULT_EMR_DESTINATION);
  const [method, setMethod] = useState<EmrExportMethod>('download');
  const [busy, setBusy] = useState(false);
  const [profileId, setProfileId] = useState<EmrExportProfile['id']>(loadPreferredProfileId);
  const [showSteps, setShowSteps] = useState(false);
  const [copiedSections, setCopiedSections] = useState<string[]>([]);
  const sectionAttemptRecorded = useRef(false);
  const [helperInstalled, setHelperInstalled] = useState(false);
  const sendingToHelper = useRef(false);

  // Asked once when the card appears. No helper means no answer and no button.
  useEffect(() => {
    const controller = new AbortController();
    void pingEmrHelper(undefined, controller.signal).then((version) => {
      if (!controller.signal.aborted) setHelperInstalled(version !== null);
    });
    return () => controller.abort();
  }, []);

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
        title: ui('Could not record the export attempt'),
        description: error?.message ?? ui('The ledger did not accept this write.'),
        variant: 'destructive',
      });
      return;
    }
    setHandoff(data);
    toast({ title: ui('Export attempt recorded'), description: ui(handoffLabel(data.status)) });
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
        title: ui('Could not confirm the EMR handoff'),
        description: ui(error?.message ?? 'Record an export attempt first.'),
        variant: 'destructive',
      });
      return;
    }
    setHandoff(data);
    toast({ title: ui('Handoff confirmed'), description: ui('The clinic EMR remains the system of record.') });
  };

  const profile = profileById(profileId);
  /** What actually leaves: the note plus every correction on it, whatever the caller assembled. */
  const outgoing = useMemo(
    () => (exportNote ? { ...exportNote, addenda: exportNote.addenda ?? addenda } : null),
    [exportNote, addenda],
  );

  /** True once the ledger holds the attempt. */
  const recordAttemptFor = async (via: EmrExportMethod, dest: string): Promise<boolean> => {
    const { data, error } = await recordEmrExportAttempt({
      noteId,
      destination: dest,
      method: via,
      documentHash: documentHash ?? handoff?.document_hash ?? null,
    });
    if (error || !data) {
      toast({
        title: ui('Export done, but the ledger write failed'),
        description: error?.message ?? ui('Record the attempt manually before confirming.'),
        variant: 'destructive',
      });
      return false;
    }
    setHandoff(data);
    setDestination(data.destination || dest);
    setMethod(via);
    return true;
  };

  const copyForEmr = async () => {
    if (!outgoing) return;
    try {
      await navigator.clipboard.writeText(profile.format(outgoing));
    } catch {
      toast({ title: ui('Clipboard unavailable'), description: ui('Use Download instead.'), variant: 'destructive' });
      return;
    }
    toast({ title: ui('Copied in {profile} format', { profile: profile.label }), description: ui('Paste into the EMR, then confirm below.') });
    await recordAttemptFor('clipboard', profile.destination);
  };

  /** The note's sections in its own order, each with text; empty when its headings are not found. */
  const sections = useMemo(() => {
    if (!outgoing || headings.length === 0) return [];
    const split = splitByHeadings(outgoing.noteText, headings);
    return headings
      .filter((heading) => split.sections[heading]?.trim())
      .map((heading) => ({ heading, text: split.sections[heading]!.trim() }));
  }, [outgoing, headings]);
  const hasCorrections = (outgoing?.addenda?.length ?? 0) > 0;

  const copySection = async (heading: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      toast({ title: ui('Clipboard unavailable'), description: ui('Use Download instead.'), variant: 'destructive' });
      return;
    }
    setCopiedSections((previous) => (previous.includes(heading) ? previous : [...previous, heading]));
    toast({
      title: ui('Copied {section}', { section: heading }),
      description: ui('Paste it into the matching field in {profile}.', { profile: profile.label }),
    });
    if (!sectionAttemptRecorded.current) {
      sectionAttemptRecorded.current = true;
      // A failed ledger write leaves the pass unrecorded, so the next section copied tries again.
      if (!(await recordAttemptFor('clipboard', profile.destination))) sectionAttemptRecorded.current = false;
    }
  };

  const sendToHelper = async () => {
    // One send at a time: a second press while the first is in flight would
    // record two attempts for one handoff.
    if (!outgoing || sendingToHelper.current) return;
    sendingToHelper.current = true;
    try {
      const taken = await offerToEmrHelper({
        noteId,
        // The helper shows this beside its Insert buttons, so the note goes into the right chart.
        patientLabel: outgoing.patientName.trim() || '—',
        encounterDate: outgoing.encounterDate,
        profileLabel: profile.label,
        whole: profile.format(outgoing),
        // The rule section copy follows: one section on its own cannot carry the corrections.
        sections: sections.length > 1 && !hasCorrections ? sections : [],
      });
      if (!taken) {
        toast({
          title: ui('The EMR helper did not take the note'),
          description: ui('Use Copy or Download instead.'),
          variant: 'destructive',
        });
        return;
      }
      toast({
        title: ui('Sent to the EMR helper'),
        description: ui('Click a field in {profile}, then press Insert in the helper.', { profile: profile.label }),
      });
      await recordAttemptFor('manual', profile.destination);
    } finally {
      sendingToHelper.current = false;
    }
  };

  const downloadForEmr = async () => {
    if (!outgoing) return;
    const blob = new Blob([profile.format(outgoing)], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = profile.fileName(outgoing);
    anchor.click();
    URL.revokeObjectURL(url);
    await recordAttemptFor('download', profile.destination);
  };

  const filed = useMemo(
    () => filedCopyState(handoff?.confirmed_at ? new Date(handoff.confirmed_at) : null, addenda),
    [handoff?.confirmed_at, addenda],
  );
  // Corrections the last export attempt cannot have carried. Ties count as
  // written after, as in filedCopyState: a stale copy reported as current
  // leaves a wrong document in the system of record.
  const notInLastAttempt = useMemo(() => {
    const attemptedAt = handoff?.attempted_at ? new Date(handoff.attempted_at) : null;
    if (handoff?.status !== 'export_attempted' || !attemptedAt || Number.isNaN(attemptedAt.getTime())) return [];
    return addenda
      .filter((a) => a.createdAt.getTime() >= attemptedAt.getTime())
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  }, [handoff?.status, handoff?.attempted_at, addenda]);
  const amended = filed.status === 'amended';
  /** Done means filed AND current. A stale copy is not a finished handoff. */
  const settled = filed.status === 'current';

  return (
    <div className="mx-4 md:mx-6 mt-4 rounded-lg border border-border bg-muted/30 p-4 space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-foreground">
            {ui(amended ? 'Filed in clinic EMR — amended since' : handoffLabel(handoff?.status))}
          </h2>
          <p className="text-xs text-muted-foreground mt-1">
            {ui('The clinic’s certified EMR is the system of record. Approving this note completed the visit; it did not file the document in the EMR.')}
          </p>
          <p className="text-xs text-muted-foreground mt-1">{ui('Filing status is based on your confirmation, not an EMR receipt.')}</p>
        </div>
        {settled && <CheckCircle2 className="w-5 h-5 text-success shrink-0" />}
        {amended && <AlertTriangle className="w-5 h-5 text-warning shrink-0" />}
      </div>

      <FhirFiling key={noteId + (documentHash ?? '') + addenda.length} noteId={noteId} />
      {handoff?.attempted_at && (
        <p className="text-xs text-muted-foreground">
          {ui('Last attempt {date}{method}{retries}{failure}', {
            date: new Date(handoff.attempted_at).toLocaleString(),
            method: handoff.method ? ' ' + ui('via {method}', { method: ui(METHODS.find(item => item.value === handoff.method)?.label ?? handoff.method) }) : '',
            retries: handoff.retry_count > 0 ? ' · ' + ui('{count} retries', { count: handoff.retry_count }) : '',
            failure: handoff.failure_code ? ' · ' + ui('last failure: {code}', { code: handoff.failure_code }) : '',
          })}
        </p>
      )}
      {handoff?.confirmed_at && (
        <p className="text-xs text-muted-foreground">{ui('Confirmed {date} at {destination}', { date: new Date(handoff.confirmed_at).toLocaleString(), destination: handoff.destination })}
        </p>
      )}
      {filed.status === 'amended' && (
        <div className="rounded-md border border-warning/40 bg-warning/10 p-3 space-y-2 text-sm">
          <p>
            {filed.since.length === 1
              ? ui('This note was corrected after filing. The copy in the EMR predates 1 addendum. File it again to update the system of record.')
              : ui('This note was corrected after filing. The EMR copy predates {count} addenda. File it again to update the system of record.', { count: filed.since.length })}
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
            {ui('Corrections are included in the {exports} exports.', { exports: ADDENDA_CARRYING_LABELS.map(label => ui(label)).join(', ') })}
          </p>
        </div>
      )}

      {notInLastAttempt.length > 0 && (
        <div role="alert" className="rounded-md border border-warning/40 bg-warning/10 p-3 space-y-2 text-sm" data-testid="emr-addendum-after-attempt">
          <p>
            {ui('A correction was written after your last export attempt, so the copy you exported does not include it. Copy or download the note again, then confirm.')}
          </p>
          <ul className="space-y-1">
            {notInLastAttempt.map((a) => (
              <li key={a.id} className="text-xs text-muted-foreground break-words">
                <span className="font-medium text-foreground">{new Date(a.createdAt).toLocaleString()}</span> — {a.reason}
              </li>
            ))}
          </ul>
        </div>
      )}

      {handoff?.document_hash && (
        <p className="text-xs font-mono text-muted-foreground break-all">
          {ui('Document hash {hash}', { hash: handoff.document_hash })}
        </p>
      )}

      {/* The export panel follows the same gate as the manual controls: it
          re-opens when the filed copy is stale, so re-filing uses the same
          per-EMR formatting the first filing did. */}
      {!settled && exportNote && (
        <div className="rounded-md border border-border bg-background/60 p-3 space-y-2">
          <div className="flex flex-wrap items-end gap-2">
            <div className="space-y-1">
              <Label htmlFor="emr-profile">{ui('Practice EMR')}</Label>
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
              {ui('Copy for {profile}', { profile: profile.label })}
            </Button>
            <Button variant="outline" size="sm" className="min-h-11" onClick={() => void downloadForEmr()}>
              <Download className="w-4 h-4 mr-2" />
              {ui('Download .txt')}
            </Button>
            {helperInstalled && (
              <Button variant="outline" size="sm" className="min-h-11" onClick={() => void sendToHelper()}>
                <TextCursorInput className="w-4 h-4 mr-2" />
                {ui('Send to EMR helper')}
              </Button>
            )}
            <Button variant="ghost" size="sm" className="min-h-11" onClick={() => setShowSteps((s) => !s)}>
              {ui(showSteps ? 'Hide filing steps' : 'Filing steps')}
            </Button>
          </div>
          {sections.length > 1 && !hasCorrections && (
            <div className="space-y-1" data-testid="emr-section-copy">
              <p className="text-xs text-muted-foreground">
                {ui('Or copy one section at a time, for an EMR with a field for each:')}
              </p>
              <div className="flex flex-wrap gap-2">
                {sections.map(({ heading, text }) => {
                  const copied = copiedSections.includes(heading);
                  return (
                    <Button
                      key={heading}
                      variant="outline"
                      size="sm"
                      className="min-h-11"
                      onClick={() => void copySection(heading, text)}
                    >
                      {copied ? <Check className="w-4 h-4 mr-2" /> : <ClipboardCopy className="w-4 h-4 mr-2" />}
                      {ui(copied ? 'Copied {section}' : 'Copy {section}', { section: heading })}
                    </Button>
                  );
                })}
              </div>
            </div>
          )}
          {sections.length > 1 && hasCorrections && (
            <p className="text-xs text-muted-foreground">
              {ui('This note has corrections, so copy the whole note: a single section would leave them out.')}
            </p>
          )}
          {showSteps && (
            <ol className="text-xs text-muted-foreground list-decimal pl-4 space-y-0.5">
              {profile.instructions.map((step) => (
                <li key={step}>{ui(step)}</li>
              ))}
            </ol>
          )}
          <p className="text-xs text-muted-foreground">
            {ui('Copy or download records an export attempt automatically. Confirm below only after you can see the note filed in {profile}.', { profile: profile.label })}
          </p>
          {helperInstalled && (
            <p className="text-xs text-muted-foreground">
              {ui('Sending to the EMR helper records an export attempt too. The helper types the note into the field you click in {profile} and forgets it after 15 minutes.', { profile: profile.label })}
            </p>
          )}
        </div>
      )}

      {!settled && (
        <div className="grid sm:grid-cols-2 gap-3">
          <div className="space-y-1">
            <Label htmlFor="emr-destination">{ui('Destination')}</Label>
            <Input
              id="emr-destination"
              value={destination}
              onChange={(e) => setDestination(e.target.value)}
              placeholder={ui('clinic EMR')}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="emr-method">{ui('Method')}</Label>
            <select
              id="emr-method"
              className="flex h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
              value={method}
              onChange={(e) => setMethod(e.target.value as EmrExportMethod)}
            >
              {METHODS.map((m) => (
                <option key={m.value} value={m.value}>
                  {ui(m.label)}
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
            {ui('Record export attempt')}
          </Button>
          <Button
            size="sm"
            className="min-h-11"
            onClick={confirm}
            disabled={busy || handoff?.status !== 'export_attempted' || notInLastAttempt.length > 0}
          >
            {ui('Confirm received in EMR')}
          </Button>
        </div>
      )}
    </div>
  );
}
