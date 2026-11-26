import { lazy, useState } from 'react';
import { Navigate } from 'react-router-dom';
import { useAuth } from '@/hooks/useAuth';
import { useDemoMode } from '@/hooks/useDemoMode';
import { useScribeOnboarding } from '@/hooks/useScribeOnboarding';
import { OnboardingWizard } from './OnboardingWizard';
import { PlanStep } from './PlanStep';
import { Button } from '@/components/ui/button';
import { useUiTranslation } from '@/hooks/useUiTranslation';

const Index = lazy(() => import('@/pages/Index'));

/** Don't mount the clinical shell (and its subscriptions) underneath setup. */
export default function ScribeAppGate({ revisit = false }: { revisit?: boolean }) {
  const ui = useUiTranslation();
  const { user, loading } = useAuth();
  const { isDemoMode } = useDemoMode();
  const progress = useScribeOnboarding();
  const [setupJustSaved, setSetupJustSaved] = useState(false);
  if (loading) return <p role="status" className="p-8">{ui('Loading your account…')}</p>;
  if (isDemoMode) return revisit ? <Navigate to="/app" replace /> : <Index />;
  if (!user) return <Navigate to="/auth" replace />;
  if (progress.isPending) return <p role="status" className="p-8">{ui('Checking setup…')}</p>;
  if (progress.isError && progress.data === undefined) return (
    <main className="max-w-lg mx-auto p-8 space-y-4">
      <h1 className="text-xl font-semibold">{ui('Setup could not be loaded')}</h1>
      <p role="alert">{progress.error instanceof Error ? progress.error.message : ui('Your saved progress has not been changed. Retry when your connection is available.')}</p>
      <Button onClick={() => void progress.refetch()}>{ui('Retry setup')}</Button>
      <Button variant="outline" asChild><a href="/practice">{ui('Try the offline practice encounter')}</a></Button>
    </main>
  );
  // After setup is saved for the first time, and before the workspace: what
  // the account has and what it costs afterwards. `billing=plans` opens the
  // workspace on the Subscription screen (pages/Index.tsx).
  if (setupJustSaved) return <PlanStep
    onContinue={() => { window.location.assign('/app'); }}
    onSeePlans={() => { window.location.assign('/app?billing=plans'); }}
  />;
  if (!progress.data || revisit) {
    const completed = progress.data?.status === 'completed';
    return <OnboardingWizard
      completed={completed}
      // Returning from a setup that was already complete saved nothing.
      onComplete={() => { if (completed) window.location.assign('/app'); else setSetupJustSaved(true); }}
    />;
  }
  return <Index />;
}
