import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Globe } from "lucide-react";

/**
 * Shown where a US billing screen would have been for a practice that does not
 * bill that revenue cycle.
 *
 * Refs #10. These screens are hidden in the sidebar for a Canadian practice,
 * but a deep link or the legacy-views flag can still set `currentView` to them.
 * The views themselves consult `usePracticeJurisdiction()` and render this
 * instead of running US E/M, place-of-service or CPT rules on a practice that
 * has no X12 revenue cycle or CPT procedure coding.
 */
export function BillingViewNotAvailable({ label, why }: { label: string; why: string }) {
  return (
    <div className="flex-1 overflow-auto p-6">
      <Card className="max-w-2xl">
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <Globe className="w-4 h-4 text-muted-foreground" />
            {label} isn't available in this practice's jurisdiction
          </CardTitle>
        </CardHeader>
        <CardContent className="text-sm text-muted-foreground">
          <p>{why}</p>
        </CardContent>
      </Card>
    </div>
  );
}
