import { useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { useWorkflowClient } from '@/lib/connectedWorkflows';
import { formatClinicTime } from '@/lib/clinicTime';
import type { ChartReview, SupportingSources } from '@/lib/api/database.types';

type Passage = { note: string; quote: string; topic: string };
const date = (at: string) => formatClinicTime(new Date(at), 'yyyy-MM-dd HH:mm');
const field = 'w-full rounded border bg-background p-2';

function Source({
  text,
  at,
  onAdd,
  disabled,
}: {
  text: string;
  at: string;
  onAdd: (quote: string) => void;
  disabled: boolean;
}) {
  const ui = useUiTranslation();
  const source = useRef<HTMLTextAreaElement>(null);
  const [selection, setSelection] = useState('');
  return (
    <section className="space-y-1">
      <label>
        {date(at)}
        <textarea
          className={field}
          dir="auto"
          rows={7}
          translate="no"
          spellCheck={false}
          readOnly
          ref={source}
          value={text}
          onSelect={(e) => {
            const el = e.currentTarget;
            setSelection(el.value.slice(el.selectionStart, el.selectionEnd).trim());
          }}
        />
      </label>
      <Button
        variant="outline"
        type="button"
        size="sm"
        disabled={disabled || selection.length < 5 || selection.length > 1800}
        onClick={() => {
          onAdd(selection);
          setSelection('');
          source.current?.setSelectionRange(0, 0);
        }}
      >
        {ui('Add selected passage')} · {selection.length}/1800
      </Button>
    </section>
  );
}

type Props = { patientId: string; visits: ChartReview['visits'] };
export function SupportingPacket(props: Props) {
  const ui = useUiTranslation();
  const [open, show] = useState(false);
  return (
    <details
      className="rounded border p-3"
      onToggle={(e) => {
        if (e.target === e.currentTarget) show(e.currentTarget.open);
      }}
    >
      <summary className="cursor-pointer font-medium">{ui('Insurance and disability paperwork')}</summary>
      {open && <PacketForm key={props.patientId} {...props} />}
    </details>
  );
}
function PacketForm({ patientId, visits }: Props) {
  const ui = useUiTranslation(),
    client = useWorkflowClient(patientId);
  const [purpose, choose] = useState(''),
    [notes, select] = useState<string[]>([]);
  const [data, set] = useState<SupportingSources | null>(null),
    [passages, edit] = useState<Passage[]>([]);
  const [confirmed, confirm] = useState(false),
    [topic, change] = useState('');
  const topics: Record<string, string> = {
    onset: ui('Onset'),
    limitations: ui('Functional limitations'),
    treatment: ui('Treatment'),
    followup: ui('Follow-up'),
  };
  function clear() {
    client.invalidate();
    set(null);
    edit([]);
    confirm(false);
    change('');
    client.setError('');
  }
  const request = { patientId, purpose, notes };
  async function download() {
    if (!confirmed || !data || !passages.length) return;
    const result = await client.run('continuity/packet-export', {
      ...request,
      stamp: data.stamp,
      confirmed,
      passages,
    });
    if (!result) return;
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(result, null, 2)], { type: 'application/json' }),
    );
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'supporting-excerpts.json';
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    clear();
    select([]);
    choose('');
  }
  return (
    <>
      <fieldset className="mt-2 space-y-2" disabled={client.busy}>
        <select
          className={field}
          value={purpose}
          aria-label={ui('Purpose')}
          onChange={(e) => {
            clear();
            choose(e.target.value);
          }}
        >
          <option value="">{ui('Purpose')}</option>
          <option value="insurance">{ui('Insurance')}</option>
          <option value="disability">{ui('Disability')}</option>
        </select>
        <div className="max-h-44 divide-y overflow-auto">
          {visits.map((v) => (
            <label className="block py-1" key={v.id}>
              <input
                type="checkbox"
                checked={notes.includes(v.id)}
                disabled={notes.length >= 8 && !notes.includes(v.id)}
                onChange={(e) => {
                  clear();
                  select(e.target.checked ? [...notes, v.id] : notes.filter((n) => n !== v.id));
                }}
              />{' '}
              {date(v.at)} · {v.label || v.diagnosis || '—'} · {ui('Addenda')} {v.addenda}
            </label>
          ))}
        </div>
        <Button
          size="sm"
          type="button"
          variant="outline"
          disabled={!purpose || !notes.length}
          onClick={async () => {
            clear();
            set(await client.run<SupportingSources>('continuity/packet-sources', request));
          }}
        >
          {ui('Review sources')} · {notes.length}/8
        </Button>
        {data && (
          <>
            <p>
              {ui(
                'Choose a topic and highlight an exact passage of 5 to 1,800 characters. Check all addenda.',
              )}
            </p>
            <select
              className={field}
              value={topic}
              aria-label={ui('Topic')}
              onChange={(e) => change(e.target.value)}
            >
              <option value="">{ui('Topic')}</option>
              {Object.entries(topics).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
            <div className="max-h-96 space-y-3 overflow-auto">
              {data.notes.map((n) => (
                <div key={n.id} className="rounded bg-muted/50 p-2">
                  {[n, ...n.additions].map((s, i) => (
                    <div key={i}>
                      <strong>{i ? ui('Addendum') : ui('Signed note')}</strong>
                      <Source
                        text={s.body}
                        at={s.at}
                        disabled={!topic || passages.length >= 24}
                        onAdd={(quote) => {
                          if (
                            !passages.some((p) => p.note === n.id && p.quote === quote && p.topic === topic)
                          ) {
                            edit([...passages, { quote, note: n.id, topic }]);
                            confirm(false);
                          }
                        }}
                      />
                    </div>
                  ))}
                </div>
              ))}
            </div>
            <h5 className="font-semibold">
              {ui('Selected passages')} · {passages.length}/24
            </h5>
            {passages.map((p, i) => (
              <div key={i}>
                <strong>
                  {topics[p.topic]} · {date(data.notes.find((n) => n.id === p.note)!.at)}
                </strong>
                <blockquote className="whitespace-pre-wrap break-words" translate="no">
                  {p.quote}
                </blockquote>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    edit(passages.filter((_, j) => j !== i));
                    confirm(false);
                  }}
                >
                  {ui('Remove')}
                </Button>
              </div>
            ))}
            {passages.length > 0 && (
              <>
                <label className="block">
                  <input type="checkbox" checked={confirmed} onChange={(e) => confirm(e.target.checked)} />{' '}
                  {ui(
                    'I verified consent, accuracy and minimum disclosure. I will secure the downloaded file.',
                  )}
                </label>
                <Button size="sm" type="button" disabled={!confirmed} onClick={download}>
                  {ui('Download excerpts (JSON)')}
                </Button>
              </>
            )}
          </>
        )}
      </fieldset>
      {client.busy && <p role="status">{ui('Loading…')}</p>}
      {client.error && <p role="alert">{client.error}</p>}
    </>
  );
}
