import { useState } from 'react';
import { Building2, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { SeatCountInput } from '@/components/SeatCountInput';
import { useUiLanguage, useUiTranslation } from '@/hooks/useUiTranslation';
import { api, type ClinicBilling, type ClinicPracticeBilling } from '@/lib/api/client';
import { formatUiInstantDate, formatUiPrice } from '@/lib/clinicTime';
import { seatCount } from '@/lib/seatCount';
import { clinicSeatState, suggestedSeats } from '@/lib/clinicPlan';
import { staffSeatsState } from '@/lib/officeStaff';
import { ClinicianRoster } from './ClinicianRoster';

const STATUS_LABELS: Record<string, string> = {
  active: 'Active',
  past_due: 'Payment due',
  unpaid: 'Unpaid',
  paused: 'Paused',
  canceled: 'Ended',
};

/**
 * The clinic plan on the Subscription screen: one subscription for a practice,
 * a seat per clinician. Bought and managed by the practice's owner; an admin
 * sees it. Colleagues join through the clinic invitations on the dashboard, and
 * are listed here with the seats. `onChanged`: the clinic has another owner, so
 * what this account may do here has to be asked again.
 */
export function ClinicPlanCard({ clinic, onChanged = () => {} }: { clinic: ClinicBilling; onChanged?: () => void }) {
  const ui = useUiTranslation();
  // Membership outlives a subscription. An owner must be able to hand over
  // their clinic even if checkout is unavailable or only staff seats exist.
  const hasPlan = clinic.plan || clinic.coveredBy || clinic.practices.some(p => p.subscription || p.plan);
  if (!hasPlan && !clinic.practices.length) return null;
  const price = clinic.plan ? <PlanPrice plan={clinic.plan} /> : null;

  return (
    <Card>
      <CardHeader>
        <div className="flex items-center gap-2">
          <Building2 className="h-5 w-5 text-primary" aria-hidden />
          <CardTitle>{ui(hasPlan ? 'Clinic plan' : 'Your clinic')}</CardTitle>
        </div>
        {clinic.practices.every(p=>p.plan===undefined) && price}
      </CardHeader>
      <CardContent className="space-y-4">
        {clinic.coveredBy && (
          <p role="status" className="rounded-lg border border-primary/30 bg-primary/5 p-3 text-sm">
            {ui('Your notes are covered by the clinic plan of {clinic}.', { clinic: clinic.coveredBy })}
          </p>
        )}
        {clinic.practices.length === 0 ? (
          !clinic.coveredBy && (
            <p className="text-sm text-muted-foreground">
              {ui('One bill for the clinic, a seat for each clinician. The practice owner buys it here; colleagues join through Clinic invitations on the dashboard. Staff do not take a seat.')}
            </p>
          )
        ) : (
          clinic.practices.map((practice) => (
            <PracticePlan key={practice.id} practice={practice} onChanged={onChanged} checkoutAvailable={practice.plan===undefined?clinic.checkoutAvailable:!!practice.plan} onSale={Boolean(practice.plan===undefined?clinic.plan:practice.plan)} />
          ))
        )}
      </CardContent>
    </Card>
  );
}

function PlanPrice({ plan }: { plan: NonNullable<ClinicBilling['plan']> }) {
  const ui = useUiTranslation();
  const language = useUiLanguage();
  return (
    <div className="pt-2">
      <span className="text-2xl font-semibold">{formatUiPrice(plan.amount, plan.currency, language)}</span>
      <span className="text-sm text-muted-foreground"> {ui('per clinician per month')}</span>
    </div>
  );
}

function PracticePlan({ practice, checkoutAvailable, onSale, onChanged }: { practice: ClinicPracticeBilling; checkoutAvailable: boolean; onSale: boolean; onChanged: () => void }) {
  const ui = useUiTranslation();
  const language = useUiLanguage();
  const [quantity, setQuantity] = useState(() => String(suggestedSeats(practice)));
  const seats = seatCount(quantity);
  const [busy, setBusy] = useState(false);
  // Clinicians in the practice now: from the plan status, then from the list below as it changes.
  const [inUse, setInUse] = useState(practice.seatsUsed);
  const state = clinicSeatState({ ...practice, seatsUsed: inUse });
  const staff = staffSeatsState(practice.staff);
  const isOwner = practice.role === 'owner';
  const seatsId = `clinic-seats-${practice.id}`;

  const go = async (open: () => ReturnType<typeof api.billing.clinicPortal>, fallback: string) => {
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
    <section className="space-y-3 rounded-lg border p-4" aria-label={practice.name}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-medium" translate="no">{practice.name}</h3>
        {practice.subscription && <Badge variant="secondary">{ui(STATUS_LABELS[practice.subscription.status] ?? 'Inactive')}</Badge>}
      </div>

      {practice.plan && <PlanPrice plan={practice.plan} />}
      {(state.kind === 'covered' || state.kind === 'over') && (
        <>
          <p className="text-sm">{ui('Seats: {used} of {seats} in use', { used: Math.min(state.used, state.seats), seats: state.seats })}</p>
          {state.kind === 'over' && (
            <p role="status" className="rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm">
              {ui('{count} clinicians in this practice are not covered. They keep their own plan or free notes until seats are added.', { count: state.uncovered })}
            </p>
          )}
          {practice.subscription?.current_period_end && (
            <p className="text-sm text-muted-foreground">
              {practice.subscription.cancel_at_period_end
                ? ui('Access ends {date}.', { date: formatUiInstantDate(practice.subscription.current_period_end, language) })
                : ui('Renews {date}.', { date: formatUiInstantDate(practice.subscription.current_period_end, language) })}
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
              {ui('{count} clinicians in this practice now. Staff do not take a seat.', { count: inUse })}
            </p>
            <SeatCountInput id={seatsId} label={ui('Seats')} value={quantity} onChange={setQuantity} disabled={busy} />
            <Button variant="medical" disabled={busy || !checkoutAvailable || seats === null} onClick={() => seats !== null && go(() => api.billing.clinicCheckout(practice.id, seats), ui('Checkout could not be opened.'))}>
              {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{ui('Buy clinic plan')}
            </Button>
            {!checkoutAvailable && <p className="text-sm text-muted-foreground">{ui('Online payment is not set up on this site yet. Contact support to subscribe.')}</p>}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">{ui('Only the practice owner can buy the clinic plan.')}</p>
        )
      )}
      <ClinicianRoster
        practiceId={practice.id}
        practiceName={practice.name}
        isOwner={isOwner}
        hasOthers={practice.seatsUsed > 1}
        hasBilling={state.kind === 'covered' || state.kind === 'over' || staff.kind === 'covered' || staff.kind === 'over'}
        onRoster={(clinicians) => setInUse(clinicians.filter((clinician) => clinician.active).length)}
        onHandedOver={onChanged}
      />
    </section>
  );
}
