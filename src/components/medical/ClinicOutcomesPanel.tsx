import { WeeklyPractice } from './WeeklyPractice';
import {LocationCapacity} from './LocationCapacity';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Activity, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { apiPost } from '@/lib/api/client';
import type { ClinicOutcomes, ClinicMetric } from '@/lib/api/database.types';
import { useUiTranslation } from '@/hooks/useUiTranslation';

import { isViewEnabled } from '@/lib/viewReadiness';
import { practiceValue as summary } from '@/lib/practiceValue';
import { isOntarioPractice } from '@/lib/provinces';
import { ClinicFinancePanel } from './ClinicFinancePanel';
import { PracticeValue } from './PracticeValue';

function exportSummary(rows: ClinicMetric[]) {
  const m = summary(rows);
  const content = [
    'as_of_utc,days,clinicians,signed,assisted,open_tasks_now,observed_minutes_saved,paired_assisted_samples,active_review_minutes,notes_timed,edited,edits_measured' +
      (rows[0]?.recovered == null ? '' : ',recovered_cad_cents,without_billing_decision'),
    [
      new Date().toISOString(),
      30,
      m.clinicians,
      m.signed,
      m.assisted,
      m.open,
      m.minutes,
      m.samples,
      m.review,
      m.measured,
      m.edited,
      m.editsMeasured,
      ...(rows[0]?.recovered == null ? [] : [m.recovered, m.unbilled ?? '']),
    ].join(','),
  ].join('\r\n');
  const url = URL.createObjectURL(new Blob([content], { type: 'text/csv' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = 'clinic-outcomes.csv';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export function ClinicOutcomesPanel({
  onNavigate,
}: { onNavigate?: (view: 'daily-schedule' | 'tasks' | 'notes') => void } = {}) {
  const ui = useUiTranslation();
  const [data, setData] = useState<ClinicOutcomes | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const status = useRef({ serial: 0, inFlight: false, report: false });
  const load = useCallback(async (action = 'alerts', body: object = {}) => {
    const active = status.current;
    if (active.inFlight && action === 'alerts') return;
    const id = ++active.serial;
    active.inFlight = true;
    if (action !== 'alerts') active.report = true;
    setBusy(true);
    try {
      const { data } = await apiPost<ClinicOutcomes>('/clinical/connected/clinic-outcomes/' + action, body);
      if (id !== active.serial) return;
      setData(data ?? null);
      setFailed(!data);
    } catch {
      if (id === active.serial) {
        setData(null);
        setFailed(true);
      }
    } finally {
      if (id === active.serial) {
        active.inFlight = false;
        setBusy(false);
      }
    }
  }, []);
  useEffect(() => {
    const active = status.current;
    void load();
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible' && !active.inFlight)
        void load(active.report ? 'list' : 'alerts');
    }, 300000);
    const refresh = () => {
      if (document.visibilityState === 'visible' && !active.inFlight)
        void load(active.report ? 'list' : 'alerts');
    };
    document.addEventListener('visibilitychange', refresh);
    return () => {
      ++active.serial;
      active.inFlight = false;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [load]);
  if (!failed && !data?.clinic) return null;
  const labels = {
    abnormal: ui('Abnormal results overdue or without a due date'),
    result: ui('Other overdue results'),
    referral: ui('Unanswered referrals'),
    expected: ui('Missing investigations'),
    task: ui('Overdue follow-ups'),
  };
  const huddle = data?.huddle;
  const mine = data?.metrics?.find((r) => r.mine);
  const showRecovery = mine?.recovered != null;
  const total = summary(data?.metrics ?? []);
  return (
    <section className="rounded-xl border bg-card p-4 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <Activity className="size-5 text-primary" />
        <h2 className="font-semibold">{ui('Coverage and clinic outcomes')}</h2>
        <Button className="ml-auto" size="sm" variant="outline" disabled={busy} onClick={() => load('list')}>
          <RefreshCw className="size-4" />
          {ui('Review clinic outcomes')}
        </Button>
      </div>
      {failed && <p role="alert">{ui('Could not verify coverage alerts. Check source queues directly.')}</p>}
      {!!data?.alerts?.length && (
        <div className="mt-3 rounded-lg border border-amber-500/40 p-3">
          {data.alerts.map((a) => (
            <div key={a.fingerprint} className="flex flex-wrap items-center gap-2 py-1">
              <strong>
                {a.count} · {labels[a.kind]}
              </strong>
              <span>
                {a.name} · {a.oldest}
              </span>
              <span className="ml-auto">
                {a.seen ? (
                  ui('Acknowledged')
                ) : a.mine ? (
                  a.covered ? (
                    ui('Escalated to backup')
                  ) : (
                    ui('No active clinical backup')
                  )
                ) : (
                  <Button
                    disabled={busy}
                    size="sm"
                    variant="outline"
                    onClick={() => load('acknowledge', { owner: a.owner, fingerprint: a.fingerprint })}
                  >
                    {ui('Acknowledge')}
                  </Button>
                )}
              </span>
            </div>
          ))}
          <p className="mt-2 text-xs text-muted-foreground">
            {ui(
              'Coordinate with the owner in team handoffs. Acknowledgement leaves the work open. Alerts refresh every five minutes while this dashboard is visible.',
            )}
          </p>
        </div>
      )}
      {data?.clinic && data.metrics && (
        <div className="mt-4 space-y-3">
          {huddle && (
            <section className="space-y-2 rounded-lg border p-3">
              <h3 className="font-semibold">
                {ui('Daily clinic huddle')} · {huddle.day}
              </h3>
              <p className="text-sm text-muted-foreground">
                {ui('Participating clinicians')} {huddle.clinicians} · {ui('Visits')} {huddle.visits}
              </p>
              {huddle.completed != null && (
                <p className="text-sm">
                  {ui('Previous 28 days')} · {ui('Completed')} {huddle.completed} · {ui('No-shows')}{' '}
                  {huddle.missed} · {ui('Cancelled')} {huddle.cancelled}
                </p>
              )}
              {huddle.lateCalls != null && (
                <p className="text-sm">
                  {ui('Clinic callbacks waiting over 24 hours')} · <b>{huddle.lateCalls}</b>
                </p>
              )}
              <ul className="space-y-1 text-sm">
                {(
                  [
                    [huddle.overdue, ui('Review overdue tasks')],
                    [huddle.overlaps, ui('Check upcoming schedule overlaps')],
                    [huddle.bookings, ui('Follow up on bookings due by today')],
                    [huddle.unsigned, ui('Review completed visits without signed notes')],
                    [huddle.unconfirmed, ui('Confirm upcoming visits')],
                  ] as const
                ).map(([count, label]) => (
                  <li key={label} className="flex items-center justify-between gap-2 border-b py-1">
                    <span>{label}</span>
                    <strong className={count ? 'text-foreground' : 'text-muted-foreground'}>{count}</strong>
                  </li>
                ))}
              </ul>
              {onNavigate && (
                <div className="flex flex-wrap gap-2">
                  {isViewEnabled('daily-schedule') && (
                    <Button size="sm" variant="outline" onClick={() => onNavigate('daily-schedule')}>
                      {ui('My schedule')}
                    </Button>
                  )}
                  {isViewEnabled('tasks') && (
                    <Button size="sm" variant="outline" onClick={() => onNavigate('tasks')}>
                      {ui('Open tasks')}
                    </Button>
                  )}
                  {isViewEnabled('notes') && (
                    <Button size="sm" variant="outline" onClick={() => onNavigate('notes')}>
                      {ui('Notes')}
                    </Button>
                  )}
                </div>
              )}
              <label className="flex items-start gap-2 text-sm">
                <input
                  type="checkbox"
                  className="mt-1"
                  disabled={busy}
                  checked={!!huddle.sharing}
                  onChange={(e) =>
                    void load('huddle-sharing', { practiceId: data.clinic!.id, enabled: e.target.checked })
                  }
                />
                {ui('Include my daily schedule, task and documentation counts in the clinic owner’s huddle')}
              </label>
            </section>
          )}
          <h3 className="font-semibold">
            {data.clinic.name} · {ui('Last 30 days')}
          </h3>
          <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {[
              [ui('Assisted / signed'), total.assisted + ' / ' + total.signed],
              [
                ui('Assisted share'),
                total.signed ? Math.round((100 * total.assisted) / total.signed) + '%' : '—',
              ],
              [
                ui('Clinicians using assistance'),
                data.metrics.filter((m) => m.assisted > 0).length + ' / ' + data.metrics.length,
              ],
              [
                ui('Review minutes per timed note'),
                total.measured ? (Number(total.review) / total.measured).toFixed(1) : '—',
              ],
              [ui('Open tasks'), total.open],
              [ui('Minutes saved'), total.minutes || '—'],
              ...(showRecovery ? [[ui('Recovered'), 'CAD ' + (total.recovered / 100).toFixed(2)]] : []),
            ].map(([title, n]) => (
              <div key={title} className="rounded-lg bg-muted/60 p-3">
                <dt className="text-xs text-muted-foreground">{title}</dt>
                <dd className="text-lg font-semibold tabular-nums">{n}</dd>
              </div>
            ))}
          </dl>
          <LocationCapacity key={'capacity-'+data.clinic.id}/>
          {data.personalWeeks && <WeeklyPractice weeks={data.personalWeeks}/>}
          <PracticeValue key={data.clinic.id} total={total} />
          {isOntarioPractice(data.clinic.country, data.clinic.subdivision) && (
            <ClinicFinancePanel key={data.clinic.id} practiceId={data.clinic.id} />
          )}
          <div className="overflow-auto">
            <table className="w-full text-left">
              <thead>
                <tr>
                  {[
                    ui('Clinician'),
                    ui('Assisted / signed'),
                    ui('Open tasks'),
                    ui('Minutes saved'),
                    ui('Observations'),
                    ...(showRecovery ? [ui('Recovered')] : []),
                  ].map((s) => (
                    <th key={s} className="pr-3">
                      {s}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.metrics.map((r, i) => (
                  <tr key={i} className="border-t">
                    <td className="py-2 pr-3">{r.name}</td>
                    <td>
                      {r.assisted} / {r.signed}
                    </td>
                    <td>{r.outstanding}</td>
                    <td>{r.saved ?? '—'}</td>
                    <td>{r.samples}</td>
                    {showRecovery && (
                      <td>
                        {'CAD ' + ((Number(r.recovered) + Number(r.localRecovery ?? 0)) / 100).toFixed(2)}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-xs text-muted-foreground">
            {ui(
              'Counts include signed visits with a saved AI draft, all tasks open now and receipts above baseline for reviews opened this period. Time compares completed note observations in the same live pilot. A dash means no comparison.',
            )}
          </p>
          {mine && (
            <label className="block">
              <input
                type="checkbox"
                disabled={busy}
                checked={mine.sharing}
                onChange={(e) => load('sharing', { practiceId: data.clinic?.id, enabled: e.target.checked })}
              />{' '}
              {ui(
                'Share my named 30-day totals across my workspace with this clinic’s owners and administrators.',
              )}
            </label>
          )}
          {data.clinic.role !== 'provider' && data.metrics.length >= 3 && (
            <Button size="sm" variant="outline" onClick={() => exportSummary(data.metrics!)}>
              {ui('Download aggregate clinic report')}
            </Button>
          )}
        </div>
      )}
    </section>
  );
}
