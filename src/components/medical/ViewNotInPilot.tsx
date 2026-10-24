import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Lock } from "lucide-react";
import { VIEW_READINESS } from "@/lib/viewReadiness";

/**
 * What a clinician sees where a screen outside the pilot would have been.
 *
 * It says which screen, and the actual reason, rather than "coming soon" —
 * because the honest reason varies and matters. A screen held back because
 * nobody has verified it is a different thing from one held back because it
 * reported success and saved nothing, and a clinic evaluating this product is
 * entitled to know which.
 */
export function ViewNotInPilot({ viewKey }: { viewKey: string }) {
  const entry = VIEW_READINESS[viewKey];

  return (
    <div className="flex-1 overflow-auto p-6">
      <Card className="max-w-2xl">
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <Lock className="w-4 h-4 text-muted-foreground" />
            Not part of the pilot
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 text-sm text-muted-foreground">
          <p>
            This release ships the documentation workflow — record an encounter, review the
            drafted note, approve it, and export it. Everything else is turned off until it
            has been carried end to end.
          </p>
          {entry && (
            <p>
              <span className="font-medium text-foreground">{entry.component}</span> is marked{" "}
              <span className="font-medium text-foreground">{entry.status}</span>: {entry.note}
            </p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
