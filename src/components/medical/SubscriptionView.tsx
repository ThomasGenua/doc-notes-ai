import { useAccountCapabilities } from '@/lib/accountCapabilities';
import { useCallback, useEffect, useRef, useState } from "react";
import { Check, CreditCard, Loader2, RefreshCw } from "lucide-react";
import { useSearchParams } from "react-router-dom";
import { WorkspaceTitle } from "./WorkspaceTitle";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { api, type BillingPlan, type BillingStatus } from "@/lib/api/client";
import { useLanguage } from "@/hooks/useLanguage";
import { trialCta } from "@/hooks/useTrialOffer";
import { toast } from "sonner";

const frenchFeatures: Record<string, string> = {
  'AI scribe': 'Scribe IA',
  'Consultation recording and transcription': 'Enregistrement et transcription des consultations',
  'Structured notes to review and finalize': 'Notes structurées à réviser et à finaliser',
  'Consultation history': 'Historique des consultations',
  'Professional verification': 'Vérification professionnelle',
  'Typed notes': 'Saisie de notes au clavier',
  'AI conversion to structured notes': 'Conversion des notes en notes structurées par IA',
  'Schedule and check-in': 'Horaire et accueil des patients',
  'Notes management': 'Gestion des notes',
};
const frenchStatus: Record<string, string> = {
  active: 'Actif', past_due: 'Paiement en retard', unpaid: 'Impayé', paused: 'En pause',
};

function planRate(plan: BillingPlan, fr: boolean) {
  return fr ? `${plan.amount} $ ${plan.currency}/${plan.interval === 'year' ? 'an' : 'mois'}`
    : `${plan.currency} $${plan.amount}/${plan.interval}`;
}

interface Props {
  hasAccess?: boolean;
  refreshAccess?: () => void;
}

