import { useEffect, useState } from 'react';
import { api } from '@/lib/api/client';

export function useTrialOffer(enabled = true) {
  const [days, setDays] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    let current = true;
    void api.billing.offer().then(({ data }) => {
      if (current) setDays(data?.trialDays ?? 0);
    });
    return () => { current = false; };
  }, [enabled]);
  return days;
}

export function trialDurationFr(days: number) {
  return `${days} ${days === 1 ? 'jour' : 'jours'}`;
}

export function trialCta(days: number, fr: boolean) {
  return fr ? `Commencer l’essai gratuit de ${trialDurationFr(days)}` : `Start ${days}-day free trial`;
}

export function trialTerms(days: number, fr: boolean) {
  return fr
    ? `Chaque compte a droit à un seul essai gratuit de ${trialDurationFr(days)}, lors de son premier abonnement. Une carte est requise. À la fin de l’essai, Stripe débite automatiquement le prix du forfait choisi, sauf si vous annulez avant cette date.`
    : `Each account gets one ${days}-day free trial with its first subscription. A card is required. Stripe automatically charges your chosen plan when the trial ends unless you cancel beforehand.`;
}
