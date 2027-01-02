import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { directionLabels, reviewDirections, type DirectionChange } from '@/lib/medicationDirections';
import { REVIEW_SECTION_LABELS } from '@/lib/reviewBurden';
import { useWorkflowClient } from '@/lib/connectedWorkflows';
import type { DocumentationReport, DocumentationSample } from '@/lib/api/database.types';
import { MedicationDirectionReview } from './MedicationDirectionReview';
import { stamp, useReport } from './useClinicReport';
import { control, Metric, tiles } from './ReportPanel';

const rate = (count: number, n: number) => (n ? `${Math.round((100 * count) / n)}% (${count}/${n})` : '—');
export function DocumentationQuality() {
  const ui = useUiTranslation();
  const [days, setDays] = useState(30),
    [noteId, choose] = useState(''),
    [saved, notify] = useState(false);
  const { data, status, reload, busy } = useReport<DocumentationReport>('documentation/list', { days });
  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        <label>
          {ui('Days')}{' '}
          <select
            className={control}
            value={days}
            onChange={(e) => {
              choose('');
              notify(false);
              setDays(Number(e.target.value));
            }}
          >
            {[7, 30, 90].map((n) => (
              <option key={n}>{n}</option>
            ))}
          </select>
        </label>
        {status}
      </div>
      <p className="text-muted-foreground">
        {ui('Rates use reviewed drafts only. Wording differences require clinical review.')}
      </p>
      {saved && <p role="status">{ui('Review saved')}</p>}
      {data?.limited && <p>{ui('Showing the latest 250 signed drafts.')}</p>}
      {data?.groups.length === 0 && <p>{ui('No signed notes with AI drafts in this period.')}</p>}
      {data?.groups.map((group) => {
        const selected = group.samples.some((n) => n.id === noteId);
        return (
          <article className="space-y-3 border-t pt-3" key={group.template}>
            <h4 className="font-semibold" translate="no">
              {group.template || ui('No template')} · {group.samples.length}
            </h4>
            <div className={tiles}>
              <Metric label={ui('Edited drafts')} value={group.edited + ' / ' + group.samples.length} />
              <Metric
                label={ui('Median active review time')}
                value={
                  group.median === null
                    ? '—'
                    : `${Math.round(group.median / 1000)} ${ui('seconds')} (${group.timed})`
                }
              />
              <Metric label={ui('Medication wording flags')} value={group.flagged} />
              <Metric label={ui('Confirmed omissions')} value={rate(group.omissions, group.reviewed)} />
              <Metric
                label={ui('Incorrect medication directions')}
                value={rate(group.directions, group.reviewed)}
              />
            </div>
            {group.sectionSamples > 0 && (
              <p>
                {ui('Edited sections')} ·{' '}
                {group.sections
                  .map((n, i) => ui(REVIEW_SECTION_LABELS[1 << i]) + ' ' + n + '/' + group.sectionSamples)
                  .join(' · ')}
              </p>
            )}
            {Object.keys(group.fields).length > 0 && (
              <p>
                {Object.entries(group.fields)
                  .sort((a, b) => b[1] - a[1])
                  .map(([key, n]) => ui(directionLabels[key as DirectionChange]) + ' ' + n)
                  .join(' · ')}
              </p>
            )}
            <label className="block">
              {ui('Compare draft and signed note')}
              <select
                className={control + ' block w-full'}
                value={selected ? noteId : ''}
                disabled={busy}
                onChange={(e) => {
                  choose(e.target.value);
                  notify(false);
                }}
              >
                <option value="">{ui('Select')}</option>
                {group.samples.map((n, i) => (
                  <option key={n.id} value={n.id}>
                    {i + 1} · {stamp(n.signed)} · {n.reviewed ? ui('Reviewed') : ui('Awaiting review')}{' '}
                    {n.flagged ? ' · ' + ui('Medication wording flags') : ''}
                  </option>
                ))}
              </select>
            </label>
            {selected && (
              <Compare
                key={noteId}
                noteId={noteId}
                onSaved={() => {
                  choose('');
                  notify(true);
                  void reload();
                }}
              />
            )}
          </article>
        );
      })}
    </>
  );
}
function Compare({ noteId, onSaved }: { noteId: string; onSaved: () => void }) {
  const { data, status } = useReport<DocumentationSample>('documentation/read', { noteId });
  return (
    <>
      {status}
      {data && data.id === noteId && <Rate key={data.stamp + data.version} sample={data} onSaved={onSaved} />}
    </>
  );
}
function Rate({ sample, onSaved }: { sample: DocumentationSample; onSaved: () => void }) {
  const ui = useUiTranslation(),
    client = useWorkflowClient('rate-' + sample.id);
  const [answers, change] = useState({ omission: sample.omission, directions: sample.directions }),
    [confirmed, confirm] = useState(false);
  const ready = answers.omission !== null && answers.directions !== null;
  async function save() {
    if (!confirmed || !ready || client.busy) return;
    const result = await client.run<{ saved: true }>('documentation/rate', {
      noteId: sample.id,
      stamp: sample.stamp,
      version: sample.version,
      ...answers,
      confirmed,
    });
    if (result?.saved) onSaved();
  }
  return (
    <div className="space-y-3">
      <div className="grid gap-3 md:grid-cols-2">
        {(
          [
            ['original', ui('AI draft')],
            ['final', ui('Signed note')],
          ] as const
        ).map(([key, title]) => (
          <div className="min-w-0 rounded-md bg-muted/50 p-3" key={key}>
            <h5 className="font-medium">{title}</h5>
            <pre className="max-h-72 overflow-auto whitespace-pre-wrap font-sans" tabIndex={0} translate="no">
              {sample[key]}
            </pre>
          </div>
        ))}
      </div>
      <MedicationDirectionReview
        signedComparison
        rows={reviewDirections({ draft: sample.original, baseline: sample.final })}
      />
      <fieldset className="space-y-2" disabled={client.busy}>
        {(
          [
            ['omission', ui('Draft omitted a relevant detail')],
            ['directions', ui('Incorrect medication directions')],
          ] as const
        ).map(([key, title]) => (
          <label key={key} className="flex justify-between gap-2 items-center">
            {title}
            <select
              className={control}
              value={answers[key]?.toString() ?? ''}
              onChange={(e) => {
                change({ ...answers, [key]: e.target.value === '' ? null : e.target.value === 'true' });
                confirm(false);
              }}
            >
              <option value="">{ui('Select')}</option>
              <option value="true">{ui('Yes')}</option>
              <option value="false">{ui('No')}</option>
            </select>
          </label>
        ))}
        <label className="block">
          <input
            type="checkbox"
            disabled={!ready}
            checked={confirmed}
            onChange={(e) => confirm(e.target.checked)}
          />{' '}
          {ui('I compared the AI draft with the signed note.')}
        </label>
        <Button type="button" disabled={!ready || !confirmed} onClick={() => void save()}>
          {ui('Save review')}
        </Button>
      </fieldset>
      {client.busy && <p role="status">{ui('Working…')}</p>}
      {client.error && <p role="alert">{client.error}</p>}
    </div>
  );
}
