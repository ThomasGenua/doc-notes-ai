import { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, Download, Loader2, Package } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { apiGet, apiPost, apiDelete } from '@/lib/api/client';
import { formatDocumentDate } from '@/lib/clinicTime';
import { languageLabel } from '@/lib/languages';
import {
  defaultSelection,
  emptySelection,
  formatBytes,
  packetFileName,
  saveInlinePacket,
  selectionCount,
  type PacketSelection,
  type PacketSources,
  type VisitPacket,
} from '@/lib/visitPacket';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import type { Translate } from '@/lib/uiMessages';

/**
 * Choosing and downloading a visit packet.
 *
 * The panel asks the server what could go in (server/src/clinical/
 * visit-packet.ts): the note, corrections written after it, reviewed patient
 * instructions, and chart attachments. An instruction the server reports as
 * not reviewed since its last edit cannot be ticked here -- the server would
 * exclude it from the build anyway, and offering a checkbox that does nothing
 * would be its own kind of dishonesty. A small selection comes back built,
 * in the response; a larger one comes back queued and this panel polls it,
 * the same shape as the server's own inline/background split.
 *
 * Corrections start ticked with the note: a corrected note that ships without
 * its correction reads as the final word. Every failure has somewhere to be
 * read — a source list that would not load offers Retry, a status check that
 * keeps failing stops the spinner and says so, and a download that fails says
 * so beside the download button rather than in a part of the panel that is not
 * on screen.
 */

interface VisitPacketPanelProps {
  noteId: string;
  /**
   * Changes when the note does: signing it, or adding a correction. The list of
   * what can go in is read again, and a packet built before the change is set
   * aside — it does not contain it.
   */
  refreshKey?: string | number;
}

const POLL_MS = 1500;
/** Consecutive failed status checks before the spinner gives way to an error. */
const POLL_FAILURES_ALLOWED = 3;

