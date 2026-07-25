import { useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { Shield, TrendingUp, TrendingDown } from "lucide-react";

export function ClaimScrubTrendCard() {
  const { user } = useAuth();
  const [stats, setStats] = useState({ total: 0, passed: 0, rate: 0, delta: 0 });
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!user) return;
    const load = async () => {
      const since = new Date(Date.now() - 7 * 86400000).toISOString();
      const prev = new Date(Date.now() - 14 * 86400000).toISOString();
      const [{ data: recent }, { data: previous }] = await Promise.all([
        supabase.from("claim_scrub_results").select("passed").eq("physician_id", user.id).gte("scrubbed_at", since),
        supabase.from("claim_scrub_results").select("passed").eq("physician_id", user.id).gte("scrubbed_at", prev).lt("scrubbed_at", since),
      ]);
      const total = recent?.length ?? 0;
      const passed = recent?.filter(r => r.passed).length ?? 0;
      const rate = total > 0 ? (passed / total) * 100 : 0;
      const prevTotal = previous?.length ?? 0;
      const prevPassed = previous?.filter(r => r.passed).length ?? 0;
      const prevRate = prevTotal > 0 ? (prevPassed / prevTotal) * 100 : 0;
      setStats({ total, passed, rate, delta: rate - prevRate });
      setLoading(false);
    };
    load();
  }, [user]);

  if (loading) return null;

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-sm font-medium flex items-center gap-2">
          <Shield className="w-4 h-4 text-primary" /> Claim Scrub Pass Rate (7d)
        </CardTitle>
      </CardHeader>
      <CardContent>
        <div className="flex items-end justify-between">
          <div>
            <p className="text-2xl font-bold">{stats.rate.toFixed(0)}%</p>
            <p className="text-xs text-muted-foreground">{stats.passed} / {stats.total} claims passed</p>
          </div>
          {stats.total > 0 && (
            <div className={`flex items-center gap-1 text-sm ${stats.delta >= 0 ? "text-success" : "text-destructive"}`}>
              {stats.delta >= 0 ? <TrendingUp className="w-4 h-4" /> : <TrendingDown className="w-4 h-4" />}
              <span>{stats.delta >= 0 ? "+" : ""}{stats.delta.toFixed(0)}%</span>
            </div>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
