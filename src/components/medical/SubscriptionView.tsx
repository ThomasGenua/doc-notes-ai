import { useCallback, useEffect, useRef, useState } from "react";
import { Check, CreditCard, Loader2, RefreshCw } from "lucide-react";
import { useSearchParams } from "react-router-dom";
import { ChannelStatements } from './ChannelStatements';
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { useUiLanguage, useUiTranslation } from "@/hooks/useUiTranslation";
import { api, type BillingStatus } from "@/lib/api/client";
import { formatUiInstantDate, formatUiPrice } from "@/lib/clinicTime";
import { planNotice } from "@/lib/planAccess";
import { planStatusStore } from "@/lib/planStatusStore";
import { toast } from "sonner";
import { ClinicPlanCard } from "./ClinicPlanCard";
import { OfficeStaffCard } from "./OfficeStaffCard";
import { StartClinicCard } from "./StartClinicCard";

/** How the subscription's state is named. Anything else reads as inactive. */
const STATUS_LABELS = {
  active: "Active",
  past_due: "Payment due",
  unpaid: "Unpaid",
  paused: "Paused",
  canceled: "Ended",
  inactive: "Inactive",
} as const;

/**
 * The plan's features arrive from the server as English sentences. Those it
 * sends today are named here so they can be translated; one added later is
 * shown as it was sent, which is better than not shown.
 */
const FEATURE_LABELS: Record<string, string> = {
  "Unlimited AI clinical notes": "Unlimited AI clinical notes",
  "Unlimited consultation transcription": "Unlimited consultation transcription",
  "Consultation history": "Consultation history",
  "Doctor review and finalization": "Doctor review and finalization",
  "Priority support": "Priority support",
  "Everything in monthly": "Everything in monthly",
  "Two months free vs monthly billing": "Two months free vs monthly billing",
};

