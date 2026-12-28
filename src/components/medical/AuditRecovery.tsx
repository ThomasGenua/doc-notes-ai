import { useState } from 'react';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { useWorkflowClient } from '@/lib/connectedWorkflows';
import { formatClinicTime } from '@/lib/clinicTime';
import { comparePayment, dollars, shortPayments } from '@/lib/billingImport';
import type { AuditRecoveryBoard, AuditRecoveryCase } from '@/lib/api/database.types';
import type { AuditIssue, Service } from '@/lib/ontarioAudit';
import { PaymentFile, PaymentState } from './BillingMapper';

type Staff = Array<{ id: string; name: string }>;
function coded(s: Service) {
  const {
    visit,
    member,
    date,
    line,
    model,
    code,
    units,
    revision,
    billed_cents,
    paid_cents,
    outcome,
    remit,
  } = s;
  return {
    visit,
    member,
    date,
    line,
    model,
    code,
    units,
    revision,
    billed_cents,
    paid_cents,
    outcome,
    remit,
  };
}
function Assignment({
  staff,
  submit,
  item,
}: {
  staff: Staff;
  item?: AuditRecoveryCase;
  submit: (assignment: { assignee: string | null; due: string }) => void;
}) {
  const ui = useUiTranslation();
  const [who, setWho] = useState(item?.assignee ?? '');
  const today = formatClinicTime(new Date(), 'yyyy-MM-dd');
  const [due, setDue] = useState(item && item.due > today ? item.due : today);
  return (
    <div className="ha-row">
      <label>
        {ui('Assign to')}
        <select value={who} onChange={(e) => setWho(e.target.value)}>
          <option value="">{ui('Me')}</option>
          {who && !staff.some((s) => s.id === who) && (
            <option value={who} disabled>
              {ui('Unavailable')}
            </option>
          )}
          {staff.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
      </label>
      <label>
        {ui('Due')}
        <input type="date" min={today} value={due} onChange={(e) => setDue(e.target.value)} />
      </label>
      <button
        type="button"
        disabled={due < today || (!!who && !staff.some((s) => s.id === who))}
        onClick={() => submit({ assignee: who || null, due })}
      >
        {item ? (item.closed ? ui('Reopen') : ui('Save assignment')) : ui('Save coded case')}
      </button>
    </div>
  );
}
export function AuditRecovery({
  practiceId,
  staff,
  issues,
}: {
  practiceId: string;
  staff: Staff;
  issues: AuditIssue[];
}) {
  const ui = useUiTranslation();
  const client = useWorkflowClient(practiceId);
  const [board, setBoard] = useState<AuditRecoveryBoard | null>(null);
  const [rows, setRows] = useState<Map<string, Service> | null>(null);
  const [selected, select] = useState<Service>();
  const [query, search] = useState('');
  const [start, move] = useState(0);
  const term = query.trim().toUpperCase();
  const all = shortPayments(issues);
  const eligible = term
    ? all.filter((s) => [s.visit + '/' + s.line, s.member, s.code, s.date].some((v) => v.includes(term)))
    : all;
  const first = start >= eligible.length ? 0 : start;
  const shown = eligible.slice(first, first + 50);
  const active = selected && shown.includes(selected) ? selected : undefined;
  const [saved, show] = useState(false);
  async function load(change?: object, offset = 0) {
    show(false);
    const response = await client.run<AuditRecoveryBoard>('visit-accounts/audit', {
      practiceId,
      change,
      offset,
    });
    setBoard(response);
    if (response && change) {
      select(undefined);
      show(true);
    }
  }
  return (
    <details>
      <summary>{ui('Audit follow-up')}</summary>
      <p>
        {ui(
          'Saving sends one coded service, its amounts and assignment to this clinic. Assigned staff see the visit code, line and due date.',
        )}
      </p>
      <fieldset disabled={client.busy}>
        {!!all.length && (
          <>
            {all.length > 50 && (
              <div className="ha-row">
                <label>
                  {ui('Search')}
                  <input
                    type="search"
                    value={query}
                    onChange={(e) => {
                      search(e.target.value);
                      select(undefined);
                      move(0);
                    }}
                  />
                </label>
                <button
                  type="button"
                  disabled={!first}
                  onClick={() => {
                    select(undefined);
                    move(first - 50);
                  }}
                >
                  {ui('Previous')}
                </button>
                <span>
                  {eligible.length ? first + 1 : 0}–{first + shown.length} / {eligible.length}
                </span>
                <button
                  type="button"
                  disabled={first + 50 >= eligible.length}
                  onClick={() => {
                    select(undefined);
                    move(first + 50);
                  }}
                >
                  {ui('Next')}
                </button>
              </div>
            )}
            <label>
              {ui('Service history')}
              <select
                value={active ? shown.indexOf(active) : ''}
                onChange={(e) => {
                  show(false);
                  select(e.target.value ? shown[Number(e.target.value)] : undefined);
                }}
              >
                <option value="">—</option>
                {shown.map((s, i) => (
                  <option key={i} value={i}>
                    {s.date} · {s.visit}/{s.line} · {s.code} · {dollars(s.billed_cents - s.paid_cents)}
                  </option>
                ))}
              </select>
            </label>
            {active && (
              <>
                <p>
                  {active.member} · {active.model} · {active.code} × {active.units} · {ui('Version')}{' '}
                  {active.revision} · {active.outcome} {active.remit} · {dollars(active.billed_cents)} →{' '}
                  {dollars(active.paid_cents)}
                </p>
                <Assignment
                  staff={staff}
                  key={active.visit + '/' + active.line}
                  submit={(a) => load({ type: 'open', service: coded(active), confirmed: true, ...a })}
                />
              </>
            )}
          </>
        )}
        <button type="button" onClick={() => load()}>
          {ui('Refresh cases')}
        </button>
        {board && (
          <>
            <p>
              {ui('Open')} {board.totals.open} · {ui('Overdue')} {board.totals.overdue} ·{' '}
              {ui('Additional payments')} {dollars(board.totals.recovered)}
            </p>
            <p>
              {ui(
                'Only newer matching lines count. Changes are capped at the billed amount. Check deposits separately.',
              )}
            </p>
            <PaymentFile onLoad={setRows} />
            {board.items.map((item) => {
              const target = { id: item.id, version: item.version };
              const match = rows && comparePayment(item, rows);
              return (
                <details key={item.id + '-' + item.version}>
                  <summary>
                    {item.visit}/{item.line} · {item.closed ? ui('Closed') : ui('Due') + ' ' + item.due} ·{' '}
                    {item.assignee
                      ? (staff.find((s) => s.id === item.assignee)?.name ?? ui('Unavailable'))
                      : ui('Me')}{' '}
                    {item.seen ? '✓' : ''} · {dollars(item.paid_cents)} / {dollars(item.billed_cents)}
                    {match && (
                      <>
                        {' '}
                        · <PaymentState comparison={match} />
                      </>
                    )}
                  </summary>
                  <p>
                    {item.date} · {item.member} · {item.code} × {item.units} · {item.model} · {ui('Version')}{' '}
                    {item.revision} · {item.outcome} {item.remit}
                  </p>
                  <p>
                    {ui('Baseline')} {dollars(item.baseline)} → {dollars(item.paid_cents)}
                  </p>
                  {match?.state === 'matched' && (
                    <button
                      type="button"
                      onClick={() =>
                        load({ type: 'review', ...target, service: coded(match.next), confirmed: true })
                      }
                    >
                      {ui('Verify and save this revision')}
                    </button>
                  )}
                  {item.paid_cents < item.billed_cents && (
                    <Assignment
                      item={item}
                      staff={staff}
                      submit={(a) => load({ type: 'assign', ...target, ...a })}
                    />
                  )}
                  {!item.closed && (
                    <button type="button" onClick={() => load({ type: 'close', ...target })}>
                      {ui('Close without payment')}
                    </button>
                  )}
                </details>
              );
            })}
            <div className="ha-row">
              {board.offset > 0 && (
                <button type="button" onClick={() => load(undefined, board.offset - 50)}>
                  {ui('Previous')}
                </button>
              )}
              {board.more && (
                <button type="button" onClick={() => load(undefined, board.offset + 50)}>
                  {ui('Next')}
                </button>
              )}
            </div>
          </>
        )}
      </fieldset>
      {client.error && <p role="alert">{client.error}</p>}
      {saved && <p role="status">{ui('Saved')}</p>}
    </details>
  );
}
