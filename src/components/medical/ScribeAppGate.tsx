import { lazy } from 'react';
import { Navigate } from 'react-router-dom';
import { useAuth } from '@/hooks/useAuth';
import { useDemoMode } from '@/hooks/useDemoMode';
import { useScribeOnboarding } from '@/hooks/useScribeOnboarding';
import { OnboardingWizard } from './OnboardingWizard';
import { Button } from '@/components/ui/button';

const Index = lazy(() => import('@/pages/Index'));

/** Don't mount the clinical shell (and its subscriptions) underneath setup. */
export default function ScribeAppGate({ revisit = false }: { revisit?: boolean }) {
  const { user, loading } = useAuth();
  const { isDemoMode } = useDemoMode();
  const progress = useScribeOnboarding();
  if (loading) return <p role="status" className="p-8">Loading your account…</p>;
  if (isDemoMode) return revisit ? <Navigate to="/app" replace /> : <Index />;
  if (!user) return <Navigate to="/auth" replace />;
  if (progress.isPending) return <p role="status" className="p-8">Checking setup…</p>;
  if (progress.isError && progress.data === undefined) return (
    <main className="max-w-lg mx-auto p-8 space-y-4">
      <h1 className="text-xl font-semibold">Setup could not be loaded</h1>
      <p role="alert">{progress.error instanceof Error ? progress.error.message : 'Your saved progress has not been changed. Retry when your connection is available.'}</p>
      <Button onClick={() => void progress.refetch()}>Retry setup</Button>
      <Button variant="outline" asChild><a href="/practice">Try the offline practice encounter</a></Button>
    </main>
  );
  if (!progress.data || revisit) return <OnboardingWizard
    completed={progress.data?.status === 'completed'}
    onComplete={() => { window.location.assign('/app'); }}
  />;
  return <Index />;
}
