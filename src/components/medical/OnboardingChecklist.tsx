import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { useDemoMode } from '@/hooks/useDemoMode';
import { useScribeOnboarding } from '@/hooks/useScribeOnboarding';
import { useUiTranslation } from '@/hooks/useUiTranslation';

export function OnboardingChecklist() {
  const ui = useUiTranslation();
  const { isDemoMode } = useDemoMode();
  const progress = useScribeOnboarding();
  if (isDemoMode) return null;
  return (
    <Card>
      <CardHeader><CardTitle className="text-lg">{ui("Your scribe workspace")}</CardTitle></CardHeader>
      <CardContent className="space-y-3">
        <p>
          {ui(
            progress.isError
              ? 'Setup: could not load.'
              : progress.isPending
                ? 'Setup: loading.'
                : progress.data?.status === 'completed'
                  ? 'Setup: saved.'
                  : 'Setup: skipped — you can return anytime.',
          )}
        </p>
        <p className="text-sm text-muted-foreground">{ui("Rehearse with a fictional patient. Practice is separate from your account setup and never creates clinical records.")}</p>
        <div className="flex flex-wrap gap-2">
          <Button asChild><a href="/practice">{ui("Practice an encounter")}</a></Button>
          <Button variant="outline" asChild><a href="/setup">{ui("Revisit setup")}</a></Button>
        </div>
      </CardContent>
    </Card>
  );
}
