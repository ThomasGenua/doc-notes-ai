import { useMemo, useState, type RefObject } from 'react';
import { BookmarkPlus, ChevronLeft, ChevronRight, Play } from 'lucide-react';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  markerLimit,
  playbackStart,
  selectionRange,
  transcriptMatches,
  type VisitMarker,
} from '@/lib/visitMarkers';

const time = (seconds: number) =>
  Math.floor(seconds / 60) + ':' + String(Math.floor(seconds % 60)).padStart(2, '0');
type Range = NonNullable<VisitMarker['range']>;
type Props = {
  text: string;
  raw: RefObject<HTMLTextAreaElement>;
  show: (span: Range) => void;
  audio?: { captureId?: string; durationSeconds: number } | null;
  player: RefObject<HTMLAudioElement>;
  live: VisitMarker['recording'];
  active: boolean;
  markers: VisitMarker[];
  change: (rows: VisitMarker[]) => void;
  disabled: boolean;
};

export function ScribeMoments({
  text,
  raw,
  show,
  audio,
  player,
  live,
  active,
  markers,
  change,
  disabled,
}: Props) {
  const ui = useUiTranslation();
  const [query, setQuery] = useState('');
  const [index, move] = useState(-1);
  const [message, alert] = useState('');
  const [kind, setKind] = useState<VisitMarker['kind']>('review');
  const [openOnly, filter] = useState(false);
  const matches = useMemo(() => transcriptMatches(text, query), [text, query]);
  const labels = {
    review: ui('Review'),
    medication: ui('Medication'),
    followup: ui('Follow-up'),
    question: ui('Question'),
  };
  const remaining = markers.filter((m) => !m.reviewed);
  const cursor = index < matches.length ? index : -1;
  if (!live && !text && !markers.length) return null;

  function find(direction: number) {
    if (!matches.length) return;
    const next =
      cursor === -1
        ? direction === 1
          ? 0
          : matches.length - 1
        : (cursor + matches.length + direction) % matches.length;
    move(next);
    show(matches[next]);
    alert('');
  }
  function add(recording: VisitMarker['recording'], range: Range | null) {
    if (markers.length >= markerLimit || (!recording && !range)) return;
    change([...markers, { id: crypto.randomUUID(), kind, range, recording, reviewed: false }]);
    filter(false);
    alert('');
  }
  function update(id: string, patch: Partial<VisitMarker>) {
    change(markers.map((m) => (m.id === id ? { ...m, ...patch } : m)));
    alert('');
  }
  function pin(id?: string) {
    const editor = raw.current;
    const range = editor && selectionRange(text, editor.selectionStart, editor.selectionEnd);
    if (!range) {
      alert(ui('Select up to 600 characters in the raw transcript.'));
      return;
    }
    if (id) update(id, { range, reviewed: false });
    else add(null, range);
  }
  async function play(marker: VisitMarker) {
    const start = playbackStart(marker, audio);
    const audioEl = player.current;
    if (start === null || !audioEl || active) return;
    try {
      audioEl.currentTime = start;
      await audioEl.play();
      alert('');
    } catch {
      alert(ui('Playback unavailable'));
    }
  }
  return (
    <fieldset className="space-y-2 rounded-lg border bg-card p-3 text-sm" disabled={disabled}>
      <div className="flex flex-wrap items-center gap-2">
        <strong className="mr-auto">
          {ui('Visit bookmarks')} · {remaining.length}/{markers.length}
        </strong>
        <select
          className="h-9 rounded-md border bg-background px-2"
          aria-label={ui('Bookmark type')}
          value={kind}
          onChange={(e) => setKind(e.target.value as VisitMarker['kind'])}
        >
          {Object.entries(labels).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
        {live && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={markers.length >= markerLimit}
            onClick={() => add(live, null)}
          >
            <BookmarkPlus className="size-4" />
            {ui('Mark this moment')} · {time(live.second)}
          </Button>
        )}
        {text && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={markers.length >= markerLimit}
            onClick={() => pin()}
          >
            {ui('Pin selection')}
          </Button>
        )}
      </div>
      {text && (
        <div className="flex flex-wrap items-center gap-1.5">
          <Input
            className="min-w-32 flex-1"
            aria-label={ui('Find in transcript')}
            placeholder={ui('Find in transcript')}
            type="search"
            maxLength={160}
            value={query}
            autoComplete="off"
            onChange={(e) => {
              setQuery(e.target.value);
              move(-1);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                find(e.shiftKey ? -1 : 1);
              }
            }}
          />
          {query.trim() && (
            <>
              <span className="text-xs tabular-nums" role="status">
                {cursor + 1} / {matches.length}
                {matches.length === 1000 ? '+' : ''}
              </span>
              <Button
                type="button"
                size="icon"
                variant="ghost"
                aria-label={ui('Previous')}
                disabled={!matches.length}
                onClick={() => find(-1)}
              >
                <ChevronLeft />
              </Button>
              <Button
                type="button"
                size="icon"
                variant="ghost"
                aria-label={ui('Next')}
                disabled={!matches.length}
                onClick={() => find(1)}
              >
                <ChevronRight />
              </Button>
            </>
          )}
        </div>
      )}
      {message && <p role="alert">{message}</p>}
      {!!markers.length && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
            <p>{ui('Bookmarks stay in this draft until you attach or discard it.')}</p>
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={openOnly} onChange={(e) => filter(e.target.checked)} />
              {ui('Needs review')}
            </label>
          </div>
          <ul className="max-h-64 divide-y overflow-auto">
            {(openOnly ? remaining : markers).map((m) => {
              const canPlay = playbackStart(m, audio) !== null;
              return (
                <li key={m.id} className="space-y-1 py-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <label className="mr-auto flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={m.reviewed}
                        onChange={(e) => update(m.id, { reviewed: e.target.checked })}
                      />
                      <span className={m.reviewed ? 'text-muted-foreground line-through' : 'font-medium'}>
                        {labels[m.kind]} {m.recording && '· ' + time(m.recording.second)}
                      </span>
                    </label>
                    {m.recording &&
                      !active &&
                      (canPlay ? (
                        <Button type="button" size="sm" variant="outline" onClick={() => play(m)}>
                          <Play className="size-3" />
                          {ui('Play from here')}
                        </Button>
                      ) : (
                        <span className="text-xs">{ui('Playback unavailable')}</span>
                      ))}
                    {text && (
                      <Button type="button" size="sm" variant="ghost" onClick={() => pin(m.id)}>
                        {ui('Link selection')}
                      </Button>
                    )}
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() => change(markers.filter((row) => row.id !== m.id))}
                    >
                      {ui('Remove')}
                    </Button>
                  </div>
                  {m.range ? (
                    <button
                      type="button"
                      className="line-clamp-3 w-full break-words border-l-2 border-primary pl-2 text-left text-xs hover:underline"
                      onClick={() => show(m.range!)}
                      translate="no"
                    >
                      {text.slice(m.range.start, m.range.end)}
                    </button>
                  ) : (
                    !m.recording && (
                      <span role="status" className="text-xs">
                        {ui('Text changed. Link the passage again.')}
                      </span>
                    )
                  )}
                </li>
              );
            })}
          </ul>
        </>
      )}
    </fieldset>
  );
}
