import { useCallback, useEffect, useRef, useState } from 'react';
import { PhoneCall } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { apiPost } from '@/lib/api/client';
import type { DeskContact, DeskContactOutcome, DeskContactPage } from '@/lib/api/database.types';
import { formatClinicTime } from '@/lib/clinicTime';

type Scope = { practiceId: string; clinicianId: string };

function Contact({
  row,
  save,
}: {
  row: DeskContact;
  save: (row: DeskContact, outcome: DeskContactOutcome) => void;
}) {
  const ui = useUiTranslation();
  const [outcome, choose] = useState<DeskContactOutcome | ''>('');
  const [confirmed, confirm] = useState(false);
  return (
    <article className="min-w-0 space-y-3 py-3 text-sm">
      <div className="flex flex-wrap justify-between gap-2">
        <strong translate="no" className="break-words">
          {row.name}
        </strong>
        <span className={row.overdue ? 'font-semibold text-destructive' : ''}>
          {row.backup && <span className="mr-2 rounded bg-muted px-2 py-1">{ui('Backup staff')}</span>}
          {row.overdue ? ui('Overdue') : ui('Due')} {row.due}
        </span>
      </div>
      <p className="text-xs text-muted-foreground">
        {ui('Date of birth')} · {row.dob || '—'} · {row.channel === 'sms' ? ui('Text message') : ui('Email')}{' '}
        · {formatClinicTime(new Date(row.at), 'yyyy-MM-dd HH:mm')}
      </p>
      {row.phone ? (
        <p>
          {ui('Phone')} ·{' '}
          <span translate="no" className="tabular-nums">
            {row.phone}
          </span>
        </p>
      ) : (
        <p>{ui('Check contact preferences with the clinician.')}</p>
      )}
      <div className="flex flex-wrap items-end gap-3">
        <label className="grid min-w-0 max-w-full gap-1">
          {ui('Outcome')}
          <select
            className="max-w-full rounded border bg-background p-2"
            value={outcome}
            onChange={(e) => {
              choose(e.target.value as DeskContactOutcome | '');
              confirm(false);
            }}
          >
            <option value="">—</option>
            <option value="reached">{ui('Patient reached')}</option>
            <option value="no_answer">{ui('No answer')}</option>
            <option value="needs_clinician">{ui('Needs clinician review')}</option>
          </select>
        </label>
        <Button
          type="button"
          size="sm"
          disabled={!confirmed || !outcome}
          onClick={() => outcome && save(row, outcome)}
        >
          {ui('Report to clinician')}
        </Button>
      </div>
      <label className="flex items-start gap-2">
        <input
          className="mt-1"
          type="checkbox"
          disabled={!outcome}
          checked={confirmed}
          onChange={(e) => confirm(e.target.checked)}
        />
        {ui('I verified the patient and reviewed this attempt.')}
      </label>
    </article>
  );
}

function Assignments({ practiceId, clinicianId }: Scope) {
  const ui = useUiTranslation();
  const [page, set] = useState<DeskContactPage | null>(null);
  const [busy, working] = useState(false);
  const [failed, fail] = useState(false);
  const [saved, ack] = useState(false);
  const active = useRef<symbol | null>(null);
  const load = useCallback(
    async (offset = 0, report?: { id: string; snapshot: string; outcome: DeskContactOutcome }) => {
      const request = Symbol();
      active.current = request;
      working(true);
      ack(false);
      fail(false);
      set(null);
      try {
        const scope = { practiceId, clinicianId };
        if (report) {
          const response = await apiPost<{ saved: true }>('/front-desk/delivery/report', {
            ...scope,
            ...report,
            confirmed: true,
          });
          if (active.current !== request) return;
          if (!response.data?.saved || response.error) {
            fail(true);
            return;
          }
          ack(true);
        }
        const result = await apiPost<DeskContactPage>('/front-desk/delivery', { ...scope, offset });
        if (active.current !== request) return;
        if (result.error || !result.data) fail(true);
        else set(result.data);
      } catch {
        if (active.current === request) fail(true);
      } finally {
        if (active.current === request) working(false);
      }
    },
    [practiceId, clinicianId],
  );
  useEffect(() => {
    void load();
    return () => {
      active.current = null;
    };
  }, [load]);
  return (
    <fieldset disabled={busy} className="min-w-0 space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="outline" size="sm" onClick={() => void load()}>
          {ui('Refresh')}
        </Button>
        {busy && <p role="status">{ui('Loading…')}</p>}
        {saved && <p role="status">{ui('Saved')}</p>}
      </div>
      {failed && <p role="alert">{ui('Could not confirm the request. Refresh before retrying.')}</p>}
      {page && (
        <>
          {page.items.length ? (
            <p className="text-xs text-muted-foreground">
              {ui('Check consent before any contact. Saving records a review only. No message is sent.')}
            </p>
          ) : (
            <p>{ui('No matching items')}</p>
          )}
          <div className="divide-y">
            {page.items.map((row) => (
              <Contact
                key={row.id}
                row={row}
                save={({ id, snapshot }, outcome) => void load(0, { id, snapshot, outcome })}
              />
            ))}
          </div>
          {(page.offset > 0 || page.more) && (
            <div className="flex gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={!page.offset}
                onClick={() => void load(Math.max(0, page.offset - 25))}
              >
                {ui('Previous')}
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={!page.more}
                onClick={() => void load(page.offset + 25)}
              >
                {ui('Next')}
              </Button>
            </div>
          )}
        </>
      )}
    </fieldset>
  );
}

export function DeskContacts({
  practiceId,
  clinicians,
}: {
  practiceId: string;
  clinicians: { id: string; name: string }[];
}) {
  const ui = useUiTranslation();
  const [expanded, toggle] = useState(false);
  const [chosen, select] = useState('');
  const clinicianId = clinicians.find((c) => c.id === chosen)?.id ?? clinicians[0]?.id;
  useEffect(() => {
    const hide = () => {
      if (document.hidden) toggle(false);
    };
    document.addEventListener('visibilitychange', hide);
    return () => document.removeEventListener('visibilitychange', hide);
  }, []);
  if (!clinicianId) return null;
  return (
    <section className="min-w-0 space-y-3">
      <Button type="button" variant="outline" aria-expanded={expanded} onClick={() => toggle(!expanded)}>
        <PhoneCall aria-hidden className="mr-2 size-4" />
        {ui('Assigned contacts')}
      </Button>
      {expanded && (
        <div className="max-w-2xl space-y-3 rounded-lg border bg-card p-4 text-sm">
          <label className="grid min-w-0 gap-1">
            {ui('Clinician')}
            <select
              className="max-w-full rounded border bg-background p-2"
              value={clinicianId}
              onChange={(e) => select(e.target.value)}
            >
              {clinicians.map((c) => (
                <option key={c.id} value={c.id} translate="no">
                  {c.name}
                </option>
              ))}
            </select>
          </label>
          <Assignments key={practiceId + clinicianId} practiceId={practiceId} clinicianId={clinicianId} />
        </div>
      )}
    </section>
  );
}
