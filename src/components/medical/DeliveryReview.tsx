import { useEffect, useState } from 'react';
import { ChevronDown, Mail, MessageSquare } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { formatClinicTime } from '@/lib/clinicTime';
import { useWorkflowClient } from '@/lib/connectedWorkflows';
import type { ContactAttempt, DeliveryDecision, DeliveryPage } from '@/lib/api/database.types';

type Filter = 'recent' | 'open' | 'desk' | 'reviewed';
const date = (at: string) => formatClinicTime(new Date(at), 'yyyy-MM-dd HH:mm');
type Client = ReturnType<typeof useWorkflowClient>;

function Attempt({
  row,
  page,
  client,
  open,
  saved,
  expanded = false,
}: {
  row: ContactAttempt;
  page: DeliveryPage;
  client: Client;
  open?: (id: string) => void;
  saved: () => void;
  expanded?: boolean;
}) {
  const ui = useUiTranslation();
  const [editing, edit] = useState(expanded);
  const [decision, choose] = useState<DeliveryDecision | ''>('');
  const [due, plan] = useState('');
  const [confirmed, confirm] = useState(false);
  const [assignee, assign] = useState('');
  const [backup, cover] = useState('');
  const staff = (page.staff ?? []).filter((m) => !row.sourcePractice || m.practiceId === row.sourcePractice);
  const primary = staff.find((m) => m.token === assignee);
  const backups = staff.filter((m) => m.practiceId === primary?.practiceId && m.token !== assignee);
  const handoff = row.handoff;
  const staffOutcomes = {
    reached: ui('Patient reached'),
    no_answer: ui('No answer'),
    needs_clinician: ui('Needs clinician review'),
  };
  const labels = {
    delivered: ui('Delivered'),
    failed: ui('Failed'),
    bounced: ui('Bounced'),
    delayed: ui('Delayed'),
    unverified: ui('Unverified'),
    suppressed: ui('Suppressed'),
  };
  const outcomes = {
    retry: ui('Plan another attempt'),
    reached: ui('Patient reached'),
    unnecessary: ui('No further contact needed'),
    reopen: ui('Reopen'),
  };
  const kinds = {
    'visit-reminder': ui('Appointment reminder'),
    visit: ui('Appointment reminder'),
    opening: ui('Opening offer'),
    'portal-message': ui('Portal message'),
    'follow-up': ui('Follow-up'),
    followup: ui('Follow-up'),
  };
  const states: Record<string, string> = {
    reserved: ui('Unconfirmed · check with staff'),
    unknown: ui('Unknown'),
    accepted: row.channel === 'sms' ? ui('Accepted by carrier') : ui('Provider accepted the transmission'),
    acknowledged: ui('Acknowledged'),
    change: ui('Change requested'),
    callback: ui('Callback requested'),
    interested: ui('Interested'),
    declined: ui('Declined'),
    complete: ui('Completed'),
    stopped: ui('SMS stopped'),
  };
  const needsReview = row.delivery === 'failed' || row.delivery === 'bounced';
  const closed = needsReview && !row.due;
  const valid = confirmed && decision && (decision !== 'retry' || (due >= page.today && due <= page.latest));
  const Icon = row.channel === 'sms' ? MessageSquare : Mail;
  async function submit() {
    if (!valid || client.busy) return;
    const result = await client.run<{ saved: true }>('postvisit/delivery-review', {
      id: row.id,
      patientId: row.patientId,
      snapshot: row.snapshot,
      decision,
      confirmed,
      ...(decision === 'retry' ? { due } : {}),
      ...(decision === 'retry' && primary
        ? {
            assignment: {
              practiceId: primary.practiceId,
              primary: primary.token,
              ...(backup ? { backup } : {}),
            },
          }
        : {}),
    });
    if (result?.saved) saved();
    else confirm(false);
  }
  return (
    <article className="min-w-0 space-y-3 py-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0 space-y-1">
          <strong className="break-words" translate="no">
            {row.name}
          </strong>
          <p className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
            <Icon aria-hidden className="size-3.5" />
            {row.channel === 'sms' ? ui('Text message') : ui('Email')} · {kinds[row.kind]} · {date(row.at)}
            {states[row.state] && <span>· {states[row.state]}</span>}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className={needsReview && !closed ? 'font-medium text-destructive' : 'font-medium'}>
            {labels[row.delivery]}
          </span>
          {row.due && (
            <span className={row.overdue ? 'text-destructive font-semibold' : 'text-muted-foreground'}>
              {row.overdue ? ui('Overdue') : ui('Due')} {row.due}
            </span>
          )}
          {row.decision && (
            <span className="rounded bg-muted px-2 py-1 text-xs">{outcomes[row.decision]}</span>
          )}
          {open && (
            <Button type="button" size="sm" variant="link" onClick={() => open(row.patientId)}>
              {ui('Open chart')}
            </Button>
          )}
          {needsReview && !expanded && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              aria-expanded={editing}
              disabled={client.busy}
              onClick={() => {
                edit(!editing);
                choose('');
                confirm(false);
                plan('');
                assign('');
                cover('');
              }}
            >
              {ui('Review delivery')}
              <ChevronDown aria-hidden className="ml-1 size-3.5" />
            </Button>
          )}
        </div>
      </div>
      {handoff && (
        <div className="flex flex-wrap items-center gap-2 rounded-md border px-3 py-2 text-xs">
          <span translate="no" className="break-words">
            {handoff.practice}
          </span>
          {handoff.outcome ? (
            <>
              <strong>
                {ui('Needs clinician review')} · {staffOutcomes[handoff.outcome]}
              </strong>
              <span translate="no">
                {handoff.reporter} · {handoff.reportedAt && date(handoff.reportedAt)}
              </span>
            </>
          ) : handoff.active ? (
            <>
              <strong>{handoff.active === 'backup' ? ui('Backup staff') : ui('Assigned to')}</strong>
              <span translate="no">{handoff[handoff.active]}</span>
              {handoff.active === 'primary' && handoff.backup && (
                <span>
                  {ui('Backup staff')} · <span translate="no">{handoff.backup}</span>
                </span>
              )}
            </>
          ) : (
            <strong className="text-destructive">{ui('Staff unavailable. Reassign or review.')}</strong>
          )}
        </div>
      )}
      {editing && needsReview && (
        <fieldset disabled={client.busy} className="min-w-0 space-y-3 rounded-md bg-muted/50 p-3">
          {!!row.history.length && (
            <div>
              <p className="font-medium">
                {ui('Contact history')} · {row.history.length} / {row.revision}
              </p>
              <ol className="space-y-1 text-xs text-muted-foreground">
                {row.history.map((h) => (
                  <li key={h.revision}>
                    {date(h.at)} · {labels[h.delivery]} · {outcomes[h.decision]} {h.due}
                    {h.primary && (
                      <span translate="no">
                        {' '}
                        · {h.primary}
                        {h.backup && ' / ' + h.backup}
                      </span>
                    )}
                    {h.outcome && (
                      <span>
                        {' '}
                        · {staffOutcomes[h.outcome]} · <span translate="no">{h.reporter}</span>{' '}
                        {h.reportedAt && date(h.reportedAt)}
                      </span>
                    )}
                  </li>
                ))}
              </ol>
            </div>
          )}
          <p className="text-xs text-muted-foreground">
            {ui('Check consent before any contact. Saving records a review only. No message is sent.')}
          </p>
          <div className="flex flex-wrap items-end gap-3">
            <label className="grid max-w-full gap-1">
              {ui('Outcome')}
              <select
                value={decision}
                className="min-w-0 max-w-full rounded border bg-background p-2"
                onChange={(e) => {
                  choose(e.target.value as DeliveryDecision | '');
                  confirm(false);
                  plan('');
                  assign('');
                  cover('');
                }}
              >
                <option value="">—</option>
                {closed ? (
                  <option value="reopen">{outcomes.reopen}</option>
                ) : (
                  <>
                    <option value="retry">{outcomes.retry}</option>
                    <option value="reached">{outcomes.reached}</option>
                    <option value="unnecessary">{outcomes.unnecessary}</option>
                  </>
                )}
              </select>
            </label>
            {decision === 'retry' && (
              <label className="grid max-w-full gap-1">
                {ui('Next attempt')}
                <input
                  className="min-w-0 rounded border bg-background p-2"
                  type="date"
                  min={page.today}
                  max={page.latest}
                  value={due}
                  onChange={(e) => {
                    plan(e.target.value);
                    confirm(false);
                  }}
                />
              </label>
            )}
          </div>
          {decision === 'retry' && (staff.length > 0 || handoff) && (
            <div className="space-y-2">
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="grid min-w-0 gap-1">
                  {ui('Assigned to')}
                  <select
                    className="w-full min-w-0 rounded border bg-background p-2"
                    value={assignee}
                    onChange={(e) => {
                      assign(e.target.value);
                      cover('');
                      confirm(false);
                    }}
                  >
                    <option value="">{ui('Keep with me')}</option>
                    {staff.map((m) => (
                      <option key={m.token} value={m.token} translate="no">
                        {m.practice} · {m.name}
                      </option>
                    ))}
                  </select>
                </label>
                {backups.length > 0 && (
                  <label className="grid min-w-0 gap-1">
                    {ui('Backup staff')}
                    <select
                      className="w-full min-w-0 rounded border bg-background p-2"
                      value={backup}
                      onChange={(e) => {
                        cover(e.target.value);
                        confirm(false);
                      }}
                    >
                      <option value="">—</option>
                      {backups.map((m) => (
                        <option key={m.token} value={m.token} translate="no">
                          {m.name}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
              </div>
              {backup && (
                <p className="text-xs text-muted-foreground">
                  {ui('The backup takes over if overdue or the assignee loses access.')}
                </p>
              )}
              {!primary && handoff && (
                <p className="text-xs">{ui('Saving removes this assignment from the front desk.')}</p>
              )}
            </div>
          )}
          <label className="flex items-start gap-2">
            <input
              type="checkbox"
              className="mt-1"
              checked={confirmed}
              disabled={!decision}
              onChange={(e) => confirm(e.target.checked)}
            />
            {decision === 'retry' && primary
              ? ui('I verified the patient and authorize these staff to follow up.')
              : ui('I verified the patient and reviewed this attempt.')}
          </label>
          <Button type="button" size="sm" disabled={!valid} onClick={submit}>
            {ui('Save review')}
          </Button>
        </fieldset>
      )}
    </article>
  );
}

// The safety inbox opens the specific attempt even when it has left the 30-day log.
export function SafetyDelivery({ id, refresh }: { id: string; refresh: () => void }) {
  const ui = useUiTranslation();
  const client = useWorkflowClient('safety-delivery:' + id);
  const [page, set] = useState<DeliveryPage | null>(null);
  const row = page?.items[0];
  return (
    <div className="min-w-0 basis-full">
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={client.busy}
        aria-expanded={!!page}
        onClick={async () => {
          if (page) {
            set(null);
            return;
          }
          set(await client.run<DeliveryPage>('postvisit/delivery', { attemptId: id }));
        }}
      >
        {ui('Review delivery')}
      </Button>
      {client.error && <p role="alert">{client.error}</p>}
      {page &&
        (row?.id === id && row.due ? (
          <Attempt row={row} page={page} client={client} saved={refresh} expanded />
        ) : (
          <p role="status">{ui('Snapshot expired. Refresh before relying on it.')}</p>
        ))}
    </div>
  );
}

export function ContactLog({ open }: { open?: (id: string) => void }) {
  const ui = useUiTranslation();
  const [expanded, toggle] = useState(false);
  useEffect(() => {
    const hide = () => {
      if (document.hidden) toggle(false);
    };
    document.addEventListener('visibilitychange', hide);
    return () => document.removeEventListener('visibilitychange', hide);
  }, []);
  return (
    <section className="min-w-0 space-y-3 rounded-lg border p-3">
      <button
        type="button"
        className="flex w-full items-center justify-between gap-2 text-left font-medium"
        aria-expanded={expanded}
        onClick={() => toggle(!expanded)}
      >
        {ui('Email and SMS delivery')}
        <ChevronDown aria-hidden className={'size-4 shrink-0 ' + (expanded ? 'rotate-180' : '')} />
      </button>
      {expanded && <ContactRows open={open} />}
    </section>
  );
}
function ContactRows({ open }: { open?: (id: string) => void }) {
  const ui = useUiTranslation(),
    client = useWorkflowClient('contact-log');
  const [page, set] = useState<DeliveryPage | null>(null);
  const [filter, change] = useState<Filter>('recent');
  const [saved, acknowledge] = useState(false);
  const filters = {
    recent: ui('Last 30 days'),
    open: ui('Needs follow-up'),
    desk: ui('Front desk'),
    reviewed: ui('Reviewed'),
  };
  async function load(next: Filter, offset = 0, afterSave = false) {
    set(null);
    change(next);
    acknowledge(afterSave);
    set(await client.run<DeliveryPage>('postvisit/delivery', { filter: next, offset }));
  }
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        {(Object.keys(filters) as Filter[]).map((key) => (
          <Button
            key={key}
            type="button"
            size="sm"
            disabled={client.busy}
            variant={filter === key ? 'secondary' : 'outline'}
            aria-pressed={filter === key}
            onClick={() => load(key)}
          >
            {filters[key]}
            {page && key === 'open' ? ' · ' + page.pending : ''}
            {page && key === 'desk' ? ' · ' + (page.desk ?? 0) : ''}
          </Button>
        ))}
        <Button
          type="button"
          size="sm"
          variant="ghost"
          aria-label={ui('Refresh') + ' · ' + ui('Email and SMS delivery')}
          disabled={client.busy}
          onClick={() => load(filter)}
        >
          {ui('Refresh')}
        </Button>
      </div>
      {saved && <p role="status">{ui('Saved')}</p>}
      {client.error && <p role="alert">{client.error}</p>}
      {client.busy && !page && <p role="status">{ui('Loading…')}</p>}
      {page && (
        <>
          <div className="flex flex-wrap items-baseline justify-between gap-2 text-xs text-muted-foreground">
            <span>
              {filters[filter]} · {page.total}
            </span>
            <span className={page.overdue ? 'font-medium text-destructive' : ''}>
              {ui('Overdue')} · {page.overdue}
            </span>
          </div>
          {!page.items.length && <p>{ui('No matching items')}</p>}
          <div className="max-h-[60vh] divide-y overflow-auto">
            {page.items.map((r) => (
              <Attempt
                key={r.id}
                row={r}
                page={page}
                client={client}
                open={open}
                saved={() => load(filter, 0, true)}
              />
            ))}
          </div>
          {(page.offset > 0 || page.more) && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={client.busy || !page.offset}
                onClick={() => load(filter, Math.max(0, page.offset - 25))}
              >
                {ui('Previous')}
              </Button>
              <span>
                {page.offset + 1}–{page.offset + page.items.length} / {page.total}
              </span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={client.busy || !page.more}
                onClick={() => load(filter, page.offset + 25)}
              >
                {ui('Next')}
              </Button>
            </div>
          )}
        </>
      )}
    </>
  );
}
