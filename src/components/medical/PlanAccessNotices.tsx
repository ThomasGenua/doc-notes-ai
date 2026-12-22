import { useEffect, useRef, useState } from 'react';
import { CreditCard, Info } from 'lucide-react';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/hooks/useAuth';
import { useDemoMode } from '@/hooks/useDemoMode';
import { useUiLanguage, useUiTranslation } from '@/hooks/useUiTranslation';
import { api } from '@/lib/api/client';
import { formatUiInstantDate } from '@/lib/clinicTime';
import { onPlanRefused, onPlanUsageChanged, planNotice, type PlanRefusalCode } from '@/lib/planAccess';
import { planStatusStore, usePlanStatus } from '@/lib/planStatusStore';
import { cn } from '@/lib/utils';

/** Screens where a count of free notes left is worth a line: where a visit starts. */
const TRIAL_COUNT_VIEWS = new Set(['dashboard', 'voice-notes']);
/** A refusal that was dismissed is not raised again for this long; the standing notice stays. */
const QUIET_AFTER_DISMISS_MS = 5 * 60_000;
/** Refusals arrive in bursts when a screen loads; one reload covers them. */
const RELOAD_GAP_MS = 10_000;

interface Props {
  /** The view on screen, so the notice is not shown on the screen it points to. */
  view: string;
  onSeePlans: () => void;
}

/**
 * What the account's plan means for the clinician, said before and when it
 * matters: a line while free notes remain, a standing notice once work is
 * limited, and a prompt when something they just did was refused.
 *
 * A refused save answers 402, and almost every screen treats a failed request
 * as "nothing happened". Without this the last free note being used looks
 * like a Save button that stopped working.
 */
export function PlanAccessNotices({ view, onSeePlans }: Props) {
  const ui = useUiTranslation();
  const language = useUiLanguage();
  const { user } = useAuth();
  const { isDemoMode } = useDemoMode();
  const { status } = usePlanStatus();
  const [refusal, setRefusal] = useState<PlanRefusalCode | null>(null);
  const dismissedAt = useRef(new Map<PlanRefusalCode, number>());

  const userId = user?.id ?? null;
  useEffect(() => {
    if (!userId || isDemoMode) {
      planStatusStore.clear();
      return;
    }
    let active = true;
    let loadedAt = 0;
    const load = async (force: boolean) => {
      if (!force && Date.now() - loadedAt < RELOAD_GAP_MS) return;
      loadedAt = Date.now();
      const result = await api.billing.status();
      // A failed load leaves the plan unknown, which every reader treats as
      // "let the server decide": no notice, and nothing held back.
      if (active) planStatusStore.set(result.error || !result.data ? null : result.data);
    };
    void load(true);
    const offUsage = onPlanUsageChanged(() => void load(true));
    const offRefused = onPlanRefused((refused) => {
      void load(false);
      if (!refused.acted) return;
      const dismissed = dismissedAt.current.get(refused.code);
      if (!refused.asked && dismissed && Date.now() - dismissed < QUIET_AFTER_DISMISS_MS) return;
      setRefusal(refused.code);
    });
    const onVisible = () => {
      if (document.visibilityState === 'visible') void load(false);
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      active = false;
      offUsage();
      offRefused();
      document.removeEventListener('visibilitychange', onVisible);
      planStatusStore.clear();
    };
  }, [userId, isDemoMode]);

  const close = () => {
    if (refusal) dismissedAt.current.set(refusal, Date.now());
    setRefusal(null);
  };
  const seePlans = () => {
    close();
    onSeePlans();
  };

  const notice = view === 'subscription' ? null : planNotice(status);
  const finishUntil = status?.trial?.finishUntil ?? null;
  const finishDate = finishUntil && new Date(finishUntil).getTime() > Date.now() ? formatUiInstantDate(finishUntil, language) : null;

  return (
    <>
      {notice?.kind === 'trial' && TRIAL_COUNT_VIEWS.has(view) && (
        <div role="status" className="border-b border-border bg-muted/40 px-4 py-2 text-sm text-muted-foreground">
          <div className="mx-auto flex max-w-5xl flex-wrap items-center gap-x-3 gap-y-1">
            <Info className="h-4 w-4 shrink-0" aria-hidden />
            <span>{ui('Free notes left: {left} of {limit}.', { left: notice.notesLeft, limit: notice.noteLimit })}</span>
            <Button variant="link" size="sm" className="h-auto p-0" onClick={onSeePlans}>{ui('See plans')}</Button>
          </div>
        </div>
      )}
      {notice && notice.kind !== 'trial' && (
        <div
          role="status"
          className={cn(
            'border-b px-4 py-3 text-sm',
            notice.kind === 'payment_due' ? 'border-warning/40 bg-warning/10 text-foreground' : 'border-primary/30 bg-primary/5 text-foreground',
          )}
        >
          <div className="mx-auto flex max-w-5xl flex-wrap items-center gap-x-4 gap-y-2">
            <CreditCard className="h-4 w-4 shrink-0 text-primary" aria-hidden />
            <p className="min-w-0 flex-1">
              {notice.kind === 'trial_finishing' && (notice.finishUntil
                ? ui('Your free notes are used. You can still edit and sign what you wrote until {date}. Subscribe to document new visits.', { date: formatUiInstantDate(notice.finishUntil, language) })
                : ui('Your free notes are used. You can still edit and sign what you wrote. Subscribe to document new visits.'))}
              {notice.kind === 'trial_over' && ui('Your free notes are used. Everything you wrote stays available to read. Subscribe to keep documenting.')}
              {notice.kind === 'payment_due' && ui('Your last payment did not go through. Update your billing details by {date} to keep documenting.', { date: formatUiInstantDate(notice.dueBy, language) })}
              {notice.kind === 'lapsed' && ui('Your subscription is not active. Your records stay available to read. Update billing to keep documenting.')}
              {notice.kind === 'no_plan' && ui('This account does not have a plan yet. Choose one to start documenting.')}
            </p>
            <Button size="sm" variant="medical" onClick={onSeePlans}>
              {ui(notice.kind === 'payment_due' || notice.kind === 'lapsed' ? 'Update billing' : 'See plans')}
            </Button>
          </div>
        </div>
      )}

      <AlertDialog open={refusal !== null} onOpenChange={(open) => { if (!open) close(); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {refusal === 'trial_ended' && ui('Your free notes are used')}
              {refusal === 'subscription_inactive' && ui('Your subscription is not active')}
              {refusal === 'subscription_required' && ui('Choose a plan to continue')}
              {refusal === 'trial_ai_allowance_used' && ui('This trial has used its AI allowance')}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {ui('That last action was not carried out.')}{' '}
              {refusal === 'trial_ended' && (finishDate
                ? ui('You can still read everything you wrote, and edit and sign it until {date}. Subscribe to document new visits.', { date: finishDate })
                : ui('You can still read everything you wrote. Subscribe to document new visits.'))}
              {refusal === 'subscription_inactive' && ui('Your records stay available to read. Update your billing details to keep documenting.')}
              {refusal === 'subscription_required' && ui('This account does not have a plan yet. Choose one to start documenting.')}
              {refusal === 'trial_ai_allowance_used' && ui('Your free notes are still yours to write and sign by hand. Subscribe to keep using the scribe.')}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{ui('Not now')}</AlertDialogCancel>
            <AlertDialogAction onClick={seePlans}>
              {ui(refusal === 'subscription_inactive' ? 'Update billing' : 'See plans')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
