import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { useUiLanguage, useUiTranslation } from '@/hooks/useUiTranslation';
import { api, type FrontDeskStaffMember, type FrontDeskStaffRoster } from '@/lib/api/client';
import { formatUiInstantDate } from '@/lib/clinicTime';

type Loaded =
  | { state: 'loading' }
  | { state: 'failed' }
  | { state: 'ready'; staff: FrontDeskStaffMember[]; requireTwoFactor: boolean };

interface Props {
  practiceId: string;
  practiceName: string;
  /** The roster as it now is, after it loads and after each change: the seat counts beside it follow it. */
  onRoster?: (staff: FrontDeskStaffMember[]) => void;
}

/**
 * Who a practice's office staff are, for its owner and admins, which of them
 * the seats cover, and taking one off the front desk when they leave.
 *
 * Removing takes the front desk away on their next request, and the seat goes
 * to the next staff member in line. Restoring puts them at the back of that
 * line. Both ask first: one takes access away, the other gives patients'
 * contact details back. The server allows it only to the clinic's owner and
 * admins, and only for office staff (server/src/frontdesk/staff-roster.ts).
 *
 * The owner and admins also decide whether two-factor authentication is the
 * clinic's rule at its front desk. Each staff member is marked with whether
 * they have it on, and turning the rule on asks first when it would keep
 * somebody off the desk.
 */
