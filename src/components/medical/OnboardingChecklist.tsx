import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { useDemoMode } from '@/hooks/useDemoMode';
import { useScribeOnboarding } from '@/hooks/useScribeOnboarding';

export function OnboardingChecklist() {
  const { isDemoMode } = useDemoMode();
  const progress = useScribeOnboarding();
  if (isDemoMode) return null;
  return (
    <Card>
      <CardHeader><CardTitle className="text-lg">Your scribe workspace</CardTitle></CardHeader>
      <CardContent className="space-y-3">
        <p>Setup: {progress.isError ? 'could not load' : progress.isPending ? 'loading' :
          progress.data?.status === 'completed' ? 'saved' : 'skipped — you can return anytime'}.</p>
        <p className="text-sm text-muted-foreground">Rehearse with a fictional patient. Practice is separate from your account setup and never creates clinical records.</p>
        <div className="flex flex-wrap gap-2">
          <Button asChild><a href="/practice">Practice an encounter</a></Button>
          <Button variant="outline" asChild><a href="/setup">Revisit setup</a></Button>
        </div>
      </CardContent>
    </Card>
  );
}
