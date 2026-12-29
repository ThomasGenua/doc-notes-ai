import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { useWorkflowClient } from '@/lib/connectedWorkflows';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { formatClinicTime } from '@/lib/clinicTime';
import type { VisitCheck, ContactAttempt, CheckRecipient } from '@/lib/api/database.types';
const date = (at: string) => formatClinicTime(new Date(at), 'yyyy-MM-dd HH:mm');
type List<T> = { items: T[]; more: boolean };

export function Questionnaire({ patientId, noteId }: { patientId: string; noteId: string }) {
  const ui = useUiTranslation(),
    client = useWorkflowClient(noteId);
  const [review, set] = useState<CheckRecipient | null>(null),
    [questions, write] = useState(''),
    [delay, after] = useState(1),
    [wait, days] = useState(3),
    [confirmed, approve] = useState(false),
    [saved, done] = useState(false);
  const target = { patientId, noteId };
  if (saved) return <p role="status">{ui('Scheduled · track in clinical inbox')}</p>;
  return (
    <fieldset className={review ? 'w-full space-y-2 rounded border p-3' : ''} disabled={client.busy}>
      <Button
        size="sm"
        variant="outline"
        type="button"
        onClick={async () => {
          approve(false);
          set(review ? null : await client.run<CheckRecipient>('postvisit/preview', target));
        }}
      >
        {review ? ui('Cancel') : ui('Schedule questionnaire')}
      </Button>
      {review && (
        <>
          <p>
            {review.patient.first_name} {review.patient.last_name} · {review.patient.date_of_birth}
          </p>
          {!review.accounts.length ? (
            <p>{ui('No active portal account')}</p>
          ) : (
            <>
              {review.accounts.map((a) => (
                <p key={a.id}>{a.email}</p>
              ))}
              <div className="grid gap-2" onChange={() => approve(false)}>
                <label>
                  {ui('Send in days')}
                  <input
                    className="ml-2 w-16 rounded border bg-background p-1"
                    type="number"
                    min={1}
                    max={30}
                    value={delay}
                    onChange={(e) => after(Number(e.target.value))}
                  />
                </label>
                <label>
                  {ui('Flag missing reply after days')}
                  <input
                    className="ml-2 w-16 rounded border bg-background p-1"
                    type="number"
                    min={1}
                    max={30}
                    value={wait}
                    onChange={(e) => days(Number(e.target.value))}
                  />
                </label>
                <label>
                  {review.subject}
                  <textarea
                    className="block w-full rounded border bg-background p-2"
                    rows={4}
                    maxLength={1800}
                    value={questions}
                    onChange={(e) => write(e.target.value)}
                  />
                </label>
                <p>{review.footer}</p>
              </div>
              <label className="block">
                <input type="checkbox" checked={confirmed} onChange={(e) => approve(e.target.checked)} />{' '}
                {ui('I verified consent, recipients, timing and the full questionnaire.')}
              </label>
              <Button
                type="button"
                disabled={
                  !confirmed ||
                  questions.trim().length < 10 ||
                  ![delay, wait].every((n) => Number.isInteger(n) && n >= 1 && n <= 30)
                }
                onClick={async () => {
                  if (
                    await client.run('postvisit/approve', {
                      ...target,
                      questions,
                      delay,
                      wait,
                      snapshot: review.snapshot,
                      confirmed,
                    })
                  )
                    done(true);
                }}
              >
                {ui('Approve and schedule')}
              </Button>
            </>
          )}
        </>
      )}
      {client.error && <p role="alert">{client.error}</p>}
    </fieldset>
  );
}

