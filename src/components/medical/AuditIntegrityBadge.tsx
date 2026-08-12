import { useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ShieldCheck, ShieldAlert, Loader2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useToast } from "@/hooks/use-toast";

const WINDOW = 1000;

/**
 * Checks that each audit row's prev_hash matches the previous row's row_hash,
 * over the most recent window of this physician's stream.
 *
 * A link check, not a re-hash: it proves the rows in the window are in an
 * unbroken sequence, not that any row's contents still match its own hash.
 * `verify_audit_chain()` in the database is the authority, and it covers both
 * broken links and forks — this only has to be honest about being narrower.
 *
 * Ordered by `seq`, which is the append counter. It used to order by
 * (created_at, id), and that ordering was the defect behind issue #15:
 * created_at is transaction start time, so every row a transaction writes ties,
 * and the tie-break was a random uuid. The badge reported "Chain broken" on
 * perfectly sound data any time a clinician's action wrote two audit rows at
 * once — which is most of them.
 */
export function AuditIntegrityBadge() {
  const { toast } = useToast();
  const [status, setStatus] = useState<"idle" | "verifying" | "ok" | "broken">("idle");
  const [checkedCount, setCheckedCount] = useState(0);

  const verify = async () => {
    setStatus("verifying");
    // Newest first, then reversed. Taking the oldest rows instead — which is
    // what this did — means that once a stream passes the window size the badge
    // verifies only the beginning of it and reports "verified" while every
    // recent entry goes unchecked. Silently checking the wrong end is worse
    // than checking less.
    const { data, error } = await supabase
      .from("audit_logs")
      .select("seq, prev_hash, row_hash")
      .order("seq", { ascending: false })
      .limit(WINDOW);

    if (error || !data) {
      setStatus("broken");
      toast({ title: "Verification failed", description: error?.message ?? "Could not load chain", variant: "destructive" });
      return;
    }

    const rows = [...(data as Array<{ prev_hash: string | null; row_hash: string | null }>)].reverse();

    let broken = false;
    for (let i = 0; i < rows.length; i++) {
      // The first row in the window links to a row outside it unless the window
      // happens to reach the start of the stream, so its prev_hash has nothing
      // here to compare against. Asserting it equals "" would fail on every
      // stream longer than the window.
      if (i === 0) continue;
      if ((rows[i].prev_hash ?? "") !== (rows[i - 1].row_hash ?? "")) { broken = true; break; }
    }

    const partial = rows.length === WINDOW;
    setCheckedCount(rows.length);
    setStatus(broken ? "broken" : "ok");
    toast({
      title: broken ? "Chain broken" : "Chain verified",
      description: partial
        ? `Checked the most recent ${rows.length} entries; older entries were not covered`
        : `Checked all ${rows.length} entries`,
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
        <Badge variant="default" className="bg-success hover:bg-success">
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
