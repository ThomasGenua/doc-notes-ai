import { useMemo, useState, type ReactNode } from 'react';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { transcriptTrace } from '@/lib/transcriptTrace';

export function TranscriptTrace({
  current,
  transcript,
  original,
  listen,
}: {
  current: string;
  transcript: string;
  original: string;
  listen: (source: string, quote: string) => ReactNode;
}) {
  const ui = useUiTranslation();
  const result = useMemo(
    () => transcriptTrace(current, transcript, original),
    [current, transcript, original],
  );
  const [marks, setMarks] = useState<{ result: typeof result; ids: Set<number> } | null>(null);
  const ids = marks?.result === result ? marks.ids : new Set<number>();
  const ordered = [...result.lines].sort((a, b) => Number(a.literal) - Number(b.literal));
  return (
    <details className="rounded-md border p-3 text-sm">
      <summary className="cursor-pointer font-semibold">
        {ui('Sentence review')} · {ui('No exact match')} {result.unmatched} / {result.lines.length}
      </summary>
      <p className="my-2">{ui('Wording only. Check context, speaker, dose and negation before signing.')}</p>
      {result.partial && <p role="alert">{ui('Partial comparison. Review the full note and transcript.')}</p>}
      <p>
        {ui('Reviewed')} · {ids.size} / {result.lines.length}
      </p>
      <ol className="max-h-64 divide-y overflow-y-auto">
        {ordered.map((l) => (
          <li key={l.i} className="space-y-1 py-2">
            <p className="font-medium">
              {l.i + 1} · {l.literal ? ui('Exact wording') : ui('No exact match')}{' '}
              {l.original && <> · {ui('AI draft')}</>}
            </p>
            <p translate="no">{l.text}</p>
            {l.excerpt && (
              <>
                <p className="text-xs text-muted-foreground">
                  {l.literal ? ui('Transcript') : ui('Similar wording only')} · {l.position}
                </p>
                <blockquote className="border-l-2 pl-2" translate="no">
                  {l.excerpt}
                </blockquote>
                {listen(transcript, l.excerpt)}
              </>
            )}
            <label className="inline-flex items-center gap-2">
              <input
                type="checkbox"
                checked={ids.has(l.i)}
                onChange={() => {
                  const next = new Set(ids);
                  if (next.has(l.i)) next.delete(l.i);
                  else next.add(l.i);
                  setMarks({ result, ids: next });
                }}
              />
              {ui('Reviewed')}
            </label>
          </li>
        ))}
      </ol>
    </details>
  );
}