export function Responses({
  checks,
  reload,
  open,
}: {
  checks?: List<VisitCheck>;
  reload: () => void;
  open?: (id: string) => void;
}) {
  const ui = useUiTranslation(),
    client = useWorkflowClient('checks');
  if (!checks?.items.length) return null;
  return (
    <section className="max-h-96 space-y-2 overflow-auto rounded-lg border p-3">
      <strong>
        {ui('Post-visit questionnaires')} · {checks.items.length}
        {checks.more ? ' +' : ''}
      </strong>
      <p className="text-xs">
        {ui('Review every response. Flags use message priority and selected English words.')}
      </p>
      {checks.items.map((c) => (
        <details key={c.id} className="border-t py-2">
          <summary className="cursor-pointer">
            <strong className={c.urgent || c.overdue || c.state === 'blocked' ? 'text-destructive' : ''}>
              {c.name}
            </strong>{' '}
            ·{' '}
            {c.urgent
              ? ui('Flagged')
              : c.replyId
                ? ui('Reply received')
                : c.overdue
                  ? ui('Overdue')
                  : c.state === 'blocked'
                    ? ui('Blocked')
                    : c.state === 'pending'
                      ? ui('Scheduled')
                      : ui('Awaiting reply')}{' '}
            · {date(c.due ?? c.scheduled)}
          </summary>
          <div className="space-y-2 py-2">
            <p className="whitespace-pre-line break-words text-muted-foreground" translate="no">
              {c.questions}
            </p>
            {!!c.replies && (
              <p>
                {ui('Reply received')} × {c.replies} · {ui('Latest source')}
              </p>
            )}
            {c.reply && (
              <p className="whitespace-pre-line break-words" translate="no">
                {c.reply}
              </p>
            )}
            {open && (
              <Button variant="outline" size="sm" onClick={() => open(c.patientId)}>
                {ui('Open chart')}
              </Button>
            )}
            <Button
              size="sm"
              variant="outline"
              disabled={client.busy}
              onClick={async () => {
                if (
                  window.confirm(ui('Remove from questionnaire tracking?')) &&
                  (await client.run('postvisit/' + (c.state === 'pending' ? 'cancel' : 'review'), {
                    id: c.id,
                    snapshot: c.snapshot,
                    confirmed: true,
                  }))
                )
                  reload();
              }}
            >
              {c.state === 'pending' ? ui('Cancel') : ui('Mark reviewed')}
            </Button>
          </div>
        </details>
      ))}
      {client.error && <p role="alert">{client.error}</p>}
    </section>
  );
}

export function ContactLog({ open }: { open?: (id: string) => void }) {
  const ui = useUiTranslation(),
    client = useWorkflowClient('contact-log');
  const [data, set] = useState<List<ContactAttempt> | null>(null);
  const labels = {
    delivered: ui('Delivered'),
    failed: ui('Failed'),
    bounced: ui('Bounced'),
    delayed: ui('Delayed'),
    unverified: ui('Unverified'),
  };
  return (
    <details
      className="space-y-2 rounded-lg border p-3"
      onToggle={(e) => {
        if (!e.currentTarget.open) {
          client.invalidate();
          set(null);
        }
      }}
    >
      <summary className="cursor-pointer font-medium">{ui('Email and SMS delivery · 30 days')}</summary>
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={client.busy}
        aria-label={ui('Refresh') + ' · ' + ui('Email and SMS delivery · 30 days')}
        onClick={async () => set(await client.run<List<ContactAttempt>>('postvisit/delivery', {}))}
      >
        {ui('Refresh')}
      </Button>
      {client.error && <p role="alert">{client.error}</p>}
      {data && (
        <div className="max-h-64 divide-y overflow-auto">
          {!data.items.length && <p>{ui('No matching items')}</p>}
          {data.items.map((r, i) => (
            <div key={i} className="flex flex-wrap items-center gap-2 py-2">
              <strong>{r.name}</strong> · {date(r.at)} · {r.channel} · {r.kind} · {r.state}
              <span className={r.delivery === 'delivered' ? 'text-primary' : 'font-semibold'}>
                {labels[r.delivery]}
              </span>
              {open && (
                <Button size="sm" variant="link" onClick={() => open(r.patientId)}>
                  {ui('Open chart')}
                </Button>
              )}
            </div>
          ))}
          {data.more && <p>{ui('Showing first 100')}</p>}
        </div>
      )}
    </details>
  );
}