export function SubscriptionView() {
  const ui = useUiTranslation();
  const language = useUiLanguage();
  const [searchParams, setSearchParams] = useSearchParams();
  const [billingReturn] = useState(() => searchParams.get("billing"));
  const [checkoutSession] = useState(() => searchParams.get("session_id"));
  const successPolls = useRef(0);
  const [billing, setBilling] = useState<BillingStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  // Paid, on top of a subscription that was already active: both will be charged.
  const [paidTwice, setPaidTwice] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    const result = await api.billing.status();
    setLoading(false);
    if (result.error || !result.data) {
      setFailed(true);
      return;
    }
    setFailed(false);
    setBilling(result.data);
    // The notice in the shell and the scribe read the same answer.
    planStatusStore.set(result.data);
  }, []);

  useEffect(() => {
    void (async () => {
      // Back from checkout: have the server apply the payment now. Stripe's own
      // report usually arrives within seconds, but a doctor who has just paid
      // should not be looking at "no plan" while it does.
      if (billingReturn === "success" && checkoutSession) {
        const confirmed = await api.billing.confirm(checkoutSession);
        if (confirmed.data?.duplicate) setPaidTwice(true);
        else if (confirmed.data?.confirmed) toast.success(ui("Payment confirmed. Your plan is active."));
        else toast.success(ui("Checkout completed. Your plan will update as soon as Stripe confirms it."));
      } else if (billingReturn === "success") {
        toast.success(ui("Checkout completed. Your plan will update as soon as Stripe confirms it."));
      }
      await load();
    })();
    // Once, for the page this screen was opened from.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (billingReturn === "cancelled") toast.info(ui("Checkout was cancelled. No subscription was created."));
    if (searchParams.has("billing") || searchParams.has("session_id")) {
      const next = new URLSearchParams(searchParams);
      next.delete("billing");
      next.delete("session_id");
      setSearchParams(next, { replace: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [billingReturn, searchParams, setSearchParams]);

  const checkout = async (plan: "pro_monthly" | "pro_yearly" = "pro_monthly") => {
    setBusy(plan);
    const result = await api.billing.checkout(plan);
    setBusy(null);
    if (result.error || !result.data?.url) {
      toast.error(result.error?.message ?? ui("Checkout could not be opened."));
      return;
    }
    window.location.assign(result.data.url);
  };

  const openPortal = async () => {
    setBusy("portal");
    const result = await api.billing.portal();
    setBusy(null);
    if (result.error || !result.data?.url) {
      toast.error(result.error?.message ?? ui("Billing settings could not be opened."));
      return;
    }
    window.location.assign(result.data.url);
  };

  const [interval, setInterval] = useState<"month" | "year">("month");
  const subscriptionStatus = billing?.subscription.status ?? "inactive";
  const hasEstablishedSubscription = ["active", "past_due", "unpaid", "paused"].includes(subscriptionStatus);
  const currentKey = hasEstablishedSubscription ? billing?.subscription.plan_key ?? null : null;
  const currentPlan = billing?.plans.find((plan) => plan.key === currentKey);
  const notesLimit = currentPlan?.monthlyNoteLimit ?? null;
  const usagePercent = notesLimit ? Math.min(100, (billing?.usage.notesUsed ?? 0) / notesLimit * 100) : 0;
  const audioLimit = currentPlan?.monthlyAudioMinutes ?? null;
  const audioMinutesUsed = Math.ceil((billing?.usage.audioSecondsUsed ?? 0) / 60);
  const audioUsagePercent = audioLimit ? Math.min(100, audioMinutesUsed / audioLimit * 100) : 0;
  const notice = planNotice(billing);
  const trial = !hasEstablishedSubscription ? billing?.trial ?? null : null;
  const clinicCovered = !currentPlan && billing?.access.reason === "clinic";

  const proMonthly = billing?.plans.find((plan) => plan.key === "pro_monthly");
  const proYearly = billing?.plans.find((plan) => plan.key === "pro_yearly");

  useEffect(() => {
    // Annual is optional: without a listed annual price the screen offers the
    // monthly plan only, including for an existing annual subscriber.
    setInterval(currentKey === "pro_yearly" && proYearly ? "year" : "month");
  }, [currentKey, proYearly]);
  const selectedPlan = interval === "year" ? proYearly : proMonthly;
  const selectedKey: "pro_monthly" | "pro_yearly" = interval === "year" ? "pro_yearly" : "pro_monthly";
  const selectedIsCurrent = currentKey === selectedKey;
  const price = (plan: { amount: number; currency: string }) => formatUiPrice(plan.amount, plan.currency, language);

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
          <p className="text-sm font-medium uppercase tracking-[0.18em] text-primary">{ui("Account")}</p>
          <h1 className="mt-1 text-2xl font-semibold text-foreground">{ui("Subscription")}</h1>
          <p className="mt-1 text-sm text-muted-foreground">{ui("Manage GPTDoc software access. Prices use the billing currency for your practice.")}</p>
        </div>

        {paidTwice && (
          <p role="alert" className="rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm">
            {ui("There was already an active subscription for this, so there are now two and both will be charged.")}{" "}
            <a className="font-medium underline" href="/contact">{ui("Contact support to have one cancelled.")}</a>
          </p>
        )}

        <Card className="border-primary/20">
          <CardHeader className="flex flex-row items-start justify-between gap-4">
            <div>
              <CardTitle className="text-lg">{ui("Current plan")}</CardTitle>
              <p className="mt-1 text-sm text-muted-foreground">
                {loading ? ui("Loading…") : ui(currentPlan || hasEstablishedSubscription ? "GPTDoc Professional" : clinicCovered ? "Clinic plan" : trial ? "Free trial" : "No active plan")}
              </p>
            </div>
            {loading ? (
              <Badge variant="secondary" className="gap-1"><Loader2 className="h-3 w-3 animate-spin" />{ui("Loading")}</Badge>
            ) : clinicCovered ? (
              <Badge variant="secondary">{ui("Active")}</Badge>
            ) : trial ? (
              <Badge variant="secondary">{ui(trial.notesLeft > 0 ? "Free trial" : "Ended")}</Badge>
            ) : (
              <Badge variant="secondary">{ui(STATUS_LABELS[subscriptionStatus as keyof typeof STATUS_LABELS] ?? "Inactive")}</Badge>
            )}
          </CardHeader>
          <CardContent className="space-y-4">
            {trial && (
              <div>
                <p className="mb-2 text-sm">{ui("Free notes used: {used} of {limit}", { used: Math.min(trial.notesUsed, trial.noteLimit), limit: trial.noteLimit })}</p>
                <Progress value={Math.min(100, trial.notesUsed / trial.noteLimit * 100)} />
                <p className="mt-3 text-sm text-muted-foreground">
                  {notice?.kind === "trial" && ui("No card is needed. Subscribe at any time to keep documenting after your free notes.")}
                  {notice?.kind === "trial_finishing" && (notice.finishUntil
                    ? ui("Your free notes are used. You can still edit and sign what you wrote until {date}. Subscribe to document new visits.", { date: formatUiInstantDate(notice.finishUntil, language) })
                    : ui("Your free notes are used. You can still edit and sign what you wrote. Subscribe to document new visits."))}
                  {notice?.kind === "trial_over" && ui("Your free notes are used. Everything you wrote stays available to read. Subscribe to keep documenting.")}
                </p>
              </div>
            )}
            {notice?.kind === "payment_due" && (
              <p role="status" className="rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm">
                {ui("Your last payment did not go through. Update your billing details by {date} to keep documenting.", { date: formatUiInstantDate(notice.dueBy, language) })}
              </p>
            )}
            {notice?.kind === "lapsed" && (
              <p role="status" className="rounded-lg border border-primary/30 bg-primary/5 p-3 text-sm">
                {ui("Your subscription is not active. Your records stay available to read. Update billing to keep documenting.")}
              </p>
            )}
            {notesLimit && <div><div className="mb-2 flex justify-between text-sm"><span>{ui("AI notes this month")}</span><span className="text-muted-foreground">{ui("{used} of {limit}", { used: billing?.usage.notesUsed ?? 0, limit: notesLimit })}</span></div><Progress value={usagePercent} /></div>}
            {audioLimit && <div><div className="mb-2 flex justify-between text-sm"><span>{ui("Transcription this month")}</span><span className="text-muted-foreground">{ui("{used} of {limit} minutes", { used: audioMinutesUsed, limit: audioLimit })}</span></div><Progress value={audioUsagePercent} /></div>}
            {hasEstablishedSubscription && billing?.subscription.current_period_end && (
              <p className="text-sm text-muted-foreground">
                {billing.subscription.cancel_at_period_end
                  ? ui("Access ends {date}.", { date: formatUiInstantDate(billing.subscription.current_period_end, language) })
                  : ui("Renews {date}.", { date: formatUiInstantDate(billing.subscription.current_period_end, language) })}
              </p>
            )}
            {billing?.portalAvailable && (
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" onClick={openPortal} disabled={busy !== null}>{busy === "portal" && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{ui("Manage billing")}</Button>
                {hasEstablishedSubscription && <Button variant="outline" onClick={openPortal} disabled={busy !== null}>{ui("Pause subscription")}</Button>}
                {hasEstablishedSubscription && <Button variant="outline" className="text-destructive hover:text-destructive" onClick={openPortal} disabled={busy !== null}>{ui("Cancel subscription")}</Button>}
              </div>
            )}
          </CardContent>
        </Card>

        {failed ? <div role="alert" className="flex items-center justify-between gap-4 rounded-xl border border-destructive/30 bg-destructive/5 p-4 text-sm"><span>{ui("We couldn't load your subscription. Try again in a moment.")}</span><Button size="sm" variant="outline" onClick={load}><RefreshCw className="mr-2 h-4 w-4" />{ui("Retry")}</Button></div> : loading ? <div className="h-64 animate-pulse rounded-xl bg-muted" /> : selectedPlan ? (
          <Card className={selectedIsCurrent ? "border-primary/40" : undefined}>
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <CardTitle>{ui("Professional")}</CardTitle>
                {selectedIsCurrent && <Badge>{ui("Current")}</Badge>}
              </div>
              <div className="flex flex-wrap gap-2 pt-3">
                <Button type="button" size="sm" variant={interval === "month" ? "medical" : "outline"} aria-pressed={interval === "month"} onClick={() => setInterval("month")}>
                  {ui("Monthly")}{proMonthly ? ` · ${price(proMonthly)}` : ""}
                </Button>
                {proYearly && (
                  <Button type="button" size="sm" variant={interval === "year" ? "medical" : "outline"} aria-pressed={interval === "year"} onClick={() => setInterval("year")}>
                    {ui("Yearly")} · {price(proYearly)}
                  </Button>
                )}
              </div>
              <div className="pt-2">
                <span className="text-3xl font-semibold">{price(selectedPlan)}</span>
                <span className="text-sm text-muted-foreground"> {ui(interval === "year" ? "per year" : "per month")}</span>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              <ul className="space-y-2 text-sm">
                {selectedPlan.features.map((feature) => (
                  <li key={feature} className="flex gap-2">
                    <Check className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                    {FEATURE_LABELS[feature] ? ui(FEATURE_LABELS[feature]) : feature}
                  </li>
                ))}
              </ul>
              {hasEstablishedSubscription ? (
                // One subscription at a time: changing it, or paying what is
                // owed on it, is done in Stripe's portal and not by buying another.
                <Button className="w-full" variant={selectedIsCurrent ? "outline" : "medical"} disabled={!billing?.portalAvailable || busy !== null} onClick={openPortal}>{busy === "portal" && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{ui("Manage plan")}</Button>
              ) : (
                <>
                  <Button className="w-full" variant="medical" disabled={!billing?.checkoutAvailable || busy !== null} onClick={() => checkout(selectedKey)}>{busy === selectedKey && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{ui("Subscribe")}</Button>
                  {!billing?.checkoutAvailable && <p className="text-sm text-muted-foreground">{ui("Online payment is not set up on this site yet. Contact support to subscribe.")}</p>}
                </>
              )}
              <p className="text-xs text-muted-foreground">{ui(proYearly ? "One Professional plan. Monthly and yearly include the same features." : "One Professional plan, billed monthly.")}</p>
              {hasEstablishedSubscription && <p className="text-xs text-muted-foreground">{ui('These are prices for new subscriptions. Check your renewal amount in Manage billing.')}</p>}
            </CardContent>
          </Card>
        ) : billing && <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border p-4" role="status">
          <p>{ui('Current subscription prices are unavailable. Retry or contact support before subscribing.')}</p>
          <Button size="sm" variant="outline" onClick={load}>{ui('Retry')}</Button>
        </div>}

        {!failed && !loading && billing?.clinic?.inClinic === false && (billing.clinic.plan || billing.clinic.staffPlan) && <StartClinicCard onCreated={load} />}
        {!failed && !loading && billing?.clinic && <ClinicPlanCard clinic={billing.clinic} onChanged={load} />}
        {!failed && !loading && billing && <OfficeStaffCard clinic={billing.clinic} staffOf={billing.frontDesk?.staffOf ?? []} />}
        {!failed && !loading && billing && <ChannelStatements />}

        <div className="rounded-xl border border-border bg-card p-4 shadow-none">
          <div className="flex items-start gap-3">
            <CreditCard className="mt-0.5 h-5 w-5 text-muted-foreground" />
            <div>
              <h2 className="font-medium text-foreground">{ui("Secure subscription billing")}</h2>
              <p className="mt-1 text-sm text-muted-foreground">
                {ui("Checkout and payment management are handled by Stripe. GPTDoc never receives your complete card details. No medical billing, claims, or reimbursement features are included here.")}
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
