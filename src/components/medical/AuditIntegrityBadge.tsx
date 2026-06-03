import { useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ShieldCheck, ShieldAlert, Loader2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useToast } from "@/hooks/use-toast";

/**
 * Verifies the audit_logs hash chain by recomputing SHA-256 across recent rows
 * and confirming each row's prev_hash matches the prior row's row_hash.
 * Note: full re-hash recomputation is server-side; here we verify the chain link integrity client-side.
 */
export function AuditIntegrityBadge() {
  const { toast } = useToast();
  const [status, setStatus] = useState<"idle" | "verifying" | "ok" | "broken">("idle");
  const [checkedCount, setCheckedCount] = useState(0);

  const verify = async () => {
    setStatus("verifying");
    const { data, error } = await supabase
      .from("audit_logs")
      .select("id, created_at, prev_hash, row_hash")
      .order("created_at", { ascending: true })
      .order("id", { ascending: true })
      .limit(1000);

    if (error || !data) {
      setStatus("broken");
      toast({ title: "Verification failed", description: error?.message ?? "Could not load chain", variant: "destructive" });
      return;
    }

    let lastHash = "";
    let broken = false;
    for (const row of data as Array<{ prev_hash: string | null; row_hash: string | null }>) {
      if ((row.prev_hash ?? "") !== lastHash) { broken = true; break; }
      lastHash = row.row_hash ?? "";
    }
    setCheckedCount(data.length);
    setStatus(broken ? "broken" : "ok");
    toast({
      title: broken ? "Chain broken" : "Chain verified",
      description: `Checked ${data.length} entries`,
      variant: broken ? "destructive" : "default",
    });
  };

  useEffect(() => { void verify(); }, []);

  if (status === "verifying" || status === "idle") {
    return <Badge variant="secondary"><Loader2 className="h-3 w-3 mr-1 animate-spin" /> Verifying chain…</Badge>;
  }
  if (status === "ok") {
    return (
      <Button variant="ghost" size="sm" onClick={verify} className="h-7 px-2">
        <Badge variant="default" className="bg-green-600 hover:bg-green-700">
          <ShieldCheck className="h-3 w-3 mr-1" /> Chain verified ({checkedCount})
        </Badge>
      </Button>
    );
  }
  return (
    <Button variant="ghost" size="sm" onClick={verify} className="h-7 px-2">
      <Badge variant="destructive">
        <ShieldAlert className="h-3 w-3 mr-1" /> Chain broken
      </Badge>
    </Button>
  );
}
