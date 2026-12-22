import { useState } from 'react';
import { SeatCountInput } from '@/components/SeatCountInput';
import { seatCount } from '@/lib/seatCount';
import { clinicTotal, type PublicPrices } from '@/lib/publicPrices';

/** The clinic and front desk subscriptions can be purchased independently. */
export function ClinicEstimate({ language, prices, heading: Heading = 'h2' }: { language: string; prices: PublicPrices; heading?: 'h2' | 'h4' }) {
  const fr = language === 'fr';
  const [clinicians, setClinicians] = useState('2');
  const [staff, setStaff] = useState('1');
  const clinic = prices.clinic_monthly;
  const office = prices.clinic_staff_monthly;
  if (!clinic && !office) return null;
  const minimum = clinic && office ? 0 : 1;
  const doctors = clinic ? seatCount(clinicians, minimum) : 0;
  const assistants = office ? seatCount(staff, minimum) : 0;
  const total = doctors === null || assistants === null ? null : clinicTotal(language, prices, doctors, assistants);
  const fields = [clinic && 'estimate-clinicians', office && 'estimate-staff'].filter(Boolean).join(' ');
  return (
    <section aria-labelledby="clinic-estimate" className="rounded-xl border border-border bg-muted/30 p-4 sm:p-5">
      <Heading id="clinic-estimate" className="text-lg font-semibold">{fr ? 'Ce que paierait votre clinique' : 'What your clinic would pay'}</Heading>
      <p className="mt-1 text-sm text-muted-foreground">
        {clinic && office
          ? (fr ? 'Comptez le propriétaire parmi les cliniciens. Le personnel de bureau a ses propres places.' : 'Include the owner in the clinician count. Office staff use separate seats.')
          : clinic
            ? (fr ? 'Places de clinicien seulement, y compris celle du propriétaire.' : 'Clinician seats only, including the owner.')
            : (fr ? 'Places du personnel de bureau seulement.' : 'Office staff seats only.')}
      </p>
      <div className="mt-3 grid grid-cols-2 gap-3">
        {clinic && <SeatCountInput id="estimate-clinicians" label={fr ? 'Cliniciens' : 'Clinicians'} minimum={minimum} value={clinicians} onChange={setClinicians} />}
        {office && <SeatCountInput id="estimate-staff" label={fr ? 'Personnel' : 'Office staff'} minimum={minimum} value={staff} onChange={setStaff} />}
      </div>
      <div className="mt-3 flex flex-wrap items-baseline justify-between gap-x-3 border-t pt-3">
        <span className="text-sm text-muted-foreground" id="estimate-label">{fr ? 'Estimation avant taxes' : 'Estimate before tax'}</span>
        <output htmlFor={fields} aria-labelledby="estimate-label" className={total ? 'text-xl font-semibold tabular-nums text-primary' : 'text-sm'}>
          {total ?? (fr ? 'Entrez un nombre entier de places, au moins une au total.' : 'Enter whole numbers with at least one seat in total.')}
        </output>
      </div>
    </section>
  );
}
