import { useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ShieldAlert, RefreshCw } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { format, isAfter } from "date-fns";

interface BreakGlassRow {
  id: string;
  physician_id: string;
  patient_id: string;
  reason: string;
  expires_at: string;
  created_at: string;
}

export function BreakGlassAccessView() {
  const [rows, setRows] = useState<BreakGlassRow[]>([]);
  const [loading, setLoading] = useState(true);

  const load = async () => {
    setLoading(true);
    const { data } = await supabase
      .from("break_glass_access")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(200);
    setRows((data as BreakGlassRow[]) ?? []);
    setLoading(false);
  };

  useEffect(() => { void load(); }, []);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2">
            <ShieldAlert className="h-6 w-6 text-destructive" /> Break-Glass Access Log
          </h1>
          <p className="text-sm text-muted-foreground">Emergency patient access events requiring administrative review.</p>
        </div>
        <Button variant="outline" size="sm" onClick={load}>
          <RefreshCw className="h-4 w-4 mr-2" /> Refresh
        </Button>
      </div>

      <Card>
        <CardHeader><CardTitle>Recent events ({rows.length})</CardTitle></CardHeader>
        <CardContent>
          {loading ? (
            <p className="text-sm text-muted-foreground">Loading…</p>
          ) : rows.length === 0 ? (
            <p className="text-sm text-muted-foreground">No break-glass events recorded.</p>
          ) : (
            <div className="space-y-3">
              {rows.map((r) => {
                const active = isAfter(new Date(r.expires_at), new Date());
                return (
                  <div key={r.id} className="border rounded-lg p-3 space-y-2">
                    <div className="flex items-center justify-between">
                      <div className="text-sm">
                        <span className="font-medium">Physician:</span> {r.physician_id.slice(0, 8)}…
                        <span className="mx-2">·</span>
                        <span className="font-medium">Patient:</span> {r.patient_id.slice(0, 8)}…
                      </div>
                      <Badge variant={active ? "destructive" : "secondary"}>
                        {active ? "Active" : "Expired"}
                      </Badge>
                    </div>
                    <p className="text-sm">{r.reason}</p>
                    <p className="text-xs text-muted-foreground">
                      Granted {format(new Date(r.created_at), "PP p")} · expires {format(new Date(r.expires_at), "PP p")}
                    </p>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
