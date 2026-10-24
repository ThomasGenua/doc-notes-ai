import { AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useUiTranslation } from "@/hooks/useUiTranslation";

/**
 * Shown when refreshing the clinician's permissions failed after they had
 * loaded once.
 *
 * Deliberately a strip above the screen and not a replacement for it. The last
 * permissions that loaded stay in force, the server checks every request
 * regardless, and a recording in progress must not be unmounted because a
 * background request failed.
 */
export function PermissionsRefreshBanner({ error, onRetry }: { error?: string | null; onRetry: () => void }) {
  const ui = useUiTranslation();
  return (
    <div role="status" className="flex flex-wrap items-center gap-2 border-b border-warning/40 bg-warning/10 px-4 py-2 text-sm">
      <AlertTriangle className="h-4 w-4 shrink-0 text-warning" />
      <span>{ui("Your permissions could not be refreshed. You can keep working; the screens you have open are unchanged.")}</span>
      {error && <span className="text-xs text-muted-foreground">{error}</span>}
      <Button type="button" size="sm" variant="outline" className="ml-auto" onClick={onRetry}>{ui("Try again")}</Button>
    </div>
  );
}
