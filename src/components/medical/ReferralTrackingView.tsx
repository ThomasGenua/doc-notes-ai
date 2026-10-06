import { useState, useEffect, useMemo } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger, DialogFooter } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { toast } from "sonner";
import { Plus, Search, FileSignature, Calendar, Clock, ArrowRight, FileCheck, CheckCircle2, AlertTriangle } from "lucide-react";
import { format } from "date-fns";
import { TableSkeleton } from "@/components/TableSkeleton";
import { loopState, loopBadge, type LoopBadge } from "@/lib/referralLoop";
import { useActivePatients } from "@/hooks/useActivePatients";

interface Referral {
  id: string;
  patient_id: string | null;
  patient_name: string;
  specialist_name: string;
  specialty: string;
  reason: string;
  icd_code: string | null;
  urgency: string;
  status: string;
  scheduled_date: string | null;
  notes: string | null;
  outcome: string | null;
  referring_provider: string | null;
  created_at: string;
  sent_at: string | null;
  report_received_at: string | null;
  report_summary: string | null;
  report_document_id: string | null;
  acknowledged_at: string | null;
  provider_confirmed_at?: string | null;
}

interface ReferralDocument {
  id: string;
  file_name: string;
}

// text-X-foreground, not text-X: the latter sets the text to the same colour
// as its own background, which is invisible in light mode. A screenshot of
// this exact file caught it — every badge below rendered as a blank pill —
// which is what made it worth writing down here rather than trusting the
// pattern because it was already what the file did.
const STATUS_COLORS: Record<string, string> = {
  pending: "bg-warning text-warning-foreground dark:bg-warning/10 dark:text-warning",
  sent: "bg-info text-info-foreground dark:bg-info/10 dark:text-info",
  scheduled: "bg-info text-info-foreground dark:bg-info/20 dark:text-info",
  completed: "bg-success text-success-foreground dark:bg-success/10 dark:text-success",
  cancelled: "bg-destructive text-destructive-foreground dark:bg-destructive/10 dark:text-destructive",
};

const URGENCY_COLORS: Record<string, string> = {
  routine: "bg-muted text-muted-foreground",
  urgent: "bg-warning text-warning-foreground dark:bg-warning/10 dark:text-warning",
  stat: "bg-destructive text-destructive-foreground dark:bg-destructive/10 dark:text-destructive",
};

const LOOP_BADGE_COLORS: Record<LoopBadge['tone'], string> = {
  success: "bg-success text-success-foreground dark:bg-success/10 dark:text-success",
  warning: "bg-warning text-warning-foreground dark:bg-warning/10 dark:text-warning",
  destructive: "bg-destructive text-destructive-foreground dark:bg-destructive/10 dark:text-destructive",
  muted: "bg-muted text-muted-foreground",
};

/**
 * Records that a report came back, and lets the referring physician close the
 * loop once they have read it.
 *
 * Two separate actions rather than one, because they are two separate facts: a
 * report arriving is an event that happens to the practice (a fax comes in, a
 * portal message appears), and acknowledging it is a decision only the
 * referring physician can make. Collapsing them into one button would let
 * "I logged that a fax arrived" read as "I reviewed the consult", which is the
 * exact distinction this feature exists to keep visible.
 */
