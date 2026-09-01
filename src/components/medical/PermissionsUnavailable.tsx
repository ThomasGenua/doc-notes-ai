import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { AlertTriangle } from "lucide-react";

/**
 * Shown when the current role could not be loaded, which is not the same thing
 * as the role not permitting this screen.
 *
 * The two used to be indistinguishable. Both role queries discarded their
 * error, so a network blip at boot left the permission set empty — and an
 * empty permission set reaches the same branch a genuine refusal does. The
 * clinician was told "Your role does not include this screen. Nothing has gone
 * wrong", which was false, offered nothing to retry, and pointed them at a
 * practice administrator who would have found nothing to fix.
 *
 * This is the honest version of that moment, and it is the one that offers a
 * retry, because unlike a refusal this really does resolve by trying again.
 */
export function PermissionsUnavailable({ error, onRetry }: { error?: string | null; onRetry?: () => void }) {
  return (
    <div className="flex-1 overflow-auto p-6">
      <Card className="max-w-2xl">
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-destructive" />
            Your permissions could not be loaded
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 text-sm text-muted-foreground">
          <p>
            This is a loading failure, not a refusal — your access has not changed. Nothing
            you have entered has been lost.
          </p>
          {error && <p className="text-xs">{error}</p>}
          {onRetry && (
            <Button type="button" size="sm" variant="outline" onClick={onRetry}>
              Try again
            </Button>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
