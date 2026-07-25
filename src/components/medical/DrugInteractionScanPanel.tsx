import { useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { AlertTriangle, Loader2, ShieldCheck, Search } from "lucide-react";
import {
  scanDrugInteractions,
  type DDIInteraction,
  type DDIScanResult,
} from "@/utils/drugInteractionScan";

interface Props {
  existingMedications: string[];
  proposedMedication?: string;
}

const sevColor: Record<DDIInteraction["severity"], string> = {
  major: "bg-destructive text-destructive-foreground",
  moderate: "bg-warning text-primary-foreground",
  minor: "bg-muted text-muted-foreground",
};

export function DrugInteractionScanPanel({
  existingMedications,
  proposedMedication,
}: Props) {
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<DDIScanResult | null>(null);

  const meds = [...existingMedications, proposedMedication].filter(
    (m): m is string => !!m && m.trim().length > 0
  );

  const run = async () => {
    setLoading(true);
    try {
      setResult(await scanDrugInteractions(meds));
    } finally {
      setLoading(false);
    }
  };

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between gap-2">
          <CardTitle className="text-sm flex items-center gap-2">
            <Search className="w-4 h-4 text-primary" />
            Drug Interaction Scan
          </CardTitle>
          <Button
            size="sm"
            variant="outline"
            onClick={run}
            disabled={loading || meds.length < 2}
          >
            {loading ? (
              <Loader2 className="w-3 h-3 mr-1 animate-spin" />
            ) : null}
            Scan {meds.length} med{meds.length === 1 ? "" : "s"}
          </Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-2">
        {meds.length < 2 && (
          <p className="text-xs text-muted-foreground">
            Need at least 2 medications (current + proposed) to scan.
          </p>
        )}
        {result?.error && (
          <p className="text-xs text-destructive">{result.error}</p>
        )}
        {result && !result.error && result.noInteractions && (
          <div className="flex items-center gap-2 text-sm text-success">
            <ShieldCheck className="w-4 h-4" />
            No known interactions detected.
          </div>
        )}
        {result?.interactions.map((i, idx) => (
          <div
            key={idx}
            className="rounded-md border p-2 text-xs space-y-1"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-medium">
                {i.drugs[0]} ↔ {i.drugs[1]}
              </span>
              <Badge className={sevColor[i.severity]}>
                {i.severity.toUpperCase()}
              </Badge>
            </div>
            <p className="text-muted-foreground">{i.description}</p>
            <p className="flex items-start gap-1">
              <AlertTriangle className="w-3 h-3 mt-0.5 text-warning flex-shrink-0" />
              <span>{i.recommendation}</span>
            </p>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}
