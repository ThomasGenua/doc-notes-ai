import { useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { toast } from "sonner";
import { AlertCircle, DollarSign, FileX, RotateCcw, Send, Loader2 } from "lucide-react";
import { format } from "date-fns";
import { CARC_MAP, SuggestedAction } from "@/utils/carcCodes";

interface DenialRow {
  id: string;
  claim_number: string | null;
  patient_name: string;
  service_date: string;
  total_billed: number;
  total_paid: number | null;
  patient_responsibility: number | null;
  status: string;
  denial_code: string | null;
  denial_reason: string | null;
  suggested_action: SuggestedAction | null;
  payer_name: string | null;
  patient_id: string | null;
}

const ACTION_META: Record<SuggestedAction, { label: string; color: string; icon: any }> = {
  appeal:       { label: "Appeal",        color: "bg-warning/10 text-warning border-warning/30", icon: Send },
  resubmit:     { label: "Resubmit",      color: "bg-info/10 text-info border-info/30", icon: RotateCcw },
  patient_bill: { label: "Bill Patient",  color: "bg-info/10 text-info border-info/30", icon: DollarSign },
  writeoff:     { label: "Write Off",     color: "bg-muted text-muted-foreground border-border", icon: FileX },
  review:       { label: "Review",        color: "bg-warning/10 text-warning border-warning/30", icon: AlertCircle },
};

export function DenialWorkqueueView() {
  const { user } = useAuth();
  const [rows, setRows] = useState<DenialRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<SuggestedAction | "all">("all");

  useEffect(() => { if (user) load(); }, [user]);

  const load = async () => {
    setLoading(true);
    const { data } = await supabase
      .from("claims")
      .select("id, claim_number, patient_name, service_date, total_billed, total_paid, patient_responsibility, status, denial_code, denial_reason, suggested_action, payer_name, patient_id")
      .eq("physician_id", user!.id)
      .in("status", ["denied", "partial", "rejected"])
      .order("service_date", { ascending: false })
      .limit(200);
    setRows((data as DenialRow[]) ?? []);
    setLoading(false);
  };

  const updateAction = async (id: string, action: SuggestedAction) => {
    const { error } = await supabase.from("claims").update({ suggested_action: action }).eq("id", id);
    if (error) {
      toast.error(`Could not update this claim: ${error.message}`);
      return;
    }
    setRows(prev => prev.map(r => r.id === id ? { ...r, suggested_action: action } : r));
  };

  const writeOff = async (row: DenialRow) => {
    // Writing a claim off is a decision not to pursue money owed. Reported as
    // done while the claim stayed open, it drops out of the workqueue view the
    // biller is working from and nobody chases it.
    const { error } = await supabase.from("claims").update({ status: "closed", suggested_action: "writeoff", notes: `Written off${row.denial_code ? ` — CARC ${row.denial_code}` : ""}` }).eq("id", row.id);
    if (error) {
      toast.error(`Could not write off this claim: ${error.message}`);
      return;
    }
    toast.success("Claim written off");
    load();
  };

  const billPatient = async (row: DenialRow) => {
    if (!row.patient_id) { toast.error("No patient linked"); return; }
    const amount = (row.patient_responsibility ?? 0) > 0
      ? row.patient_responsibility!
      : (row.total_billed - (row.total_paid ?? 0));
    if (amount <= 0) { toast.error("No outstanding amount"); return; }
    // patient_payments carries no physician_id — it is scoped through the
    // patient's own physician — and has neither payment_type nor payment_date.
    // Writing all three failed every one of these bills; `claim_id` and
    // `status` are the columns that actually record what this is.
    const { error } = await supabase.from("patient_payments").insert({
      patient_id: row.patient_id,
      claim_id: row.id,
      amount,
      status: "pending",
      notes: `Patient responsibility — auto-billed from denied claim ${row.claim_number ?? row.id.slice(0, 8)}`,
    });
    if (error) { toast.error(error.message); return; }
    await updateAction(row.id, "patient_bill");
    toast.success(`Patient billed $${amount.toFixed(2)}`);
  };

  const counts = rows.reduce<Record<string, number>>((acc, r) => {
    const a = r.suggested_action ?? "review";
    acc[a] = (acc[a] ?? 0) + 1;
    return acc;
  }, {});

  const filtered = tab === "all" ? rows : rows.filter(r => (r.suggested_action ?? "review") === tab);

  return (
    <div className="flex-1 overflow-auto p-4 md:p-6 space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-foreground flex items-center gap-2">
          <AlertCircle className="w-6 h-6 text-primary" /> Denial Workqueue
        </h1>
        <p className="text-muted-foreground">Denied & underpaid claims classified by recommended next action</p>
      </div>

      <Tabs value={tab} onValueChange={(v) => setTab(v as any)}>
        <TabsList className="flex flex-wrap h-auto">
          <TabsTrigger value="all">All ({rows.length})</TabsTrigger>
          {(Object.keys(ACTION_META) as SuggestedAction[]).map(a => (
            <TabsTrigger key={a} value={a}>{ACTION_META[a].label} ({counts[a] ?? 0})</TabsTrigger>
          ))}
        </TabsList>

        <TabsContent value={tab} className="mt-4 space-y-3">
          {loading && <div className="flex items-center justify-center p-12"><Loader2 className="w-6 h-6 animate-spin text-muted-foreground" /></div>}
          {!loading && filtered.length === 0 && (
            <Card><CardContent className="p-12 text-center text-muted-foreground">No claims in this bucket</CardContent></Card>
          )}
          {filtered.map(row => {
            const action = (row.suggested_action ?? "review") as SuggestedAction;
            const meta = ACTION_META[action];
            const Icon = meta.icon;
            const carcDesc = row.denial_code ? CARC_MAP[row.denial_code]?.description : null;
            return (
              <Card key={row.id}>
                <CardContent className="p-4">
                  <div className="flex flex-col md:flex-row gap-4 md:items-start md:justify-between">
                    <div className="flex-1 min-w-0 space-y-1.5">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-semibold text-foreground">{row.patient_name}</span>
                        {row.claim_number && <Badge variant="outline">{row.claim_number}</Badge>}
                        <Badge className={meta.color}><Icon className="w-3 h-3 mr-1" />{meta.label}</Badge>
                        <Badge variant="secondary">{row.status}</Badge>
                      </div>
                      <div className="text-sm text-muted-foreground flex flex-wrap gap-x-3">
                        <span>{format(new Date(row.service_date), "MMM d, yyyy")}</span>
                        {row.payer_name && <span>{row.payer_name}</span>}
                        <span>Billed ${Number(row.total_billed).toFixed(2)}</span>
                        {row.total_paid != null && <span>Paid ${Number(row.total_paid).toFixed(2)}</span>}
                      </div>
                      {(row.denial_code || row.denial_reason) && (
                        <p className="text-sm">
                          {row.denial_code && <span className="font-mono text-xs mr-1.5">CARC {row.denial_code}</span>}
                          <span className="text-muted-foreground">{carcDesc ?? row.denial_reason}</span>
                        </p>
                      )}
                    </div>
                    <div className="flex flex-wrap gap-2 shrink-0">
                      <Button size="sm" variant="outline" onClick={() => updateAction(row.id, "appeal")}>Appeal</Button>
                      <Button size="sm" variant="outline" onClick={() => updateAction(row.id, "resubmit")}>Resubmit</Button>
                      <Button size="sm" variant="outline" onClick={() => billPatient(row)}>Bill Patient</Button>
                      <Button size="sm" variant="ghost" onClick={() => writeOff(row)}>Write Off</Button>
                    </div>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </TabsContent>
      </Tabs>
    </div>
  );
}