export function SubscriptionView({ hasAccess, refreshAccess }: Props) {
  const { language } = useLanguage();
  const fr = language === 'fr';
  const { accountType, scribe } = useAccountCapabilities();
  const staff = accountType === 'admin_staff';
  const [searchParams, setSearchParams] = useSearchParams();
  const [billingReturn] = useState(() => searchParams.get("billing"));
  const successPolls = useRef(0);
  const [billing, setBilling] = useState<BillingStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    const result = await api.billing.status();
    setLoading(false);
    setError(Boolean(result.error || !result.data));
    if (result.data) setBilling(result.data);
  }, []);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    if (!billingReturn || !searchParams.has("billing")) return;
    if (billingReturn === "success") toast.success(fr ? "Inscription terminée. Votre forfait sera actualisé dès la confirmation de Stripe." : "Checkout completed. Your plan will update as soon as Stripe confirms it.");
    if (billingReturn === "cancelled") toast.info(fr ? "Vous avez quitté la page de paiement." : "You left checkout.");
    const next = new URLSearchParams(searchParams);
    next.delete("billing");
    setSearchParams(next, { replace: true });
  }, [billingReturn, fr, searchParams, setSearchParams]);

  const checkout = async (plan: BillingPlan['key']) => {
    setBusy(plan);
    const result = await api.billing.checkout(plan);
    setBusy(null);
    if (!result.data?.url) {
      toast.error(fr ? "Impossible d’ouvrir la page de paiement." : result.error?.message ?? "Checkout could not be opened.");
      void load();
      return;
    }
    window.location.assign(result.data.url);
  };

  const openPortal = async () => {
    setBusy("portal");
    const result = await api.billing.portal();
    setBusy(null);
    if (!result.data?.url) {
      toast.error(fr ? "Impossible d’ouvrir le portail de facturation." : result.error?.message ?? "Billing settings could not be opened.");
      return;
    }
    window.location.assign(result.data.url);
  };

  const sub = billing?.subscription;
  const status = sub?.status ?? 'inactive';
  const trialing = status === 'trialing';
  const established = ['active', 'trialing', 'past_due', 'unpaid', 'paused'].includes(status);
  const plans = billing?.plans.filter(plan => (staff && plan.key.startsWith('admin_')) || (accountType === 'doctor' && plan.key.startsWith('pro_'))) ?? [];
  const currentPlan = established ? plans.find(plan => plan.key === sub?.plan_key) : undefined;
  const days = established ? 0 : billing?.trialDays ?? 0;
  const formatDate = (value: Date | string) => new Date(value).toLocaleDateString(fr ? 'fr-CA' : 'en-CA', { dateStyle: 'long' });
  const firstCharge = formatDate(new Date(Date.now() + days * 86_400_000));
  const end = sub?.cancel_at_period_end ? sub.current_period_end ?? sub.trial_end : sub?.trial_end ?? sub?.current_period_end;
  const notesLimit = currentPlan?.monthlyNoteLimit;
  const notesUsed = billing?.usage.notesUsed ?? 0;
  const audioLimit = currentPlan?.monthlyAudioMinutes;
  const audioUsed = Math.ceil((billing?.usage.audioSecondsUsed ?? 0) / 60);
  const accountLabel = staff ? (fr ? 'Personnel administratif' : 'Admin staff') : (fr ? 'Médecins' : 'Doctors');
  const currentLabel = fr ? 'Forfait actuel' : 'Current plan';
  const statusLabel = trialing ? (fr ? 'Essai gratuit' : 'Free trial') : established ? (fr ? frenchStatus[status] : status) : (fr ? 'Inactif' : 'Inactive');

  useEffect(() => {
    if (billingReturn !== "success" || established || loading || successPolls.current >= 6) return;
    const timer = window.setTimeout(() => {
      successPolls.current += 1;
      void load();
    }, 1500);
    return () => window.clearTimeout(timer);
  }, [billingReturn, established, loading, load]);
  useEffect(() => {
    if (hasAccess === false && currentPlan && (status === 'active' || trialing)) refreshAccess?.();
  }, [hasAccess, currentPlan, refreshAccess, status, trialing]);

  return (
    <div className="flex-1 overflow-y-auto p-4 md:p-8">
      <div className="mx-auto max-w-5xl space-y-6">
        <div>
          <p className="eyebrow mb-2 text-primary">{fr ? 'Compte' : 'Account'}</p>
          <WorkspaceTitle icon={CreditCard} tone="tone-sun" title={fr ? 'Abonnement' : 'Subscription'}
            description={fr ? 'Gérez votre abonnement GPTDoc. Tous les prix sont en dollars canadiens (CAD).' : 'Manage your GPTDoc subscription. All prices are in Canadian dollars (CAD).'} />
        </div>
        <Card className="border-mint-ink/20 bg-mint-wash/50">
          <CardHeader className="flex flex-row items-start justify-between gap-4">
            <div>
              <CardTitle className="text-lg">{currentLabel}</CardTitle>
              <p className="mt-1 text-sm text-muted-foreground">{loading ? (fr ? 'Chargement…' : 'Loading…') : currentPlan ?
                (fr ? `${accountLabel} · ${currentPlan.interval === 'year' ? 'Annuel' : 'Mensuel'}` : currentPlan.name)
                : established ? (fr ? 'Contactez le soutien pour adapter ce forfait à votre type de compte.' : 'Your billing plan differs from your account type. Contact support to change plans.')
                : (fr ? 'Aucun forfait actif' : 'No active plan')}</p>
            </div>
            <Badge variant="secondary" className="gap-1 capitalize">{loading ? <Loader2 aria-label={fr ? 'Chargement' : 'Loading'} className="h-3 w-3 animate-spin" /> : statusLabel}</Badge>
          </CardHeader>
          <CardContent className="space-y-4">
            {trialing && end && (sub.cancel_at_period_end
              ? <p>{fr ? `Essai gratuit — accès jusqu’au ${formatDate(end)}. Votre abonnement est en cours de résiliation.` : `Free trial — access ends ${formatDate(end)}. Your subscription is scheduled to cancel.`}</p>
              : currentPlan && <p>{fr ? `Essai gratuit — prend fin le ${formatDate(end)}, puis ${planRate(currentPlan, true)}.` : `Free trial — ends ${formatDate(end)}, then ${planRate(currentPlan, false)}.`}</p>)}
            {!!notesLimit && <div><div className="mb-2 flex justify-between text-sm"><span>{fr ? 'Notes IA ce mois-ci' : 'AI notes this month'}</span><span>{notesUsed} / {notesLimit}</span></div><Progress value={Math.min(100, notesUsed / notesLimit * 100)} /></div>}
            {scribe && !!audioLimit && <div><div className="mb-2 flex justify-between text-sm"><span>{fr ? 'Transcription ce mois-ci' : 'Transcription this month'}</span><span>{audioUsed} / {audioLimit} min</span></div><Progress value={Math.min(100, audioUsed / audioLimit * 100)} /></div>}
            {!trialing && sub?.current_period_end && established && <p className="text-sm text-muted-foreground">{sub.cancel_at_period_end ? (fr ? 'Fin de l’accès le' : 'Access ends') : (fr ? 'Renouvellement le' : 'Renews')} {formatDate(sub.current_period_end)}.</p>}
            {billing?.portalAvailable && (
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" onClick={openPortal} disabled={busy !== null}>{busy === "portal" && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{fr ? 'Gérer la facturation' : 'Manage billing'}</Button>
                {!trialing && <Button variant="outline" onClick={openPortal} disabled={busy !== null}>{fr ? 'Suspendre l’abonnement' : 'Pause subscription'}</Button>}
                <Button variant="outline" className="text-destructive hover:text-destructive" onClick={openPortal} disabled={busy !== null}>{fr ? 'Annuler l’abonnement' : 'Cancel subscription'}</Button>
              </div>
            )}
          </CardContent>
        </Card>

        {error ? <div role="alert" className="flex items-center justify-between gap-4 rounded-xl border border-destructive/30 bg-destructive/5 p-4 text-sm">
          <span>{fr ? 'Impossible de charger votre abonnement.' : "We couldn't load your subscription."}</span>
          <Button size="sm" variant="outline" onClick={load}><RefreshCw className="mr-2 h-4 w-4" />{fr ? 'Réessayer' : 'Retry'}</Button>
        </div> : loading ? <div className="h-64 animate-pulse rounded-xl bg-muted" /> : billing && (
          <Card className="max-w-2xl border-violet-ink/20">
            <CardHeader><CardTitle>{accountLabel}</CardTitle></CardHeader>
            <CardContent className="space-y-5">
              <ul className="space-y-2 text-sm">
                {plans.find(plan => plan.interval === 'month')?.features.map(feature => (
                  <li key={feature} className="flex gap-2"><Check className="size-4 shrink-0 text-primary" />{fr ? frenchFeatures[feature] ?? feature : feature}</li>
                ))}
              </ul>
              {days > 0 && <p className="text-sm">{fr ? 'Carte requise. Un seul essai par compte. Annulez avant la fin de l’essai pour éviter tout prélèvement.' : 'Card required. One trial per account. Cancel before the trial ends to avoid a charge.'}</p>}
              {plans.map(plan => (
                <div key={plan.key} className="flex flex-wrap items-center justify-between gap-3 border-t pt-4">
                  <div>
                    <p><strong>{fr ? `${plan.amount} $ ${plan.currency}` : <>{plan.currency} <span>${plan.amount}</span></>}</strong> / {fr ? (plan.interval === 'year' ? 'an' : 'mois') : plan.interval}</p>
                    {days > 0 && <p className="mt-1 text-sm text-muted-foreground">{fr
                      ? `Si vous commencez aujourd’hui, la facturation automatique de ${planRate(plan, true)} débutera le ${firstCharge}.`
                      : `If you start today, automatic billing at ${planRate(plan, false)} starts on ${firstCharge}.`}</p>}
                  </div>
                  {plan.key === currentPlan?.key ? <Badge>{currentLabel}</Badge> : !established && (
                    <Button variant="medical" className="h-auto max-w-full whitespace-normal text-center" disabled={!billing.checkoutAvailable || busy !== null} onClick={() => checkout(plan.key)}>
                      {busy === plan.key && <Loader2 className="mr-1 size-4 animate-spin" />}
                      {days > 0 ? trialCta(days, fr) : plan.interval === 'year' ? (fr ? 'S’abonner à l’année' : 'Subscribe annually') : (fr ? 'S’abonner au mois' : 'Subscribe monthly')}
                    </Button>
                  )}
                </div>
              ))}
              {(days > 0 || trialing) && <p className="text-xs text-muted-foreground">{fr ? 'Les tarifs affichés excluent les réductions et les taxes applicables.' : 'Plan prices shown are before discounts and applicable taxes.'}</p>}
              {!billing.checkoutAvailable && !established && <p role="status" className="text-sm text-muted-foreground">
                {fr ? `Le paiement pour le forfait « ${accountLabel} » n’est pas encore configuré.` : `Checkout for ${accountLabel} is not configured yet.`}
              </p>}
            </CardContent>
          </Card>
        )}

        <div className="rounded-xl border border-border bg-card p-4 shadow-none">
          <div className="flex items-start gap-3">
            <CreditCard className="mt-0.5 h-5 w-5 text-muted-foreground" />
            <div>
              <h2 className="font-medium text-foreground">{fr ? 'Facturation sécurisée de l’abonnement' : 'Secure subscription billing'}</h2>
              <p className="mt-1 text-sm text-muted-foreground">{fr ? 'Stripe gère les paiements et les données de votre carte. Cette page concerne votre abonnement au logiciel.' : 'Stripe handles checkout and card details. This page covers your software subscription.'}</p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
