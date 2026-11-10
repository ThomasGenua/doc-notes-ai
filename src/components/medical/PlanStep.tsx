import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useUiLanguage, useUiTranslation } from '@/hooks/useUiTranslation';
import { api, type BillingStatus } from '@/lib/api/client';
import { formatUiPrice } from '@/lib/clinicTime';

interface Props {
  /** Into the workspace. */
  onContinue: () => void;
  /** Into the workspace, on the Subscription screen. */
  onSeePlans: () => void;
}

/**
 * The step after setup: what the account has, and what it costs afterwards.
 *
 * Setup used to end in the workspace with nothing said about a plan. An
 * account without one then met a refusal on its first real action, and one on
 * free notes had no way to know how many there were or what happened after.
 * Said here once, before the first visit, with the choice left to them.
 *
 * Never in the way: an account that already has a subscription goes straight
 * through, and so does one whose plan cannot be read, because a billing
 * service that is slow must not keep a clinician out of a finished setup.
 */
export function PlanStep({ onContinue, onSeePlans }: Props) {
  const ui = useUiTranslation();
  const language = useUiLanguage();
  const [plan, setPlan] = useState<BillingStatus | null>(null);

  useEffect(() => {
    let active = true;
    void api.billing.status().then((result) => {
      if (!active) return;
      const loaded = result.error ? null : result.data;
      const offersTrial = loaded?.access.reason === 'trial' && loaded.trial !== null;
      if (!loaded || !(offersTrial || loaded.access.reason === 'no_plan')) onContinue();
      else setPlan(loaded);
    });
    return () => { active = false; };
    // Asked once, when the step opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!plan) return <p role="status" className="p-8">{ui('Checking your plan…')}</p>;

  const price = (key: 'pro_monthly' | 'pro_yearly') => {
    const found = plan.plans.find((p) => p.key === key);
    return found ? formatUiPrice(found.amount, found.currency, language) : null;
  };
  const monthly = price('pro_monthly');
  const yearly = price('pro_yearly');
  const trial = plan.access.reason === 'trial' ? plan.trial : null;

  return (
    <main className="min-h-dvh bg-background p-4 sm:p-8">
      <Card className="mx-auto max-w-xl">
        <CardHeader>
          <p className="text-sm font-medium text-primary">{ui('Setup saved')}</p>
          <CardTitle className="text-2xl">
            {trial ? ui('Your first {count} notes are free', { count: trial.noteLimit }) : ui('Choose a plan to start documenting')}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-5">
          {trial ? (
            <>
              <p>{ui('Record real visits and read the notes before you decide. No card is needed to start. When the free notes are used, you can still read, edit and sign what you wrote.')}</p>
              {monthly && yearly && (
                <p className="text-sm text-muted-foreground">{ui('After that, GPTDoc is {monthly} a month or {yearly} a year.', { monthly, yearly })}</p>
              )}
              <div className="flex flex-wrap gap-3">
                <Button variant="medical" onClick={onContinue}>{ui('Start with my free notes')}</Button>
                <Button variant="outline" onClick={onSeePlans}>{ui('See plans')}</Button>
              </div>
            </>
          ) : (
            <>
              <p>
                {monthly && yearly
                  ? ui('GPTDoc is {monthly} a month or {yearly} a year. You can look around first, but notes and the scribe need a plan.', { monthly, yearly })
                  : ui('Notes and the scribe need a plan. You can look around first.')}
              </p>
              <div className="flex flex-wrap gap-3">
                <Button variant="medical" onClick={onSeePlans}>{ui('See plans')}</Button>
                <Button variant="outline" onClick={onContinue}>{ui('Look around first')}</Button>
              </div>
            </>
          )}
        </CardContent>
      </Card>
    </main>
  );
}