export function OfficeStaffRoster({ practiceId, practiceName, onRoster }: Props) {
  const ui = useUiTranslation();
  const [roster, setRoster] = useState<Loaded>({ state: 'loading' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    setRoster({ state: 'loading' });
    // Beside the plan, like the rest of the card: a list that cannot be read
    // says so here, and the Subscription screen stays up.
    void Promise.resolve()
      .then(() => api.frontDesk.staffRoster(practiceId))
      .then((result) => {
        if (!active) return;
        if (result.error || !result.data) {
          setRoster({ state: 'failed' });
          return;
        }
        setRoster({ state: 'ready', staff: result.data.staff, requireTwoFactor: result.data.requireTwoFactor === true });
        onRoster?.(result.data.staff);
      })
      .catch(() => { if (active) setRoster({ state: 'failed' }); });
    return () => { active = false; };
    // Asked again for another practice or a retry, not when the callback changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [practiceId, attempt]);

  if (roster.state === 'loading') return <p role="status" className="text-sm text-muted-foreground">{ui('Loading office staff…')}</p>;
  if (roster.state === 'failed') {
    return (
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <p role="alert">{ui('The office staff list could not be loaded.')}</p>
        <Button variant="outline" size="sm" onClick={() => setAttempt((n) => n + 1)}>{ui('Try again')}</Button>
      </div>
    );
  }

  const changed = (next: FrontDeskStaffRoster) => {
    setRoster({ state: 'ready', staff: next.staff, requireTwoFactor: next.requireTwoFactor === true });
    onRoster?.(next.staff);
  };
  const current = roster.staff.filter((member) => member.active);
  const former = roster.staff.filter((member) => !member.active);
  const withoutTwoFactor = current.filter((member) => member.twoFactor === false).length;
  return (
    <div className="space-y-3">
      <TwoFactorRule
        practiceId={practiceId}
        practiceName={practiceName}
        required={roster.requireTwoFactor}
        withoutTwoFactor={withoutTwoFactor}
        onChanged={changed}
      />
      {roster.staff.length === 0 && (
        <p className="text-sm text-muted-foreground">{ui('No office staff yet. Invite them under Clinic invitations on the dashboard, with the role Staff.')}</p>
      )}
      {current.length > 0 && (
        <section className="space-y-2" aria-label={ui('Office staff of {clinic}', { clinic: practiceName })}>
          <h4 className="text-sm font-medium">{ui('Office staff, in the order the seats cover them')}</h4>
          <ul className="space-y-2">
            {current.map((member) => (
              <StaffRow key={member.userId} member={member} practiceId={practiceId} practiceName={practiceName}
                requireTwoFactor={roster.requireTwoFactor} onChanged={changed} />
            ))}
          </ul>
        </section>
      )}
      {former.length > 0 && (
        <section className="space-y-2" aria-label={ui('Former office staff of {clinic}', { clinic: practiceName })}>
          <h4 className="text-sm font-medium">{ui('Former office staff')}</h4>
          <ul className="space-y-2">
            {former.map((member) => (
              <StaffRow key={member.userId} member={member} practiceId={practiceId} practiceName={practiceName}
                requireTwoFactor={roster.requireTwoFactor} onChanged={changed} />
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

/**
 * The clinic's two-factor rule at its front desk. Turning it on asks first
 * when some staff do not have two-factor yet: they keep their seat but cannot
 * use the desk until they turn it on in Account security.
 */
function TwoFactorRule({ practiceId, practiceName, required, withoutTwoFactor, onChanged }: {
  practiceId: string;
  practiceName: string;
  required: boolean;
  withoutTwoFactor: number;
  onChanged: (next: FrontDeskStaffRoster) => void;
}) {
  const ui = useUiTranslation();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const id = `staff-two-factor-${practiceId}`;

  const save = async (next: boolean) => {
    setBusy(true);
    const result = await api.frontDesk.setStaffTwoFactorRequirement(practiceId, next).catch(() => null);
    setBusy(false);
    if (!result || result.error || !result.data) {
      toast.error(ui('That change was not saved.'));
      return;
    }
    setConfirming(false);
    if (next) toast.success(ui('Two-factor authentication is now required at the front desk of {clinic}.', { clinic: practiceName }));
    else toast.success(ui('Two-factor authentication is each staff member’s choice again at {clinic}.', { clinic: practiceName }));
    onChanged(result.data);
  };
  const toggle = (next: boolean) => {
    if (next && withoutTwoFactor > 0) {
      setConfirming(true);
      return;
    }
    void save(next);
  };

  return (
    <section className="space-y-2 rounded-md border p-3" aria-label={ui('Two-factor at the front desk of {clinic}', { clinic: practiceName })}>
      <div className="flex items-start justify-between gap-4">
        <div className="space-y-1">
          <Label htmlFor={id} className="font-medium">{ui('Require two-factor authentication for office staff')}</Label>
          <p className="text-sm text-muted-foreground">
            {ui('The front desk shows patients’ names, phone numbers and health card numbers. With this on, a staff member without two-factor keeps their seat but cannot use the front desk until they turn it on in Account security.')}
          </p>
        </div>
        <Switch id={id} checked={required} disabled={busy || confirming} onCheckedChange={toggle} />
      </div>
      {confirming && (
        <div className="space-y-2 rounded-md bg-muted/40 p-3 text-sm">
          <p>{ui('{count} of your office staff have not turned on two-factor authentication. They will be kept off the front desk until they do. Require it now?', { count: withoutTwoFactor })}</p>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" disabled={busy} onClick={() => void save(true)}>{ui('Yes, require it')}</Button>
            <Button size="sm" variant="outline" disabled={busy} onClick={() => setConfirming(false)}>{ui('Cancel')}</Button>
          </div>
        </div>
      )}
    </section>
  );
}

function StaffRow({ member, practiceId, practiceName, requireTwoFactor, onChanged }: {
  member: FrontDeskStaffMember;
  practiceId: string;
  practiceName: string;
  requireTwoFactor: boolean;
  onChanged: (next: FrontDeskStaffRoster) => void;
}) {
  const ui = useUiTranslation();
  const language = useUiLanguage();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);

  const change = async (active: boolean) => {
    setBusy(true);
    const result = await api.frontDesk.setStaffActive(practiceId, member.userId, active).catch(() => null);
    setBusy(false);
    if (!result || result.error || !result.data) {
      toast.error(ui('That change was not saved.'));
      return;
    }
    setConfirming(false);
    if (active) toast.success(ui('{name} is office staff again, after the others in line for a seat.', { name: member.name }));
    else toast.success(ui('{name} no longer has the front desk. If you do not need their seat, change the number of seats in Manage clinic billing.', { name: member.name }));
    onChanged(result.data);
  };

  return (
    <li className="space-y-2 rounded-md border p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="font-medium" translate="no">{member.name}</p>
          <p className="break-all text-sm text-muted-foreground" translate="no">{member.email}</p>
          {member.active && (
            <p className="text-xs text-muted-foreground">{ui('Joined {date}', { date: formatUiInstantDate(member.joinedAt, language) })}</p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {member.seat && <Badge variant={member.seat.covered ? 'secondary' : 'outline'}>{ui(member.seat.covered ? 'Seat covered' : 'No seat')}</Badge>}
          {member.active && member.twoFactor !== undefined && (
            <Badge variant={member.twoFactor ? 'secondary' : 'outline'}>{ui(member.twoFactor ? 'Two-factor on' : 'Two-factor off')}</Badge>
          )}
          {!confirming && (
            <Button size="sm" variant="outline" disabled={busy} onClick={() => setConfirming(true)}
              aria-label={member.active ? ui('Remove {name}', { name: member.name }) : ui('Restore {name}', { name: member.name })}>
              {ui(member.active ? 'Remove' : 'Restore')}
            </Button>
          )}
        </div>
      </div>
      {member.active && requireTwoFactor && member.twoFactor === false && (
        <p role="status" className="text-sm text-muted-foreground">{ui('Kept off the front desk until they turn on two-factor authentication.')}</p>
      )}
      {confirming && (
        <div className="space-y-2 rounded-md bg-muted/40 p-3 text-sm">
          <p>
            {member.active
              ? ui('Remove {name} from the front desk of {clinic}? They lose it at once. What they booked and changed stays in each clinician’s audit log.', { name: member.name, clinic: practiceName })
              : ui('Restore {name} to the front desk of {clinic}? They join the back of the line for a seat.', { name: member.name, clinic: practiceName })}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant={member.active ? 'destructive' : 'default'} disabled={busy} onClick={() => void change(!member.active)}>
              {ui(member.active ? 'Yes, remove' : 'Yes, restore')}
            </Button>
            <Button size="sm" variant="outline" disabled={busy} onClick={() => setConfirming(false)}>{ui('Cancel')}</Button>
          </div>
        </div>
      )}
    </li>
  );
}
