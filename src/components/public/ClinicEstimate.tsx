import { useState } from 'react';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { clinicTotal, type PublicPrices } from '@/lib/publicPrices';

/** A whole number of people from what was typed, within what a clinic can buy seats for. */
const people = (typed: string, least: number) => Math.min(500, Math.max(least, Math.floor(Number(typed)) || least));

/**
 * What a clinic would pay a month, from the prices checkout will charge.
 * Two prices per person leave the reader to do the sum; this does it.
 * Nothing is shown while the clinic price is not confirmed.
 */
export function ClinicEstimate({ language, prices }: { language: string; prices: PublicPrices }) {
  const fr = language === 'fr';
  // Kept as typed, so a number can be cleared and typed again: replacing an empty
  // box with "1" as soon as it was empty turned a 5 typed next into 15.
  const [clinicians, setClinicians] = useState('2');
  const [staff, setStaff] = useState('1');
  const total = clinicTotal(language, prices, people(clinicians, 1), prices.clinic_staff_monthly ? people(staff, 0) : 0);
  if (!total) return null;
  return (
    <section aria-labelledby="clinic-estimate" className="rounded-2xl border border-border bg-muted/30 p-6">
      <h2 id="clinic-estimate" className="text-xl font-semibold">{fr ? 'Ce que paierait votre clinique' : 'What your clinic would pay'}</h2>
      <div className="mt-4 flex flex-wrap items-end gap-4">
        <div className="w-32 space-y-1">
          <Label htmlFor="estimate-clinicians">{fr ? 'Cliniciens' : 'Clinicians'}</Label>
          <Input id="estimate-clinicians" type="number" inputMode="numeric" min={1} max={500} value={clinicians} onChange={(event) => setClinicians(event.target.value)} onBlur={() => setClinicians(String(people(clinicians, 1)))} />
        </div>
        {prices.clinic_staff_monthly && (
          <div className="w-32 space-y-1">
            <Label htmlFor="estimate-staff">{fr ? 'Personnel' : 'Office staff'}</Label>
            <Input id="estimate-staff" type="number" inputMode="numeric" min={0} max={500} value={staff} onChange={(event) => setStaff(event.target.value)} onBlur={() => setStaff(String(people(staff, 0)))} />
          </div>
        )}
        <p className="text-2xl font-semibold"><output htmlFor="estimate-clinicians estimate-staff">{total}</output></p>
      </div>
      <p className="mt-3 text-sm text-muted-foreground">{fr ? 'Avant taxes. Le propriétaire de la clinique peut changer le nombre de places par la suite.' : 'Before taxes. The clinic’s owner can change the number of seats later.'}</p>
    </section>
  );
}