export function VisitPacketPanel({ noteId, refreshKey = 0 }: VisitPacketPanelProps) {
  const ui = useUiTranslation();
  const [open, setOpen] = useState(false);
  const [sources, setSources] = useState<PacketSources | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selection, setSelection] = useState<PacketSelection>(emptySelection());
  const [packet, setPacket] = useState<VisitPacket | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  /** The status check gave up: the packet may well be fine, this screen just cannot see it. */
  const [pollLost, setPollLost] = useState(false);
  /** A packet was set aside because the note changed after it was built. */
  const [packetSetAside, setPacketSetAside] = useState(false);
  /** Bumped when the panel is reopened or reset; a stale poll sees it and stops. */
  const epoch = useRef(0);
  const loadSeq = useRef(0);
  const packetRef = useRef<VisitPacket | null>(null);
  packetRef.current = packet;

  const loadSources = useCallback(async () => {
    const mine = ++loadSeq.current;
    setLoadError(null);
    const { data, error } = await apiGet<PacketSources>(`/visit-packets/sources?noteId=${encodeURIComponent(noteId)}`);
    // A newer load (the note changed while this one was in flight) wins.
    if (mine !== loadSeq.current) return;
    if (error || !data) {
      setLoadError(error?.message ?? ui('What can go into this packet could not be loaded.'));
      return;
    }
    setSources(data);
    setSelection(defaultSelection(data));
  }, [noteId, ui]);

  useEffect(() => {
    if (open && !sources && !loadError) void loadSources();
  }, [open, sources, loadError, loadSources]);

  // Signing the note or adding a correction changes what a packet holds. The
  // list is read again on next use, and a packet built before the change is set
  // aside, since it cannot contain it.
  const seenRefreshKey = useRef(refreshKey);
  useEffect(() => {
    if (seenRefreshKey.current === refreshKey) return;
    seenRefreshKey.current = refreshKey;
    epoch.current++;
    loadSeq.current++;
    if (packetRef.current) setPacketSetAside(true);
    setPacket(null);
    setBusy(false);
    setMessage(null);
    setPollLost(false);
    setLoadError(null);
    setSources(null);
  }, [refreshKey]);

  const poll = useCallback(
    async (id: string, mine: number) => {
      let failures = 0;
      for (;;) {
        await new Promise((r) => setTimeout(r, POLL_MS));
        if (epoch.current !== mine) return;
        const { data, error } = await apiGet<VisitPacket>(`/visit-packets/${id}`);
        if (epoch.current !== mine) return;
        if (error || !data) {
          // One dropped request is not a lost packet; a run of them is.
          if (++failures < POLL_FAILURES_ALLOWED) continue;
          setMessage(error?.message ?? ui('The packet status could not be checked.'));
          setPollLost(true);
          setBusy(false);
          return;
        }
        failures = 0;
        setPacket(data);
        if (data.status !== 'queued' && data.status !== 'building') {
          setBusy(false);
          return;
        }
      }
    },
    [ui],
  );

  const checkAgain = () => {
    if (!packet) return;
    const mine = ++epoch.current;
    setPollLost(false);
    setMessage(null);
    setBusy(true);
    void poll(packet.id, mine);
  };

  const toggleNote = (checked: boolean) => setSelection((s) => ({ ...s, includeNote: checked }));
  const toggleId = (list: 'addendumIds' | 'instructionIds' | 'attachmentIds' | 'letterIds' | 'completedFormIds', id: string, checked: boolean) =>
    setSelection((s) => {
      const current = s[list] ?? [];
      return { ...s, [list]: checked ? [...current, id] : current.filter((x) => x !== id) };
    });

  const build = async () => {
    if (busy || selectionCount(selection) === 0) return;
    const mine = ++epoch.current;
    setBusy(true);
    setMessage(null);
    setPollLost(false);
    setPacketSetAside(false);
    const { data, error } = await apiPost<VisitPacket>('/visit-packets', { noteId, selection });
    if (epoch.current !== mine) return;
    if (error || !data) {
      setBusy(false);
      setMessage(error?.message ?? ui('The packet could not be built.'));
      return;
    }
    setPacket(data);
    if (data.status === 'ready') {
      setBusy(false);
      return;
    }
    void poll(data.id, mine);
  };

  const download = async () => {
    if (!packet) return;
    setMessage(null);
    try {
      if (packet.delivery === 'inline' && packet.zipBase64) {
        saveInlinePacket(packet.zipBase64, packet.manifest?.patientName ?? 'visit', packet.manifest?.builtAt ?? packet.createdAt);
        return;
      }
      const { data, error } = await apiGet<{ url: string }>(`/visit-packets/${packet.id}/download`);
      if (error || !data) {
        setMessage(error?.message ?? ui('The download link could not be prepared.'));
        return;
      }
      const a = document.createElement('a');
      a.href = data.url;
      a.download = packetFileName(packet.manifest?.patientName ?? 'visit', packet.manifest?.builtAt ?? packet.createdAt);
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    } catch {
      setMessage(ui('The packet could not be saved.'));
    }
  };

  const retry = async () => {
    if (!packet || busy) return;
    const mine = ++epoch.current;
    setBusy(true);
    setMessage(null);
    setPollLost(false);
    const { data, error } = await apiPost<VisitPacket>(`/visit-packets/${packet.id}/retry`, {});
    if (epoch.current !== mine) return;
    if (error || !data) {
      setBusy(false);
      setMessage(error?.message ?? ui('The packet could not be retried.'));
      return;
    }
    setPacket(data);
    void poll(data.id, mine);
  };

  const reset = async (discard: boolean) => {
    epoch.current++;
    if (discard && packet) await apiDelete(`/visit-packets/${packet.id}`).catch(() => undefined);
    setPacket(null);
    setBusy(false);
    setMessage(null);
    setPollLost(false);
    setPacketSetAside(false);
    if (sources) setSelection(defaultSelection(sources));
  };

  return (
    <div className="space-y-2" data-testid="visit-packet-panel">
      <Button type="button" variant="ghost" size="sm" className="gap-2 -ml-2" onClick={() => setOpen((v) => !v)}>
        {open ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
        <Package className="w-4 h-4" />
        {ui('Visit packet')}
      </Button>

      {open && (
        <div className="space-y-3 pl-2">
          <p className="text-xs text-muted-foreground">
            {ui('Assemble a downloadable packet of this visit: the note, corrections, reviewed patient instructions, and chart attachments you choose.')}
          </p>

          {loadError && (
            <div className="space-y-2">
              <p role="alert" className="text-xs text-destructive">{loadError}</p>
              <Button type="button" variant="outline" size="sm" onClick={() => void loadSources()}>
                {ui('Retry')}
              </Button>
            </div>
          )}
          {packetSetAside && !packet && (
            <p role="status" className="text-xs text-amber-700" data-testid="visit-packet-set-aside">
              {ui('This note changed after the packet was built, so that packet was set aside. Build it again to include the change.')}
            </p>
          )}
          {!sources && !loadError && (
            <p className="text-xs text-muted-foreground flex items-center gap-2">
              <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
              {ui('Loading what can go into this packet…')}
            </p>
          )}

          {sources && !packet && (
            <div className="space-y-3">
              <p className="text-xs text-muted-foreground">
                {ui('Visit of {date}', { date: formatDocumentDate(new Date(sources.note.visitDate)) })}
              </p>
              <label className="flex items-start gap-2 text-sm">
                <Checkbox checked={selection.includeNote} onCheckedChange={(c) => toggleNote(c === true)} />
                <span>{sources.note.signed ? ui('Signed note') : ui('Unsigned draft — included and clearly marked as a draft, never as the signed record')}</span>
              </label>

              {sources.addenda.length > 0 && (
                <div className="space-y-1">
                  <p className="text-xs font-medium text-muted-foreground">{ui('Corrections written after signing')}</p>
                  {sources.addenda.map((a) => (
                    <label key={a.id} className="flex items-start gap-2 text-sm pl-1">
                      <Checkbox
                        checked={selection.addendumIds.includes(a.id)}
                        onCheckedChange={(c) => toggleId('addendumIds', a.id, c === true)}
                      />
                      <span>{ui('Correction — {reason}', { reason: a.reason })}</span>
                    </label>
                  ))}
                </div>
              )}

              <div className="space-y-1">
                <p className="text-xs font-medium text-muted-foreground">{ui('Patient instructions')}</p>
                {sources.instructions.length === 0 && (
                  <p className="text-xs text-muted-foreground pl-1">{ui('No patient instructions for this visit.')}</p>
                )}
                {sources.instructions.map((i) => (
                  <label key={i.id} className="flex items-start gap-2 text-sm pl-1">
                    <Checkbox
                      disabled={!i.reviewed}
                      checked={selection.instructionIds.includes(i.id)}
                      onCheckedChange={(c) => toggleId('instructionIds', i.id, c === true)}
                    />
                    <span className={!i.reviewed ? 'text-muted-foreground' : undefined}>
                      {ui('{title} — {language}, {date}', {
                        title: i.title,
                        language: languageLabel(i.language),
                        date: formatDocumentDate(new Date(i.createdAt)),
                      })}
                      {!i.reviewed && ` — ${ui('Not reviewed since it was last edited — review it before including it')}`}
                    </span>
                  </label>
                ))}
              </div>

              <div className="space-y-1">
                <p className="text-xs font-medium text-muted-foreground">{ui('Attachments')}</p>
                {sources.attachments.length === 0 && (
                  <p className="text-xs text-muted-foreground pl-1">{ui('No attachments on this chart.')}</p>
                )}
                {sources.attachments.map((doc) => (
                  <label key={doc.id} className="flex items-start gap-2 text-sm pl-1">
                    <Checkbox
                      checked={selection.attachmentIds.includes(doc.id)}
                      onCheckedChange={(c) => toggleId('attachmentIds', doc.id, c === true)}
                    />
                    <span>
                      {doc.fileName} <span className="text-muted-foreground">({formatBytes(doc.fileSize)})</span>
                    </span>
                  </label>
                ))}
              </div>

              <div className="space-y-1">
                <p className="text-xs font-medium text-muted-foreground">{ui('Saved letters and forms')}</p>
                <p className="text-xs text-muted-foreground">{ui('Choose which to include. The whole chart is not added.')}</p>
                {(sources.letters ?? []).length === 0 && (sources.forms ?? []).length === 0 && (
                  <p className="text-xs text-muted-foreground pl-1">{ui('No saved letters or completed forms on this chart.')}</p>
                )}
                {(sources.letters ?? []).map(letter => <label key={letter.id} className="flex items-start gap-2 text-sm pl-1">
                  <Checkbox checked={(selection.letterIds ?? []).includes(letter.id)} onCheckedChange={checked => toggleId('letterIds', letter.id, checked === true)} />
                  <span>{letter.title}</span>
                </label>)}
                {(sources.forms ?? []).map(form => <label key={form.id} className="flex items-start gap-2 text-sm pl-1">
                  <Checkbox checked={(selection.completedFormIds ?? []).includes(form.id)} onCheckedChange={checked => toggleId('completedFormIds', form.id, checked === true)} />
                  <span>{form.title}</span>
                </label>)}
              </div>

              <Button type="button" variant="outline" size="sm" disabled={busy || selectionCount(selection) === 0} onClick={() => void build()}>
                {busy ? <Loader2 className="w-3 h-3 animate-spin mr-2" aria-hidden="true" /> : null}
                {ui('Build packet')}
              </Button>
              {selectionCount(selection) === 0 && (
                <p className="text-xs text-muted-foreground">{ui('Select at least one item to build a packet.')}</p>
              )}
            </div>
          )}

          {packet && (packet.status === 'queued' || packet.status === 'building') && (
            <div className="space-y-2">
              {!pollLost && (
                <p className="text-xs flex items-center gap-2" role="status">
                  <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
                  {packet.status === 'queued' ? ui('Queued to build in the background…') : ui('Building…')}
                </p>
              )}
              {pollLost && (
                <Button type="button" variant="outline" size="sm" onClick={checkAgain}>
                  {ui('Check again')}
                </Button>
              )}
            </div>
          )}

          {packet && packet.status === 'ready' && (
            <div className="space-y-2" data-testid="visit-packet-ready">
              <p className="text-xs" role="status">{ui('The packet is ready.')}</p>
              {packet.manifest?.draftIncluded && (
                <p role="alert" className="text-xs text-amber-700">
                  {ui('This note was not signed. The packet includes it marked as a draft — never as the signed record.')}
                </p>
              )}
              {packet.manifest && (
                <div className="text-xs space-y-1">
                  <p>
                    <span className="font-medium">{ui('Included')}: </span>
                    {packet.manifest.included.join(', ')}
                  </p>
                  {packet.manifest.excluded.length > 0 && (
                    <div>
                      <p className="font-medium">{ui('Not included')}</p>
                      <ul className="space-y-1" aria-label={ui('Not included')}>
                        {packet.manifest.excluded.map((entry, index) => (
                          <li key={`${entry.item}-${index}`}>{entry.item} — {exclusionReason(entry.reason, ui)}</li>
                        ))}
                      </ul>
                      <p className="text-muted-foreground">{ui('These were left out. The packet has not been downloaded.')}</p>
                    </div>
                  )}
                </div>
              )}
              <div className="flex flex-wrap gap-2">
                <Button type="button" variant="outline" size="sm" className="gap-2" onClick={() => void download()}>
                  <Download className="w-3.5 h-3.5" />
                  {ui('Download packet')}
                </Button>
                <Button type="button" variant="ghost" size="sm" onClick={() => void reset(false)}>
                  {ui('Build another packet')}
                </Button>
                <Button type="button" variant="ghost" size="sm" onClick={() => void reset(true)}>
                  {ui('Discard')}
                </Button>
              </div>
            </div>
          )}

          {packet && packet.status === 'failed' && (
            <div className="space-y-2" data-testid="visit-packet-failed">
              <p role="alert" className="text-xs text-destructive">{packet.failure ?? ui('The packet could not be built.')}</p>
              <div className="flex flex-wrap gap-2">
                {packet.canRetry && (
                  <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void retry()}>
                    {busy ? <Loader2 className="w-3 h-3 animate-spin mr-2" aria-hidden="true" /> : null}
                    {ui('Retry')}
                  </Button>
                )}
                <Button type="button" variant="ghost" size="sm" onClick={() => void reset(true)}>
                  {ui('Discard')}
                </Button>
              </div>
            </div>
          )}

          {packet && packet.status === 'expired' && (
            <div className="space-y-2">
              <p className="text-xs text-muted-foreground">{ui('This packet has expired.')}</p>
              <Button type="button" variant="ghost" size="sm" onClick={() => void reset(false)}>
                {ui('Build another packet')}
              </Button>
            </div>
          )}
          {/* One place for every message: a build that failed to start, a status
              check that gave up, a download that did not save. Each used to render
              only in the view that raised it, and several were raised from views
              that were not on screen. */}
          {message && <p role="alert" className="text-xs text-destructive">{message}</p>}
        </div>
      )}
    </div>
  );
}

function exclusionReason(reason: string, ui: Translate): string {
  switch (reason) {
    case 'not on this chart': return ui('not on this chart');
    case 'not a completed form': return ui('not a completed form');
    case 'not a letter': return ui('not a letter');
    case 'could not be rendered': return ui('could not be rendered');
    case 'the saved signature image could not be placed': return ui('the saved signature image could not be placed');
    default: return reason;
  }
}
