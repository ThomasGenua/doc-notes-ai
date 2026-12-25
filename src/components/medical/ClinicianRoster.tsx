import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { ConfirmIdentityFields } from '@/components/auth/ConfirmIdentityFields';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useUiLanguage, useUiTranslation } from '@/hooks/useUiTranslation';
import { api, type ClinicClinician } from '@/lib/api/client';
import { formatUiInstantDate } from '@/lib/clinicTime';
import { NO_PROOF, proofGiven, REAUTH_PROBLEMS } from '@/lib/reauth';

type Loaded = { state: 'loading' } | { state: 'failed' } | { state: 'ready'; clinicians: ClinicClinician[] };

interface Props {
  practiceId: string;
  practiceName: string;
  isOwner: boolean;
  /** The plan status says the clinic has clinicians besides its owner: a list that cannot be read is then worth saying. */
  hasOthers: boolean;
  /** A staff subscription can keep billing even without clinician seats. */
  hasBilling?: boolean;
  /** The list as it now is, after it loads and after each change: the seat counts beside it follow it. */
  onRoster?: (clinicians: ClinicClinician[]) => void;
  /** The clinic was handed over: what this account may do on the screen has changed. */
  onHandedOver: () => void;
}

/**
 * Who a clinic's clinicians are, for its owner and admins, and which of them
 * the clinic plan covers; taking one out when they leave; and, for the owner,
 * handing the clinic to one of them.
 *
 * Nothing is shown while the owner is the only one: there is nobody to remove
 * and nobody to hand it to. The server decides who may change whom
 * (server/src/billing/clinic-members.ts).
 */
