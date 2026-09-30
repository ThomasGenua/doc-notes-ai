import { CalendarDays, UserPlus } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { useUiTranslation } from '@/hooks/useUiTranslation';

interface FirstVisitGuideProps {
  onAddPatient: () => void;
  onOpenSchedule: () => void;
}

/**
 * What to do first, for a clinician whose practice is still empty.
 *
 * A new account landed on a dashboard of zeros whose first quick action was
 * "New Appointment" — which cannot be booked until a patient exists, and
 * nothing said so. The four steps are the pilot's own sequence, in the words
 * the screens use, so each one names the button the clinician will look for.
 * Shown only while there are no patients; it goes away with the first one.
 */
export function FirstVisitGuide({ onAddPatient, onOpenSchedule }: FirstVisitGuideProps) {
  const ui = useUiTranslation();
  const steps = [
    ui('Add the patient.'),
    ui("Book them on today's schedule and check them in."),
    ui("Press Start Encounter, confirm the patient's consent, and record."),
    ui('Review the draft, sign it, and record the handoff to your EMR.'),
  ];
  return (
    <Card data-testid="first-visit-guide" className="border-primary/40">
      <CardHeader className="pb-3">
        <CardTitle className="text-lg">{ui('Your first visit')}</CardTitle>
        <p className="text-sm text-muted-foreground">{ui('Nothing is in your practice yet. A visit goes like this:')}</p>
      </CardHeader>
      <CardContent className="space-y-4">
        <ol className="space-y-2 text-sm">
          {steps.map((step, i) => (
            <li key={step} className="flex gap-3">
              <span
                aria-hidden="true"
                className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-semibold text-primary"
              >
                {i + 1}
              </span>
              <span className="pt-0.5">{step}</span>
            </li>
          ))}
        </ol>
        <div className="flex flex-wrap gap-2">
          <Button onClick={onAddPatient}>
            <UserPlus className="w-4 h-4 mr-2" />
            {ui('Add a patient')}
          </Button>
          <Button variant="outline" onClick={onOpenSchedule}>
            <CalendarDays className="w-4 h-4 mr-2" />
            {ui("Open today's schedule")}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
