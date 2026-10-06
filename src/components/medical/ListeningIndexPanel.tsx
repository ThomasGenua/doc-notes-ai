import { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { apiDelete, apiGet, apiPost } from '@/lib/api/client';
import {
  estimateCopy,
  progressCopy,
  transcriptHash,
  type IndexEstimate,
  type ListeningIndex,
  type AudioSpeakerRole,
} from '@/lib/audioReviewIndex';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { AudioSpeakerReview } from './AudioSpeakerReview';

/**
 * Building, resuming, reusing and cancelling the recording listening index.
 *
 * The index is the server's (server/src/audio-index.ts); this panel is the
 * conversation with it. It asks for the estimate before offering the button,
 * so a clinician sees "N requests, M minutes, about $X" — or "no rate is
 * configured, so the cost is not shown; it is not free" — before anything
 * leaves the platform. It polls a build in progress, says where a build
 * resumed from, tells a cancel to the server (which aborts the transfer in
 * flight) rather than merely ignoring answers, and hands the completed index
 * up to the note screen, which decides per quote whether a link is honest.
 *
 * WHAT THE INDEX IS BOUND TO. The recording object and the SHA-256 of the
 * transcript as displayed. Edit the transcript by a character and the index
 * on screen no longer matches; the panel notices and offers to build the new
 * one, and the server keeps the old rows for the old version rather than
 * confusing the two.
 */

interface ListeningIndexPanelProps {
  noteId: string;
  audioPath: string | null | undefined;
  patientId: string | null | undefined;
  /** The patient has an active grant for AI processing of this encounter. */
  aiConsented: boolean;
  /** The transcript exactly as the source review displays it. */
  transcript: string;
  /** Receives the index whenever it changes, null when there is none to link from. */
  onIndex: (index: ListeningIndex | null) => void;
  onSeek?: (start: number, end: number) => void;
}

const POLL_MS = 1500;

export function ListeningIndexPanel({ noteId, audioPath, patientId, aiConsented, transcript, onIndex, onSeek }: ListeningIndexPanelProps) {
  const ui = useUiTranslation();
  const [hash, setHash] = useState<string | null>(null);
  const [estimate, setEstimate] = useState<IndexEstimate | null>(null);
  const [estimateFailed, setEstimateFailed] = useState<string | null>(null);
  const [index, setIndex] = useState<ListeningIndex | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  /** Bumped whenever the recording or transcript changes; a stale poll sees it and stops. */
  const epoch = useRef(0);
  const speakerMutation = useRef<{ signature: string; id: string } | null>(null);

  const publish = useCallback(
    (next: ListeningIndex | null) => {
      setIndex(next);
      if (next) setEstimate(previous => previous ? { ...previous, existing: next } : previous);
      onIndex(next && next.status === 'complete' ? next : null);
    },
    [onIndex],
  );

  // A new recording or transcript is a new index. Whatever was on screen is
  // for something else now, and the estimate is asked again — the server
  // knows whether a matching index already exists.
  useEffect(() => {
    const epochCounter = epoch;
    epochCounter.current++;
    publish(null);
    setEstimate(null);
    setEstimateFailed(null);
    setMessage(null);
    setBusy(false);
    setHash(null);
    if (!audioPath || !transcript.trim()) {
      setHash(null);
      return;
    }
    let cancelled = false;
    void transcriptHash(transcript).then((h) => {
      if (!cancelled) setHash(h);
    });
    return () => {
      cancelled = true;
      epochCounter.current++;
    };
  }, [audioPath, transcript, noteId, patientId, publish]);

  useEffect(() => {
    if (!hash || !audioPath) return;
    const mine = epoch.current;
    let cancelled = false;
    void apiGet<IndexEstimate>(`/audio-index/estimate?noteId=${encodeURIComponent(noteId)}&transcriptHash=${hash}`).then(({ data, error }) => {
      if (cancelled || epoch.current !== mine) return;
      if (error || !data) {
        setEstimateFailed(error?.message ?? ui('The estimate could not be read.'));
        return;
      }
      setEstimate(data);
      // A finished index for exactly this recording and transcript: use it,
      // no requests, no button.
      if (data.existing?.status === 'complete') publish({ ...data.existing, reused: true });
    });
    return () => { cancelled = true; };
  }, [hash, audioPath, noteId, publish, ui]);

  const poll = useCallback(
    async (id: string, mine: number, resumedFrom: number) => {
      for (;;) {
        await new Promise((r) => setTimeout(r, POLL_MS));
        if (epoch.current !== mine) return;
        const { data, error } = await apiGet<ListeningIndex>(`/audio-index/${id}`);
        if (epoch.current !== mine) return;
        if (error || !data) {
          setMessage(error?.message ?? ui('Lost track of the build. Reload the note to see its state.'));
          setBusy(false);
          return;
        }
        const next = { ...data, resumedFrom };
        publish(next);
        if (next.status !== 'building') {
          setBusy(false);
          if (next.status === 'failed') setMessage(next.failure ?? ui('The index could not be built.'));
          if (next.status === 'cancelled') setMessage(ui('Stopped. {done} of {total} segments are kept; building again resumes from there.', { done: next.completedSegments, total: next.totalSegments }));
          return;
        }
      }
    },
    [publish, ui],
  );

  const build = async () => {
    if (!hash || busy) return;
    const mine = epoch.current;
    setBusy(true);
    setMessage(null);
    const { data, error } = await apiPost<ListeningIndex>('/audio-index', { noteId, transcriptHash: hash, aiConsent: true });
    if (epoch.current !== mine) return;
    if (error || !data) {
      setBusy(false);
      setMessage(error?.message ?? ui('The index could not be started.'));
      return;
    }
    publish(data);
    if (data.status === 'complete') {
      setBusy(false);
      return;
    }
    void poll(data.id, mine, data.resumedFrom);
  };

  const cancel = async () => {
    if (!index) return;
    // Told to the server: the flag stops the next segment everywhere, and the
    // instance running the build aborts the request in flight. The poll
    // reports the resting state.
    await apiPost(`/audio-index/${index.id}/cancel`, {});
  };

  const discard = async () => {
    if (!index || busy) return;
    const mine = epoch.current;
    const { error } = await apiDelete(`/audio-index/${index.id}`);
    if (epoch.current !== mine) return;
    if (error) {
      setMessage(error.message);
      return;
    }
    publish(null);
    setEstimate((e) => (e ? { ...e, existing: null } : e));
    setMessage(ui('Index discarded. Building again starts from the beginning.'));
  };

  const assignSpeaker = async (speakerId: string, role: AudioSpeakerRole | null) => {
    await reviewSpeakers('assign', [speakerId], role);
  };

  const reviewSpeakers = async (action: 'assign' | 'link' | 'unlink' | 'undo', speakerIds: string[], role?: AudioSpeakerRole | null) => {
    if (!index || !aiConsented) return;
    const mine = epoch.current;
    const id = index.id;
    const body = { action, speakerIds, ...(role !== undefined ? { role } : {}), version: index.speakerVersion ?? 1 };
    const signature = JSON.stringify({ id, ...body });
    if (speakerMutation.current?.signature !== signature) speakerMutation.current = { signature, id: crypto.randomUUID() };
    const { data, error } = await apiPost<ListeningIndex>(`/audio-index/${id}/speaker-review`, { ...body, mutationId: speakerMutation.current.id });
    if (epoch.current !== mine) return;
    if (error || !data) { setMessage(error?.message ?? ui('Could not save speaker role.')); throw new Error('Speaker review was not confirmed'); }
    publish(data);
  };

  const reloadSpeakers = async () => {
    if (!index) return;
    const mine = epoch.current;
    const result = await apiGet<ListeningIndex>(`/audio-index/${index.id}`);
    if (mine !== epoch.current) return;
    if (result.data && !result.error) { publish(result.data); setMessage(null); }
    else setMessage(ui('Speaker change was not confirmed. Reload or retry before continuing.'));
  };

  if (!audioPath) return null;

  const ready = index?.status === 'complete';
  const canBuild = aiConsented && Boolean(patientId) && Boolean(hash) && Boolean(estimate) && !estimate?.exceedsLimit && !ready && !busy;
  const copy = estimate ? estimateCopy(estimate) : null;

  return (
    <div className="space-y-2" data-testid="listening-index">
      <p className="text-xs text-muted-foreground">
        {ui('Optional listening index: sends the recording to the configured AI service one minute at a time. Requires recorded consent. Your note and transcript are not changed. The index is kept for this recording and this version of the transcript, and is removed with the recording or if consent is withdrawn.')}
      </p>

      {estimateFailed && (
        <p role="alert" className="text-xs text-destructive">{estimateFailed}</p>
      )}
      {copy && !ready && (
        <p className="text-xs" data-testid="listening-index-estimate">
          {ui(copy.template, copy.params)}
          {estimate && !estimate.durationKnown && ` ${ui('The recording length is not recorded, so the count is a lower bound.')}`}
          {estimate?.exceedsLimit && ` ${ui('This recording is longer than the {minutes}-minute indexing limit. Use the full player.', { minutes: estimate.maxMinutes ?? 90 })}`}
        </p>
      )}

      {busy && index ? (
        <div className="flex flex-wrap items-center gap-2">
          <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
          <span role="status" className="text-xs">
            {ui(progressCopy(index).template, progressCopy(index).params)}
          </span>
          <Button type="button" variant="outline" size="sm" onClick={() => void cancel()}>
            {ui('Stop indexing')}
          </Button>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          {!ready && (
            <Button type="button" variant="outline" size="sm" disabled={!canBuild} onClick={() => void build()}>
              {index && index.completedSegments > 0 && index.status !== 'complete'
                ? ui('Resume listening index ({done} of {total} done)', { done: index.completedSegments, total: index.totalSegments })
                : ui('Build listening index')}
            </Button>
          )}
          {index && (
            <Button type="button" variant="ghost" size="sm" onClick={() => void discard()}>
              {ui('Discard index')}
            </Button>
          )}
        </div>
      )}

      {ready && (
        <p className="text-xs" data-testid="listening-index-ready">
          {index.reused
            ? ui('Listening index reused — no new requests. ')
            : ui('Listening index ready ({requests} request(s), {minutes} min of audio sent). ', {
                requests: index.requestsMade,
                minutes: Math.round((index.audioSecondsSent / 60) * 10) / 10,
              })}
          {index.timing === 'provider-segment'
            ? ui('The provider supplied timestamps, so a verified, uniquely matched quote links to the provider’s span within its minute.')
            : ui('Links identify one-minute recording segments, not sentence timestamps: this model supplies none. Verified, uniquely matched quotes in the source review can link to their minute.')}
        </p>
      )}

      {estimate && !ready && <p className="text-xs text-muted-foreground">{estimate.speakerCapability === 'audio-provider'
        ? ui('The configured review provider supports audio speaker separation. Roles still require your review.')
        : ui('The configured review provider does not supply audio speaker labels. Transcript-based labels remain inferred from wording.')}</p>}
      {ready && index && <><AudioSpeakerReview key={index.id} index={index} onAssign={assignSpeaker} onReview={reviewSpeakers} onSeek={onSeek} disabled={!aiConsented} />
        <Button type="button" size="sm" variant="ghost" onClick={() => void reloadSpeakers()}>{ui('Reload speaker review')}</Button></>}

      {message && (
        <p role="status" className="text-xs text-muted-foreground">{message}</p>
      )}

      {!aiConsented && (
        <p className="text-xs text-muted-foreground">{ui('Recorded AI consent for this patient is required before the recording can be indexed.')}</p>
      )}
    </div>
  );
}
