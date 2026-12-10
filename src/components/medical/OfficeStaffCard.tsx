import { useEffect, useState } from 'react';
import { ConciergeBell, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { useUiLanguage, useUiTranslation } from '@/hooks/useUiTranslation';
import {
  api,
  type ClinicBilling,
  type ClinicPracticeBilling,
  type FrontDeskClinicianPractice,
  type StaffSeat,
} from '@/lib/api/client';
import { formatUiInstantDate, formatUiPrice } from '@/lib/clinicTime';
import { STAFF_SEAT_MESSAGES, staffSeatsState, suggestedStaffSeats } from '@/lib/officeStaff';
import { OfficeStaffRoster } from './OfficeStaffRoster';

const STATUS_LABELS: Record<string, string> = {
  active: 'Active',
  past_due: 'Payment due',
  unpaid: 'Unpaid',
  paused: 'Paused',
  canceled: 'Ended',
};

interface Props {
  clinic: ClinicBilling | undefined;
  /** The practices this account works in as office staff. */
  staffOf: StaffSeat[];
}

/**
 * Office staff seats on the Subscription screen, for the three people they
 * concern:
 *
 *   * the practice owner, who buys them, one per staff member, and sees who
 *     they cover; the owner and admins take a staff member off the front desk
 *     when they leave (OfficeStaffRoster);
 *   * each clinician, who decides whether the practice's front desk may run
 *     their schedule (no clinician's book is open until they say so);
 *   * a staff member, who sees whether their seat is covered and opens the
 *     front desk.
 */
export function OfficeStaffCard({ clinic, staffOf }: Props) {
  const ui = useUiTranslation();
  const [clinicianOf, setClinicianOf] = useState<FrontDeskClinicianPractice[] | null>(null);

  useEffect(() => {
    let active = true;
    // A card beside the plan: if it cannot be loaded it is left out, and the
    // rest of the Subscription screen is not taken down with it.
    void Promise.resolve()
      .then(() => api.frontDesk.clinicianAccess())
      .then((result) => { if (active) setClinicianOf(result.data?.practices ?? []); })
      .catch(() => { if (active) setClinicianOf([]); });
    return () => { active = false; };
  }, []);

  const managed = clinic?.practices ?? [];
  const onSale = Boolean(clinic?.staffPlan);
  const bought = managed.some((p) => p.staff?.subscription);
  if (!onSale && !managed.some(p=>p.staffPlan) && !bought && staffOf.length === 0 && !(clinicianOf ?? []).some((p) => p.allowed || p.staffSeats > 0)) return null;

  return (
    <Card>
      <CardHeader>
        <div className="flex items-center gap-2">
          <ConciergeBell className="h-5 w-5 text-primary" aria-hidden />
          <CardTitle>{ui('Office staff')}</CardTitle>
        </div>
        {managed.every(p=>p.staffPlan===undefined) && clinic?.staffPlan && <StaffPrice plan={clinic.staffPlan} />}
        <p className="text-sm text-muted-foreground">
          {ui('A seat lets a member of your office staff run the front desk: the day schedule of each clinician who allows it, booking and changing visits, and registering patients. Staff never see notes, recordings, prescriptions or results.')}
        </p>
      </CardHeader>
      <CardContent className="space-y-4">
        {staffOf.map((seat) => <OwnSeat key={seat.practiceId} seat={seat} />)}
        {managed.map((practice) => (
          <PracticeSeats key={practice.id} practice={practice} onSale={practice.staffPlan===undefined?onSale:!!practice.staffPlan} checkoutAvailable={practice.staffPlan===undefined?Boolean(clinic?.staffCheckoutAvailable):!!practice.staffPlan} />
        ))}
        {(clinicianOf ?? []).map((practice) => <ScheduleSwitch key={practice.id} practice={practice} />)}
        {managed.length === 0 && staffOf.length === 0 && (clinicianOf ?? []).length === 0 && (
          <p className="text-sm text-muted-foreground">{ui('The practice owner buys office staff seats here. Staff join through Clinic invitations on the dashboard.')}</p>
        )}
      </CardContent>
    </Card>
  );
}

function StaffPrice({ plan }: { plan: NonNullable<ClinicBilling['staffPlan']> }) {
  const ui = useUiTranslation();
  const language = useUiLanguage();
  return (
    <div className="pt-2">
      <span className="text-2xl font-semibold">{formatUiPrice(plan.amount, plan.currency, language)}</span>
      <span className="text-sm text-muted-foreground"> {ui('per staff member per month')}</span>
    </div>
  );
}

function OwnSeat({ seat }: { seat: StaffSeat }) {
  const ui = useUiTranslation();
  return (
    <section className="space-y-3 rounded-lg border p-4" aria-label={seat.practiceName}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-medium" translate="no">{seat.practiceName}</h3>
        <Badge variant={seat.covered ? 'secondary' : 'outline'}>{ui(seat.covered ? 'Seat covered' : 'No seat')}</Badge>
      </div>
      <p role="status" className="text-sm">{ui(STAFF_SEAT_MESSAGES[seat.state])}</p>
      {seat.covered && (
        <Button asChild variant="medical">
          <a href="/front-desk">{ui('Open the front desk')}</a>
        </Button>
      )}
    </section>
  );
}

function PracticeSeats({ practice, onSale, checkoutAvailable }: { practice: ClinicPracticeBilling; onSale: boolean; checkoutAvailable: boolean }) {
  const ui = useUiTranslation();
  const language = useUiLanguage();
  const [seats, setSeats] = useState(() => suggestedStaffSeats(practice.staff));
  const [busy, setBusy] = useState(false);
  // Staff in the practice now: from the plan status, then from the roster below as it changes.
  const [inUse, setInUse] = useState(practice.staff?.seatsUsed ?? 0);
  const state = staffSeatsState(practice.staff ? { ...practice.staff, seatsUsed: inUse } : practice.staff);
  const isOwner = practice.role === 'owner';
  const subscription = practice.staff?.subscription ?? null;
  const seatsId = `staff-seats-${practice.id}`;
  if (!onSale && state.kind === 'none') return null;

  const go = async (open: () => ReturnType<typeof api.billing.staffCheckout>, fallback: string) => {
    setBusy(true);
    const result = await open();
    setBusy(false);
    if (result.error || !result.data?.url) {
      toast.error(result.error?.message ?? fallback);
      return;
    }
    window.location.assign(result.data.url);
  };

  return (
    <section className="space-y-3 rounded-lg border p-4" aria-label={`${practice.name}: ${ui('Office staff')}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-medium" translate="no">{practice.name}</h3>
        {subscription && <Badge variant="secondary">{ui(STATUS_LABELS[subscription.status] ?? 'Inactive')}</Badge>}
      </div>

      {practice.staffPlan && <StaffPrice plan={practice.staffPlan} />}
      {(state.kind === 'covered' || state.kind === 'over') && (
        <>
          <p className="text-sm">{ui('Office staff seats: {used} of {seats} in use', { used: Math.min(state.used, state.seats), seats: state.seats })}</p>
          {state.kind === 'over' && (
            <p role="status" className="rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm">
              {ui('{count} staff members are not covered and cannot use the front desk until seats are added.', { count: state.uncovered })}
            </p>
          )}
          {subscription?.current_period_end && (
            <p className="text-sm text-muted-foreground">
              {subscription.cancel_at_period_end
                ? ui('Access ends {date}.', { date: formatUiInstantDate(subscription.current_period_end, language) })
                : ui('Renews {date}.', { date: formatUiInstantDate(subscription.current_period_end, language) })}
            </p>
          )}
          {isOwner ? (
            <Button variant="outline" disabled={busy || !practice.portalAvailable} onClick={() => go(() => api.billing.clinicPortal(practice.id), ui('Billing settings could not be opened.'))}>
              {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{ui('Manage clinic billing')}
            </Button>
          ) : (
            <p className="text-sm text-muted-foreground">{ui('Only the practice owner can change seats or billing.')}</p>
          )}
        </>
      )}

      {(state.kind === 'none' || state.kind === 'ended') && onSale && (
        isOwner ? (
          <div className="space-y-3">
            <p className="text-sm text-muted-foreground">
              {ui('{count} office staff in this practice now.', { count: inUse })}
            </p>
            <div className="max-w-[10rem] space-y-1">
              <Label htmlFor={seatsId}>{ui('Seats')}</Label>
              <Input id={seatsId} type="number" min={1} max={500} value={seats}
                onChange={(e) => setSeats(Math.min(500, Math.max(1, Math.floor(Number(e.target.value) || 1))))} />
            </div>
            <Button variant="medical" disabled={busy || !checkoutAvailable} onClick={() => go(() => api.billing.staffCheckout(practice.id, seats), ui('Checkout could not be opened.'))}>
              {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{ui('Buy office staff seats')}
            </Button>
            {!checkoutAvailable && <p className="text-sm text-muted-foreground">{ui('Online payment is not set up on this site yet. Contact support to subscribe.')}</p>}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">{ui('Only the practice owner can buy office staff seats.')}</p>
        )
      )}

      <OfficeStaffRoster practiceId={practice.id} practiceName={practice.name} onRoster={(staff) => setInUse(staff.filter((m) => m.active).length)} />
    </section>
  );
}

function ScheduleSwitch({ practice }: { practice: FrontDeskClinicianPractice }) {
  const ui = useUiTranslation();
  const [allowed, setAllowed] = useState(practice.allowed);
  const [busy, setBusy] = useState(false);
  const id = `front-desk-access-${practice.id}`;

  const change = async (next: boolean) => {
    setBusy(true);
    const result = await api.frontDesk.setClinicianAccess(practice.id, next);
    setBusy(false);
    if (result.error) {
      toast.error(result.error.message || ui('That change was not saved.'));
      return;
    }
    setAllowed(next);
    toast.success(ui(next ? 'The front desk can now run your schedule.' : 'The front desk can no longer see your schedule.'));
  };

  return (
    <section className="space-y-2 rounded-lg border p-4" aria-label={`${practice.name}: ${ui('My schedule')}`}>
      <div className="flex items-start justify-between gap-4">
        <div className="space-y-1">
          <Label htmlFor={id} className="font-medium">
            {ui('Let the office staff of {clinic} run my schedule', { clinic: practice.name })}
          </Label>
          <p className="text-sm text-muted-foreground">
            {ui('They see your day schedule and your patients’ contact details, book and change your visits, and register patients. Never your notes, recordings, prescriptions or results. Every look and change is in your audit log.')}
          </p>
        </div>
        <Switch id={id} checked={allowed} disabled={busy} onCheckedChange={(next) => void change(next)} />
      </div>
    </section>
  );
}
