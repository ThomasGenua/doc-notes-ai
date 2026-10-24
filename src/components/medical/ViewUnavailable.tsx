import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Lock } from "lucide-react";
import { VIEW_READINESS } from "@/lib/viewReadiness";

export function ViewUnavailable({ viewKey }: { viewKey: string }) {
  const entry = VIEW_READINESS[viewKey];

  return (
    <div className="flex-1 overflow-auto p-6">
      <Card className="max-w-2xl">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Lock className="h-4 w-4 text-muted-foreground" />
            Feature unavailable
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 text-sm text-muted-foreground">
          <p>
            This feature is disabled because its required external service or durable data
            path is not configured yet.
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
