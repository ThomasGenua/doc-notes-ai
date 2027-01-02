import { useState } from 'react';
import { BookOpenCheck, ChartNoAxesCombined, ShieldCheck, Users } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import type {
  CentreOverview,
  ClinicCapacity,
  ReadinessChecks,
  EvidenceImpact,
  ReportScope,
} from '@/lib/api/database.types';
import { centrePath, stamp, useReport } from './useClinicReport';
import { control, Metric, ReportPanel, tiles } from './ReportPanel';
import { TeamHandoffPanel } from './TeamHandoffPanel';
import { DocumentationQuality } from './DocumentationQuality';

type Links = { onOpenPatient?: (id: string) => void; onResearch?: () => void };
export function ClinicCentre(links: Links) {
  const ui = useUiTranslation();
  return (
    <ReportPanel title={ui('Clinic reviews')} icon={ChartNoAxesCombined}>
      <ReportPanel title={ui('Documentation quality')} icon={ChartNoAxesCombined}>
        <DocumentationQuality />
      </ReportPanel>
      <ReportPanel title={ui('Evidence updates')} icon={BookOpenCheck}>
        <Impact {...links} />
      </ReportPanel>
      <ClinicReports />
    </ReportPanel>
  );
}
function ClinicReports() {
  const ui = useUiTranslation(),
    { data, busy, submit, status } = useReport<CentreOverview>(centrePath('overview'), {});
  function share(scope: ReportScope, enabled: boolean) {
    if (data && !busy)
      void submit(centrePath('sharing'), { practiceId: data.clinic.id, scope, enabled }, true);
  }
  return (
    <section className="space-y-3">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <h3 className="font-semibold" translate="no">
          {data?.clinic.name}
        </h3>
        {status}
      </div>
      {data && (
        <>
          {data.clinic.role !== 'owner' && (
            <fieldset className="space-y-2 rounded-lg bg-muted/50 p-3" disabled={busy}>
              {(['capacity', 'weekly'] as const).map((scope) =>
                scope === 'weekly' && !data.ontario && !data.shared.includes(scope) ? null : (
                  <label key={scope} className="block">
                    <input
                      type="checkbox"
                      checked={data.shared.includes(scope)}
                      onChange={(e) => share(scope, e.target.checked)}
                    />{' '}
                    {scope === 'capacity'
                      ? ui('Share my name and workload counts with the clinic owner')
                      : ui('Share my weekly billing totals with the clinic owner')}
                  </label>
                ),
              )}
            </fieldset>
          )}
          <ReportPanel title={ui('Team workload')} icon={Users}>
            <Workload key={data.clinic.id} overview={data} />
          </ReportPanel>
          {data.manager && (
            <ReportPanel title={ui('Production readiness')} icon={ShieldCheck}>
              <Readiness key={data.clinic.id} overview={data} />
            </ReportPanel>
          )}
        </>
      )}
    </section>
  );
}
function Workload({ overview }: { overview: CentreOverview }) {
  const ui = useUiTranslation(),
    { data, status } = useReport<ClinicCapacity>(centrePath('capacity'), { practiceId: overview.clinic.id });
  const [limit, setLimit] = useState('20'),
    [selected, setSelected] = useState('');
  const task = data?.tasks.find((t) => t.id === selected);
  return (
    <>
      {status}
      {data && (
        <>
          {overview.clinic.role === 'owner' && (
            <p className="text-muted-foreground">
              {ui('Includes your records and clinicians who opted in.')}
            </p>
          )}
          <label>
            {ui('Flag at this many open tasks')}{' '}
            <input
              className={control + ' w-24'}
              value={limit}
              onChange={(e) => setLimit(e.target.value)}
              type="number"
              min="1"
              max="9999"
            />
          </label>
          {data.counts.map((c, i) => {
            const high = Number(limit) >= 1 && Number(limit) <= c.open;
            return (
              <article className="space-y-2" key={i}>
                <h4 className="font-semibold">
                  <span translate="no">{c.name}</span> {c.mine && ui('You')}{' '}
                  {high && (
                    <span className="ml-1 rounded-md bg-warning/15 px-2 py-1 text-xs">
                      {ui('High workload')}
                    </span>
                  )}
                </h4>
                <div className={tiles}>
                  <Metric label={ui('Open tasks')} value={c.open} attention={high} />
                  <Metric label={ui('Overdue')} value={c.late} attention={c.late > 0} />
                  <Metric label={ui('Over 7 days old')} value={c.aging} />
                  <Metric label={ui('Overdue results')} value={c.followups} attention={c.followups > 0} />
                  <Metric label={ui('Incoming handoffs')} value={c.incoming} />
                  <Metric
                    label={ui('Unacknowledged after 24 hours')}
                    value={c.waiting}
                    attention={c.waiting > 0}
                  />
                  <Metric label={ui('Needs attention')} value={c.flagged} attention={c.flagged > 0} />
                </div>
              </article>
            );
          })}
          {!!data.tasks.length && (
            <label className="block">
              {ui('Hand off one of my tasks')}
              <select
                className={control + ' block w-full'}
                value={task?.id ?? ''}
                onChange={(e) => setSelected(e.target.value)}
              >
                <option value="">{ui('Choose a task')}</option>
                {data.tasks.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.title} · {t.age} {ui('days')} · {t.due ?? ui('No due date')}{' '}
                    {t.handoffId ? ' · ' + ui('Handoff') : ''}
                  </option>
                ))}
              </select>
            </label>
          )}
          {data.limited && <p>{ui('Showing the first 30 tasks by due date.')}</p>}
          {task && (
            <TeamHandoffPanel
              key={task.id}
              initialTaskId={task.id}
              initialHandoffId={task.handoffId ?? undefined}
            />
          )}
        </>
      )}
    </>
  );
}
function Readiness({ overview }: { overview: CentreOverview }) {
  const ui = useUiTranslation(),
    { data, status } = useReport<ReadinessChecks>(centrePath('checks'), { practiceId: overview.clinic.id });
  const checks: [string, boolean, string?][] = data
    ? [
        [
          ui('Practice region'),
          data.jurisdiction,
          [overview.clinic.country, overview.clinic.subdivision].filter(Boolean).join(' · '),
        ],
        [ui('Storage region setting'), data.storageRegion],
        [ui('Scheduler enabled'), data.scheduler, data.timeZone],
        [ui('Encrypted backup settings'), data.backupConfigured],
        [
          ui('Successful backup within 24 hours'),
          data.backup,
          data.backupAt ? stamp(data.backupAt) : undefined,
        ],
        [
          ui('Successful restore drill within 30 days'),
          data.restore,
          data.restoreAt ? stamp(data.restoreAt) : undefined,
        ],
      ]
    : [];
  if (data?.routing != null) checks.push([ui('US model routing'), data.routing]);
  if (data?.oscar)
    checks.push([ui('Live OSCAR connections'), data.live === data.oscar, data.live + ' / ' + data.oscar]);
  return (
    <>
      {status}
      {data && (
        <>
          <p className="text-muted-foreground">
            {ui('Settings and latest job runs only. Verify the deployment before onboarding.')}
          </p>
          <ul className="divide-y">
            {checks.map(([label, ok, detail]) => (
              <li key={label} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span>
                  {label}
                  {detail && <span className="block text-xs text-muted-foreground">{detail}</span>}
                </span>
                <strong className={ok ? 'text-primary' : 'bg-warning/15 rounded px-2 py-1'}>
                  {ok ? ui('Passed') : ui('Needs review')}
                </strong>
              </li>
            ))}
          </ul>
          {data.ontario && <p>{ui('HYPE live filing is disabled.')}</p>}
        </>
      )}
    </>
  );
}
function Impact({ onOpenPatient, onResearch }: Links) {
  const ui = useUiTranslation(),
    { data, status } = useReport<EvidenceImpact>('evidence-impact/read', {});
  return (
    <>
      {status}
      {data && (
        <>
          <p className="text-muted-foreground">
            {ui('Open protocol alerts and explicit PubMed citations. Review affected content before reuse.')}
          </p>
          <div className={tiles}>
            <Metric label={ui('Protocols')} value={data.protocols.length} />
            <Metric label={ui('Templates')} value={data.templates.length} />
            <Metric label={ui('Patient instructions')} value={data.handouts.length} />
          </div>
          {data.limited && <p>{ui('More records exist in the chart.')}</p>}
          <ul className="max-h-96 divide-y overflow-auto">
            {data.protocols.map((p) => (
              <li className="py-2" key={p.id + p.pmid}>
                {ui('Protocol')} · <b translate="no">{p.protocol}</b> · {ui('Version')} {p.version} ·{' '}
                {ui('PMID')} {p.pmid} · {stamp(p.detected)}
              </li>
            ))}
            {data.templates.map((t) => (
              <li className="py-2" key={t.id + t.notice + t.pmid}>
                {ui('Template')} · <b translate="no">{t.name}</b> · {t.protocol} · {ui('PMID')} {t.pmid}
              </li>
            ))}
            {data.handouts.map((h) => (
              <li
                className="flex flex-wrap items-center justify-between gap-2 py-2"
                key={h.instructionId + h.notice + h.pmid}
              >
                <span>
                  <b translate="no">
                    {h.patient} · {h.title}
                  </b>{' '}
                  · {h.released ? ui('Released') : ui('Draft')} · {h.protocol} · {ui('PMID')} {h.pmid}
                </span>
                {onOpenPatient && (
                  <Button
                    variant="outline"
                    size="sm"
                    type="button"
                    onClick={() => onOpenPatient(h.patientId)}
                  >
                    {ui('Open chart')}
                  </Button>
                )}
              </li>
            ))}
          </ul>
          {onResearch && (
            <Button type="button" variant="outline" onClick={() => onResearch()}>
              {ui('Open research')}
            </Button>
          )}
        </>
      )}
    </>
  );
}
