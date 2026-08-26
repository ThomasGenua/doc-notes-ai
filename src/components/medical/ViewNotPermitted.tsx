import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ShieldAlert } from "lucide-react";

/**
 * Shown where a screen the current role may not open would have been.
 *
 * Named for what it is rather than blamed on an error, because it is not one:
 * the person is signed in and the screen exists, their role simply does not
 * include it. Saying so lets them ask the right person for access instead of
 * retrying a page that will never load.
 */
export function ViewNotPermitted() {
  return (
    <div className="flex-1 overflow-auto p-6">
      <Card className="max-w-2xl">
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 text-muted-foreground" />
            Your role does not include this screen
          </CardTitle>
        </CardHeader>
        <CardContent className="text-sm text-muted-foreground">
          <p>
            Ask a practice administrator if you need access. Nothing has gone wrong and
            nothing is missing from the screens you can open.
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
