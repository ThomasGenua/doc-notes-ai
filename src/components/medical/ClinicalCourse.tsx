import { History } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import type { ChartCourse } from '@/lib/api/database.types';
import { stamp, useReport } from './useClinicReport';
import { Metric, ReportPanel, tiles } from './ReportPanel';

type Props = { patientId: string; onOpenNote?: (id: string) => void };
export function ClinicalCourse(props: Props) {
  const ui = useUiTranslation();
  return (
    <ReportPanel icon={History} title={ui('Patient course')}>
      <Course key={props.patientId} {...props} />
    </ReportPanel>
  );
}
function Course({ patientId, onOpenNote }: Props) {
  const ui = useUiTranslation();
  const { data, status } = useReport<ChartCourse>('chart-course/read', { patientId }, true);
  if (!data || data.patientId !== patientId) return status;
  const pending = data.items.filter((i) => i.pending),
    changes = data.items.filter((i) => !i.pending);
  return (
    <>
      <div className="flex items-center justify-between gap-3 flex-wrap">
        {status}
        <span className="text-xs text-muted-foreground">
          {ui('Updated')} · {stamp(data.at)}
        </span>
      </div>
      {data.partial && (
        <p className="rounded-md bg-warning/15 p-2">{ui('More records exist in the chart.')}</p>
      )}
      <div className={tiles}>
        <Metric label={ui('Unresolved problems')} value={data.problems.length} />
        <Metric label={ui('Pending')} value={pending.length} attention={pending.length > 0} />
        <Metric
          label={ui('Changes since last signed visit')}
          value={data.visits.length ? changes.length : '—'}
        />
      </div>
      {data.handouts.length > 0 && (
        <div className="rounded-lg border border-warning/50 bg-warning/5 p-3">
          <h4 className="font-semibold">{ui('Evidence updates')}</h4>
          {data.handouts.map((h) => (
            <p key={h.instructionId + h.notice + h.pmid}>
              {h.title} · {h.released ? ui('Released') : ui('Draft')} · {h.protocol} · {ui('PMID')} {h.pmid}
            </p>
          ))}
        </div>
      )}
      {data.problems.length > 0 && (
        <ul className="flex flex-wrap gap-2">
          {data.problems.map((p) => (
            <li className="rounded-md border px-2 py-1" key={p.id} translate="no">
              {[p.label, p.status, p.onset].filter(Boolean).join(' · ')}
            </li>
          ))}
        </ul>
      )}
      {(
        [
          [ui('Pending'), pending],
          [ui('Changes since last signed visit'), changes],
        ] as const
      ).map(
        ([title, items]) =>
          items.length > 0 && (
            <section key={title}>
              <h4 className="font-semibold">{title}</h4>
              <ul className="divide-y">
                {items.map((i) => (
                  <li key={i.kind + i.id} className="py-2">
                    <div className="flex flex-wrap justify-between gap-2">
                      <strong translate="no">{i.label}</strong>
                      <span className="text-muted-foreground">
                        {stamp(i.at)} {i.due && ' · ' + ui('Due') + ' ' + i.due}
                      </span>
                    </div>
                    <p translate="no" className="whitespace-pre-wrap">
                      {i.detail}
                    </p>
                    {i.noteId && onOpenNote && (
                      <Button type="button" size="sm" variant="outline" onClick={() => onOpenNote(i.noteId!)}>
                        {ui('Open note')}
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          ),
      )}
      <h4 className="font-semibold">{ui('Treatment response')}</h4>
      {!data.treatments.length && <p>{ui('Not recorded')}</p>}
      {data.treatments.map(({ id, course, due, state }) => (
        <article key={id} className="rounded-lg border p-3 space-y-2">
          <div className="flex flex-wrap justify-between gap-2">
            <strong translate="no">{course?.change}</strong>
            <span>
              {state === 'open' ? ui('Open') : ui('Closed')} {due && ' · ' + ui('Due') + ' ' + due}
            </span>
          </div>
          {course ? (
            <div translate="no" className="space-y-1">
              <p>{course.start}</p>
              {course.observations.map((o) => (
                <p key={o.id}>
                  {[o.on, o.label, [o.value, o.unit].filter(Boolean).join(' '), o.reporter, o.interpretation]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
              ))}
              <p className="font-medium">{course.conclusion}</p>
              <p>{course.missing}</p>
            </div>
          ) : (
            <p>{ui('Check the original review. Its sources changed or are unavailable.')}</p>
          )}
        </article>
      ))}
      <h4 className="font-semibold">{ui('Recent signed visits')}</h4>
      {!data.visits.length && <p>{ui('No signed visits')}</p>}
      {data.visits.map((v) => (
        <article key={v.id} className="space-y-1 border-l-2 border-primary pl-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <b translate="no">
              {stamp(v.at)} · {v.label}
            </b>
            {onOpenNote && (
              <Button type="button" variant="outline" size="sm" onClick={() => onOpenNote(v.id)}>
                {ui('Open note')}
              </Button>
            )}
          </div>
          {v.diagnosis && <p translate="no">{v.diagnosis}</p>}
          {v.plan && (
            <p className="whitespace-pre-wrap" translate="no">
              {v.plan}
            </p>
          )}
          {v.due && (
            <p>
              {ui('Follow-up due')} · {v.due}
            </p>
          )}
        </article>
      ))}
    </>
  );
}
