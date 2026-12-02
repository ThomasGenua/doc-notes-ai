import { useCallback, useEffect, useRef, useState } from "react";
import { Check, CreditCard, Loader2, RefreshCw } from "lucide-react";
import { useSearchParams } from "react-router-dom";
import { WorkspaceTitle } from "./WorkspaceTitle";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { api, type BillingPlan, type BillingStatus } from "@/lib/api/client";
import { toast } from "sonner";

export function SubscriptionView() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [billingReturn] = useState(() => searchParams.get("billing"));
  const successPolls = useRef(0);
  const [billing, setBilling] = useState<BillingStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    const result = await api.billing.status();
    setLoading(false);
    if (result.error || !result.data) {
      setError("We couldn't load your subscription. Try again in a moment.");
      return;
    }
    setError(null);
    setBilling(result.data);
  }, []);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    if (billingReturn === "success") toast.success("Checkout completed. Your plan will update as soon as Stripe confirms it.");
    if (billingReturn === "cancelled") toast.info("Checkout was cancelled. No subscription was created.");
    if (billingReturn && searchParams.has("billing")) {
      const next = new URLSearchParams(searchParams);
      next.delete("billing");
      setSearchParams(next, { replace: true });
    }
  }, [billingReturn, searchParams, setSearchParams]);

  const checkout = async (plan: 'pro_monthly' | 'pro_yearly' = 'pro_monthly') => {
    setBusy(plan);
    const result = await api.billing.checkout(plan);
    setBusy(null);
    if (result.error || !result.data?.url) {
      toast.error(result.error?.message ?? "Checkout could not be opened.");
      return;
    }
    window.location.assign(result.data.url);
  };

  const openPortal = async () => {
    setBusy("portal");
    const result = await api.billing.portal();
    setBusy(null);
    if (result.error || !result.data?.url) {
      toast.error(result.error?.message ?? "Billing settings could not be opened.");
      return;
    }
    window.location.assign(result.data.url);
  };

  const subscriptionStatus = billing?.subscription.status ?? "inactive";
  const hasEstablishedSubscription = ["active", "past_due", "unpaid", "paused"].includes(subscriptionStatus);
  const currentKey = hasEstablishedSubscription ? billing?.subscription.plan_key ?? null : null;
  const currentPlan = billing?.plans.find((plan) => plan.key === currentKey);
  const notesLimit = currentPlan?.monthlyNoteLimit ?? null;
  const usagePercent = notesLimit ? Math.min(100, (billing?.usage.notesUsed ?? 0) / notesLimit * 100) : 0;
  const audioLimit = currentPlan?.monthlyAudioMinutes ?? null;
  const audioMinutesUsed = Math.ceil((billing?.usage.audioSecondsUsed ?? 0) / 60);
  const audioUsagePercent = audioLimit ? Math.min(100, audioMinutesUsed / audioLimit * 100) : 0;

  useEffect(() => {
    if (billingReturn !== "success" || hasEstablishedSubscription || loading || successPolls.current >= 6) return;
    const timer = window.setTimeout(() => {
      successPolls.current += 1;
      void load();
    }, 1500);
    return () => window.clearTimeout(timer);
  }, [billingReturn, hasEstablishedSubscription, loading, load]);

  return (
    <div className="flex-1 overflow-y-auto p-4 md:p-8">
      <div className="mx-auto max-w-5xl space-y-6">
        <div>
          <p className="eyebrow mb-2 text-primary">Account</p>
          <WorkspaceTitle icon={CreditCard} tone="tone-sun" title="Subscription" description="Manage GPTDoc software access. All subscription prices are billed in Canadian dollars (CAD). This is separate from patient or medical billing." />
        </div>

        <Card className="border-mint-ink/20 bg-mint-wash/50">
          <CardHeader className="flex flex-row items-start justify-between gap-4">
            <div>
              <CardTitle className="text-lg">Current plan</CardTitle>
              <p className="mt-1 text-sm text-muted-foreground">{loading ? "Loading…" : `GPTDoc ${currentPlan?.name ?? "No active plan"}`}</p>
            </div>
            {loading ? (
              <Badge variant="secondary" className="gap-1"><Loader2 className="h-3 w-3 animate-spin" />Loading</Badge>
            ) : (
              <Badge variant="secondary" className="capitalize">{hasEstablishedSubscription ? subscriptionStatus : "inactive"}</Badge>
            )}
          </CardHeader>
          <CardContent className="space-y-4">
            {notesLimit && <div><div className="mb-2 flex justify-between text-sm"><span>AI notes this month</span><span className="text-muted-foreground">{billing?.usage.notesUsed ?? 0} of {notesLimit}</span></div><Progress value={usagePercent} /></div>}
            {audioLimit && <div><div className="mb-2 flex justify-between text-sm"><span>Transcription this month</span><span className="text-muted-foreground">{audioMinutesUsed} of {audioLimit} minutes</span></div><Progress value={audioUsagePercent} /></div>}
            {billing?.subscription.current_period_end && <p className="text-sm text-muted-foreground">{billing.subscription.cancel_at_period_end ? "Access ends" : "Renews"} {new Date(billing.subscription.current_period_end).toLocaleDateString()}.</p>}
            {billing?.portalAvailable && (
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" onClick={openPortal} disabled={busy !== null}>{busy === "portal" && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Manage billing</Button>
                <Button variant="outline" onClick={openPortal} disabled={busy !== null}>Pause subscription</Button>
                <Button variant="outline" className="text-destructive hover:text-destructive" onClick={openPortal} disabled={busy !== null}>Cancel subscription</Button>
              </div>
            )}
          </CardContent>
        </Card>

        {error ? <div role="alert" className="flex items-center justify-between gap-4 rounded-xl border border-destructive/30 bg-destructive/5 p-4 text-sm"><span>{error}</span><Button size="sm" variant="outline" onClick={load}><RefreshCw className="mr-2 h-4 w-4" />Retry</Button></div> : loading ? <div className="h-64 animate-pulse rounded-xl bg-muted" /> : <div className="grid gap-4 lg:grid-cols-2">{billing?.plans.filter((plan) => plan.key === 'pro_monthly' || plan.key === 'pro_yearly').map((plan) => <PlanCard key={plan.key} plan={plan} current={plan.key === currentKey} checkoutAvailable={billing.checkoutAvailable} busy={busy} onCheckout={() => checkout(plan.key === 'pro_yearly' ? 'pro_yearly' : 'pro_monthly')} onManage={openPortal} />)}</div>}

        <div className="rounded-xl border border-border bg-card p-4 shadow-none">
          <div className="flex items-start gap-3">
            <CreditCard className="mt-0.5 h-5 w-5 text-muted-foreground" />
            <div>
              <h2 className="font-medium text-foreground">Secure subscription billing</h2>
              <p className="mt-1 text-sm text-muted-foreground">
                Checkout and payment management are handled by Stripe. GPTDoc never receives your complete card details. No medical billing, claims, or reimbursement features are included here.
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function PlanCard({ plan, current, checkoutAvailable, busy, onCheckout, onManage }: { plan: BillingPlan; current: boolean; checkoutAvailable: boolean; busy: string | null; onCheckout: () => void; onManage: () => void }) {
  const interval = plan.interval;
  return (
    <Card className={current ? "border-primary/60 bg-mint-wash/30" : "border-violet-ink/20"}>
      <CardHeader>
        <div className="flex items-center justify-between gap-3">
          <CardTitle>{plan.name}</CardTitle>
          {current && <Badge>Current</Badge>}
        </div>
        <div className="pt-2"><span className="mr-1 text-sm font-semibold uppercase text-muted-foreground">{plan.currency}</span><span className="font-display text-4xl font-bold tabular-nums tracking-tight">${plan.amount}</span>{interval && <span className="text-sm text-muted-foreground"> / {interval}</span>}</div>
      </CardHeader>
      <CardContent className="space-y-4">
        <ul className="space-y-2 text-sm">
          {plan.features.map((feature) => <li key={feature} className="flex gap-2"><Check className="mt-0.5 h-4 w-4 shrink-0 text-primary" />{feature}</li>)}
        </ul>
        {current ? <Button className="w-full" variant="outline" disabled={busy !== null} onClick={onManage}>{busy === "portal" && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Manage plan</Button> : <Button className="w-full" variant="medical" disabled={!checkoutAvailable || busy !== null} onClick={onCheckout}>{busy === "checkout" && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{checkoutAvailable ? "Subscribe" : "Checkout not configured"}</Button>}
      </CardContent>
    </Card>
  );
}