function ReportDialog({
  referral,
  documents,
  onSaved,
}: {
  referral: Referral;
  documents: ReferralDocument[];
  onSaved: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [receivedDate, setReceivedDate] = useState(() => format(new Date(), "yyyy-MM-dd"));
  const [summary, setSummary] = useState(referral.report_summary ?? "");
  const [documentId, setDocumentId] = useState<string>(referral.report_document_id ?? "");
  const [saving, setSaving] = useState(false);

  const handleSave = async () => {
    if (!receivedDate) {
      toast.error("A received date is required");
      return;
    }
    setSaving(true);
    const { error } = await supabase
      .from("referrals")
      .update({
        report_received_at: new Date(receivedDate).toISOString(),
        report_summary: summary.trim() || null,
        report_document_id: documentId || null,
      })
      .eq("id", referral.id);
    setSaving(false);
    if (error) {
      toast.error("Could not save the report", { description: error.message });
      return;
    }
    toast.success("Report recorded");
    setOpen(false);
    onSaved();
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm" className="gap-1">
          <FileCheck className="w-4 h-4" />
          {referral.report_received_at ? "Update report" : "Record report"}
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-lg">
        <DialogHeader><DialogTitle>Consult report — {referral.patient_name}</DialogTitle></DialogHeader>
        <div className="space-y-4">
          <div>
            <Label htmlFor="report-received-date">Received *</Label>
            <Input
              id="report-received-date"
              type="date"
              value={receivedDate}
              onChange={(e) => setReceivedDate(e.target.value)}
            />
          </div>
          <div>
            <Label htmlFor="report-summary">Summary</Label>
            <Textarea
              id="report-summary"
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
              placeholder="What the specialist found and recommended"
              rows={4}
            />
          </div>
          {documents.length > 0 && (
            <div>
              <Label>Attached document</Label>
              <Select value={documentId || "__none__"} onValueChange={(v) => setDocumentId(v === "__none__" ? "" : v)}>
                <SelectTrigger><SelectValue placeholder="None" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="__none__">None</SelectItem>
                  {documents.map((d) => (
                    <SelectItem key={d.id} value={d.id}>{d.file_name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
          <Button onClick={handleSave} disabled={saving}>{saving ? "Saving…" : "Save report"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function ReferralTrackingView() {
  const { user } = useAuth();
  const [referrals, setReferrals] = useState<Referral[]>([]);
  const [documentsByPatient, setDocumentsByPatient] = useState<Record<string, ReferralDocument[]>>({});
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [attentionOnly, setAttentionOnly] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);
  const { patients } = useActivePatients();
  const [form, setForm] = useState({
    patient_id: "", patient_name: "", specialist_name: "", specialty: "", reason: "",
    icd_code: "", urgency: "routine", notes: "", scheduled_date: "",
  });

  const fetchReferrals = async () => {
    if (!user) return;
    const { data } = await supabase.from("referrals").select("*")
      .eq("physician_id", user.id).order("created_at", { ascending: false });
    setReferrals(((data as unknown) as Referral[]) || []);
    setLoading(false);
  };

  useEffect(() => { fetchReferrals(); }, [user]);

  // Candidate documents for the report dialog, one query per patient who has
  // at least one referral — not one query per referral, since the same
  // patient's chart may carry several. A referral with no patient_id gets no
  // documents to offer, since there is nothing to scope the lookup to.
  useEffect(() => {
    const patientIds = [...new Set(referrals.map((r) => r.patient_id).filter((id): id is string => Boolean(id)))];
    const missing = patientIds.filter((id) => !(id in documentsByPatient));
    if (!user || missing.length === 0) return;
    void (async () => {
      const results = await Promise.all(
        missing.map(async (patientId) => {
          const { data } = await supabase
            .from("patient_documents")
            .select("id, file_name")
            .eq("physician_id", user.id)
            .eq("patient_id", patientId)
            .order("uploaded_at", { ascending: false });
          return [patientId, (data as ReferralDocument[]) || []] as const;
        }),
      );
      setDocumentsByPatient((prev) => {
        const next = { ...prev };
        for (const [id, docs] of results) next[id] = docs;
        return next;
      });
    })();
  }, [referrals, user, documentsByPatient]);

  const handleCreate = async () => {
    const chosen = patients?.find(patient => patient.id === form.patient_id);
    if (!user || !chosen || !form.specialist_name || !form.specialty || !form.reason) {
      toast.error("Choose a patient from the chart"); return;
    }
    const { error } = await supabase.from("referrals").insert({
      physician_id: user.id,
      patient_id: chosen.id,
      patient_name: `${chosen.firstName} ${chosen.lastName}`,
      specialist_name: form.specialist_name,
      specialty: form.specialty,
      reason: form.reason,
      urgency: form.urgency,
      icd_code: form.icd_code || null, notes: form.notes || null,
      scheduled_date: form.scheduled_date || null,
    });
    if (error) {
      toast.error("Could not create the referral", { description: error.message });
      return;
    }
    toast.success("Referral created");
    setDialogOpen(false);
    setForm({ patient_id: "", patient_name: "", specialist_name: "", specialty: "", reason: "", icd_code: "", urgency: "routine", notes: "", scheduled_date: "" });
    fetchReferrals();
  };

  const updateStatus = async (id: string, status: string) => {
    const { error } = await supabase.from("referrals").update({ status }).eq("id", id);
    if (error) {
      toast.error("Status not updated", { description: error.message });
      return;
    }
    // Worth being clear about what this does and does not mean: marking a
    // referral "sent" records that a human sent it. Nothing here transmits.
    // It also does not, on its own, close the loop — see src/lib/referralLoop.ts.
    toast.success(status === "sent" ? "Recorded manually as sent. This does not confirm the recipient received it." : `Status updated to ${status}`);
    fetchReferrals();
  };

  const acknowledge = async (referral: Referral) => {
    const { error } = await supabase.rpc('acknowledge_referral_report', {
      p_referral_id: referral.id,
      p_idempotency_key: `ack:${referral.id}`,
    });
    if (error) {
      toast.error("Could not close the loop", { description: error.message });
      return;
    }
    toast.success("Report reviewed — loop closed");
    fetchReferrals();
  };

  const now = useMemo(() => new Date(), [referrals]);

  const withLoop = useMemo(
    () =>
      referrals.map((r) => ({
        referral: r,
        loop: loopState(
          {
            status: r.status,
            urgency: r.urgency,
            createdAt: r.created_at,
            sentAt: r.sent_at,
            providerConfirmedAt: r.provider_confirmed_at,
            reportReceivedAt: r.report_received_at,
            acknowledgedAt: r.acknowledged_at,
          },
          now,
        ),
      })),
    [referrals, now],
  );

  const filtered = withLoop.filter(({ referral: r, loop }) => {
    const matchSearch = !search || r.patient_name.toLowerCase().includes(search.toLowerCase()) || r.specialist_name.toLowerCase().includes(search.toLowerCase());
    const matchStatus = statusFilter === "all" || r.status === statusFilter;
    const matchAttention = !attentionOnly || loop.overdue;
    return matchSearch && matchStatus && matchAttention;
  });

  const statusCounts = referrals.reduce((acc, r) => { acc[r.status] = (acc[r.status] || 0) + 1; return acc; }, {} as Record<string, number>);
  const overdueCount = withLoop.filter(({ loop }) => loop.overdue).length;

  return (
    <div className="flex-1 overflow-auto p-4 md:p-6 space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-foreground flex items-center gap-2">
            <FileSignature className="w-6 h-6 text-primary" /> Referral Tracking
          </h1>
          <p className="text-muted-foreground">Manage specialist referrals and follow-ups</p>
        </div>
        <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
          <DialogTrigger asChild>
            <Button><Plus className="w-4 h-4 mr-2" />New Referral</Button>
          </DialogTrigger>
          <DialogContent className="max-w-lg">
            <DialogHeader><DialogTitle>Create Referral</DialogTitle></DialogHeader>
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-4">
                <div><Label>Patient *</Label>
                  <Select value={form.patient_id} onValueChange={value => setForm({ ...form, patient_id: value })}>
                    <SelectTrigger><SelectValue placeholder="Choose a patient from the chart" /></SelectTrigger>
                    <SelectContent>{(patients ?? []).map(patient => <SelectItem key={patient.id} value={patient.id}>{patient.lastName}, {patient.firstName}</SelectItem>)}</SelectContent>
                  </Select>
                  <p className="text-xs text-muted-foreground">A typed name is not the chart.</p>
                </div>
                <div><Label>Specialist *</Label><Input value={form.specialist_name} onChange={e => setForm({...form, specialist_name: e.target.value})} /></div>
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div><Label>Specialty *</Label><Input value={form.specialty} onChange={e => setForm({...form, specialty: e.target.value})} placeholder="e.g. Cardiology" /></div>
                <div><Label>Urgency</Label>
                  <Select value={form.urgency} onValueChange={v => setForm({...form, urgency: v})}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="routine">Routine</SelectItem>
                      <SelectItem value="urgent">Urgent</SelectItem>
                      <SelectItem value="stat">STAT</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>
              <div><Label>Reason *</Label><Textarea value={form.reason} onChange={e => setForm({...form, reason: e.target.value})} /></div>
              <div className="grid grid-cols-2 gap-4">
                <div><Label>ICD Code</Label><Input value={form.icd_code} onChange={e => setForm({...form, icd_code: e.target.value})} /></div>
                <div><Label>Scheduled Date</Label><Input type="date" value={form.scheduled_date} onChange={e => setForm({...form, scheduled_date: e.target.value})} /></div>
              </div>
              <div><Label>Notes</Label><Textarea value={form.notes} onChange={e => setForm({...form, notes: e.target.value})} /></div>
              <Button className="w-full" onClick={handleCreate}>Create Referral</Button>
            </div>
          </DialogContent>
        </Dialog>
      </div>

      {/* Status pipeline, plus the one tile that isn't a status: referrals whose
          loop is overdue by src/lib/referralLoop.ts's reckoning regardless of
          what their status says. A referral marked "completed" by hand can
          still show up here. */}
      <div className="grid grid-cols-2 md:grid-cols-6 gap-3">
        {["pending","sent","scheduled","completed","cancelled"].map(s => (
          <Card key={s} className={`cursor-pointer transition-all ${statusFilter === s ? 'ring-2 ring-primary' : ''}`} onClick={() => setStatusFilter(statusFilter === s ? 'all' : s)}>
            <CardContent className="p-4 text-center">
              <p className="text-2xl font-bold text-foreground">{statusCounts[s] || 0}</p>
              <p className="text-xs text-muted-foreground capitalize">{s}</p>
            </CardContent>
          </Card>
        ))}
        <Card
          className={`cursor-pointer transition-all ${attentionOnly ? 'ring-2 ring-destructive' : ''} ${overdueCount > 0 ? 'border-destructive/40' : ''}`}
          onClick={() => setAttentionOnly((v) => !v)}
        >
          <CardContent className="p-4 text-center">
            <p className={`text-2xl font-bold ${overdueCount > 0 ? 'text-destructive' : 'text-foreground'}`}>{overdueCount}</p>
            <p className="text-xs text-muted-foreground flex items-center justify-center gap-1">
              <AlertTriangle className="w-3 h-3" /> Needs attention
            </p>
          </CardContent>
        </Card>
      </div>

      <div className="relative"><Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" /><Input className="pl-10" placeholder="Search referrals..." value={search} onChange={e => setSearch(e.target.value)} /></div>

      <div className="space-y-3">
        {loading ? <TableSkeleton rows={4} /> :
         filtered.length === 0 ? <p className="text-muted-foreground text-center py-8">No referrals found</p> :
         filtered.map(({ referral: r, loop }) => {
          const badge = loopBadge(loop);
          const canRecordReport = r.status !== "cancelled" && !r.acknowledged_at;
          const canAcknowledge = Boolean(r.report_received_at) && !r.acknowledged_at;
          return (
          <Card key={r.id} className={loop.overdue ? "border-destructive/40" : undefined}>
            <CardContent className="p-4">
              <div className="flex items-start justify-between gap-4">
                <div className="flex-1 space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-semibold text-foreground">{r.patient_name}</span>
                    <ArrowRight className="w-4 h-4 text-muted-foreground" />
                    <span className="text-foreground">{r.specialist_name}</span>
                    <Badge variant="outline" className="text-xs">{r.specialty}</Badge>
                  </div>
                  <p className="text-sm text-muted-foreground">{r.reason}</p>
                  <div className="flex items-center gap-2 flex-wrap">
                    <Badge className={URGENCY_COLORS[r.urgency]}>{r.urgency}</Badge>
                    <Badge className={STATUS_COLORS[r.status]}>{r.status}</Badge>
                    <Badge className={LOOP_BADGE_COLORS[badge.tone]}>{badge.label}</Badge>
                    {r.icd_code && <Badge variant="outline" className="text-xs">{r.icd_code}</Badge>}
                    {r.scheduled_date && <span className="text-xs text-muted-foreground flex items-center gap-1"><Calendar className="w-3 h-3" />{format(new Date(r.scheduled_date), "MMM d, yyyy")}</span>}
                    <span className="text-xs text-muted-foreground flex items-center gap-1"><Clock className="w-3 h-3" />{format(new Date(r.created_at), "MMM d")}</span>
                  </div>
                  {r.report_summary && (
                    <p className="text-xs text-muted-foreground border-l-2 border-border pl-2 mt-1">
                      <span className="font-medium">Report: </span>{r.report_summary}
                    </p>
                  )}
                  {r.acknowledged_at && (
                    <p className="text-xs text-success flex items-center gap-1">
                      <CheckCircle2 className="w-3 h-3" />
                      Reviewed {format(new Date(r.acknowledged_at), "MMM d, yyyy")}
                    </p>
                  )}
                </div>
                <div className="flex flex-col items-end gap-2">
                  {/* Keyed on status so it remounts, and its uncontrolled
                      display resets to the "Update" placeholder, whenever
                      status changes — including from Acknowledge, which
                      changes it without going through this dropdown. Without
                      the key, picking "sent" here and then acknowledging
                      (which moves status to "completed" server-side) leaves
                      this control still showing "sent" while the badge next
                      to it correctly says "completed". */}
                  <Select key={r.status} onValueChange={v => updateStatus(r.id, v)}>
                    <SelectTrigger className="w-32"><SelectValue placeholder="Update" /></SelectTrigger>
                    <SelectContent>
                      {["pending","sent","scheduled","completed","cancelled"].filter(s => s !== r.status).map(s => (
                        <SelectItem key={s} value={s} className="capitalize">{s}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <div className="flex gap-2">
                    {canRecordReport && (
                      <ReportDialog
                        referral={r}
                        documents={r.patient_id ? documentsByPatient[r.patient_id] ?? [] : []}
                        onSaved={fetchReferrals}
                      />
                    )}
                    {canAcknowledge && (
                      <Button size="sm" variant="medical" className="gap-1" onClick={() => acknowledge(r)}>
                        <CheckCircle2 className="w-4 h-4" />
                        Acknowledge
                      </Button>
                    )}
                  </div>
                </div>
              </div>
            </CardContent>
          </Card>
          );
        })}
      </div>
    </div>
  );
}