export function ClinicianRoster({ practiceId, practiceName, isOwner, hasOthers, hasBilling, onRoster, onHandedOver }: Props) {
  const ui = useUiTranslation();
  const [roster, setRoster] = useState<Loaded>({ state: 'loading' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    setRoster({ state: 'loading' });
    void Promise.resolve()
      .then(() => api.billing.clinicians(practiceId))
      .then((result) => {
        if (!active) return;
        if (result.error || !result.data) {
          setRoster({ state: 'failed' });
          return;
        }
        setRoster({ state: 'ready', clinicians: result.data.clinicians });
        onRoster?.(result.data.clinicians);
      })
      .catch(() => { if (active) setRoster({ state: 'failed' }); });
    return () => { active = false; };
    // Asked again for another clinic or a retry, not when the callback changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [practiceId, attempt]);

  if (roster.state === 'failed') {
    if (!hasOthers) return null;
    return (
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <p role="alert">{ui('The list of clinicians could not be loaded.')}</p>
        <Button variant="outline" size="sm" onClick={() => setAttempt((n) => n + 1)}>{ui('Try again')}</Button>
      </div>
    );
  }
  if (roster.state === 'loading' || roster.clinicians.length < 2) return null;

  const changed = (clinicians: ClinicClinician[]) => {
    setRoster({ state: 'ready', clinicians });
    onRoster?.(clinicians);
  };
  const hasSeats = roster.clinicians.some(clinician => clinician.covered !== null);
  const row = (clinician: ClinicClinician) => (
    <ClinicianRow key={clinician.userId} clinician={clinician} practiceId={practiceId} practiceName={practiceName}
      hasSeats={hasSeats} hasBilling={hasBilling || hasSeats}
      mayHandOver={isOwner && clinician.active && clinician.role !== 'owner'} onChanged={changed} onHandedOver={onHandedOver} />
  );
  const current = roster.clinicians.filter((clinician) => clinician.active);
  const former = roster.clinicians.filter((clinician) => !clinician.active);
  return (
    <div className="space-y-3">
      <section className="space-y-2" aria-label={ui('Clinicians of {clinic}', { clinic: practiceName })}>
        <h4 className="text-sm font-medium">{hasSeats
          ? ui('Clinicians, in the order the seats cover them')
          : ui('Clinicians of {clinic}', { clinic: practiceName })}</h4>
        <ul className="space-y-2">{current.map(row)}</ul>
      </section>
      {former.length > 0 && (
        <section className="space-y-2" aria-label={ui('Former clinicians of {clinic}', { clinic: practiceName })}>
          <h4 className="text-sm font-medium">{ui('Former clinicians')}</h4>
          <ul className="space-y-2">{former.map(row)}</ul>
        </section>
      )}
    </div>
  );
}

function ClinicianRow({ clinician, practiceId, practiceName, hasSeats, hasBilling, mayHandOver, onChanged, onHandedOver }: {
  clinician: ClinicClinician;
  practiceId: string;
  practiceName: string;
  hasSeats: boolean;
  hasBilling: boolean;
  mayHandOver: boolean;
  onChanged: (clinicians: ClinicClinician[]) => void;
  onHandedOver: () => void;
}) {
  const ui = useUiTranslation();
  const language = useUiLanguage();
  const [asking, setAsking] = useState<'membership' | 'owner' | null>(null);
  const [busy, setBusy] = useState(false);
  const [proof, setProof] = useState(NO_PROOF);
  const [problem, setProblem] = useState<string | null>(null);
  const { name, active } = clinician;
  const said = { name, clinic: practiceName };

  const ask = (what: 'membership' | 'owner' | null) => {
    setAsking(what);
    setProof(NO_PROOF);
    setProblem(null);
  };

  const change = async () => {
    setBusy(true);
    const result = await api.billing.setClinicianActive(practiceId, clinician.userId, !active).catch(() => null);
    setBusy(false);
    if (!result || result.error || !result.data) {
      toast.error(ui('That change was not saved.'));
      return;
    }
    ask(null);
    if (active) toast.success(clinician.covered
      ? ui('{name} is no longer in {clinic}. If you do not need their seat, change the number of seats in Manage clinic billing.', said)
      : ui('{name} is no longer in {clinic}.', said));
    else toast.success(hasSeats
      ? ui('{name} is in {clinic} again, after the others in line for a seat.', said)
      : ui('{name} is in {clinic} again.', said));
    onChanged(result.data.clinicians);
  };

  const handOver = async () => {
    setBusy(true);
    setProblem(null);
    const result = await api.billing.makeClinicOwner(practiceId, clinician.userId, proof).catch(() => null);
    setBusy(false);
    if (!result || result.error || !result.data) {
      const code = result?.error?.code ?? '';
      setProblem(REAUTH_PROBLEMS[code] ? ui(REAUTH_PROBLEMS[code]) : ui('The clinic was not handed over. Try again.'));
      return;
    }
    toast.success(ui('{name} is now the owner of {clinic}.', said));
    onHandedOver();
  };

  return (
    <li className="space-y-2 rounded-md border p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="font-medium" translate="no">{name}</p>
          <p className="break-all text-sm text-muted-foreground" translate="no">{clinician.email}</p>
          {active && <p className="text-xs text-muted-foreground">{ui('Joined {date}', { date: formatUiInstantDate(clinician.joinedAt, language) })}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {active && clinician.role === 'owner' && <Badge variant="secondary">{ui('Clinic owner')}</Badge>}
          {active && clinician.role === 'admin' && <Badge variant="outline">{ui('Clinic administrator')}</Badge>}
          {clinician.covered !== null && <Badge variant={clinician.covered ? 'secondary' : 'outline'}>{ui(clinician.covered ? 'Seat covered' : 'No seat')}</Badge>}
          {!asking && mayHandOver && (
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => ask('owner')} aria-label={ui('Make {name} the owner', { name })}>{ui('Make owner')}</Button>
          )}
          {!asking && clinician.changeable && (
            <Button size="sm" variant="outline" disabled={busy} onClick={() => ask('membership')} aria-label={active ? ui('Remove {name}', { name }) : ui('Restore {name}', { name })}>
              {ui(active ? 'Remove' : 'Restore')}
            </Button>
          )}
        </div>
      </div>
      {asking === 'membership' && (
        <div className="space-y-2 rounded-md bg-muted/40 p-3 text-sm">
          <p>
            {active ? (clinician.covered
              ? ui('Remove {name} from {clinic}? They keep their account, charts and notes, and lose the clinic plan and the front desk. Their seat passes to the next clinician in line.', said)
              : ui('Remove {name} from {clinic}? They keep their account, charts and notes. The front desk loses access to their schedule.', said))
              : (hasSeats ? ui('Restore {name} to {clinic}? They join the back of the line for a seat.', said)
                : ui('Restore {name} to {clinic}?', said))}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant={active ? 'destructive' : 'default'} disabled={busy} onClick={() => void change()}>{ui(active ? 'Yes, remove' : 'Yes, restore')}</Button>
            <Button size="sm" variant="outline" disabled={busy} onClick={() => ask(null)}>{ui('Cancel')}</Button>
          </div>
        </div>
      )}
      {asking === 'owner' && (
        <form className="space-y-3 rounded-md bg-muted/40 p-3 text-sm" onSubmit={(event) => { event.preventDefault(); void handOver(); }}>
          <p>{ui('Make {name} the owner of {clinic}? From then on only they can change its plan and seats, and only they can hand it back. You stay on as an administrator.', said)}</p>
          {hasBilling && <p>{ui('The plan keeps charging the card on file until they put in their own under Manage clinic billing.')}</p>}
          <ConfirmIdentityFields id={`owner-${practiceId}-${clinician.userId}`} proof={proof} onChange={setProof} />
          {problem && <p role="alert" className="text-destructive">{problem}</p>}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" size="sm" disabled={busy || !proofGiven(proof)}>
              {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden />}{ui('Yes, hand it over')}
            </Button>
            <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => ask(null)}>{ui('Cancel')}</Button>
          </div>
        </form>
      )}
    </li>
  );
}
