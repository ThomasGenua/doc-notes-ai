import { useState, useEffect } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { toast } from "sonner";
import { Plus, Search, FileSignature, Calendar, Clock, ArrowRight } from "lucide-react";
import { format } from "date-fns";
import { TableSkeleton } from "@/components/TableSkeleton";

interface Referral {
  id: string;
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
}

const STATUS_COLORS: Record<string, string> = {
  pending: "bg-warning text-warning dark:bg-warning/10 dark:text-warning",
  sent: "bg-info text-info dark:bg-info/10 dark:text-info",
  scheduled: "bg-info text-info dark:bg-info/20 dark:text-info",
  completed: "bg-success text-success dark:bg-success/10 dark:text-success",
  cancelled: "bg-destructive text-destructive dark:bg-destructive/10 dark:text-destructive",
};

const URGENCY_COLORS: Record<string, string> = {
  routine: "bg-muted text-muted-foreground",
  urgent: "bg-warning text-warning dark:bg-warning/10 dark:text-warning",
  stat: "bg-destructive text-destructive dark:bg-destructive/10 dark:text-destructive",
};

export function ReferralTrackingView() {
  const { user } = useAuth();
  const [referrals, setReferrals] = useState<Referral[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [dialogOpen, setDialogOpen] = useState(false);
  const [form, setForm] = useState({
    patient_name: "", specialist_name: "", specialty: "", reason: "",
    icd_code: "", urgency: "routine", notes: "", scheduled_date: "",
  });

  const fetchReferrals = async () => {
    if (!user) return;
    const { data } = await supabase.from("referrals").select("*")
      .eq("physician_id", user.id).order("created_at", { ascending: false });
    setReferrals((data as Referral[]) || []);
    setLoading(false);
  };

  useEffect(() => { fetchReferrals(); }, [user]);

  const handleCreate = async () => {
    if (!user || !form.patient_name || !form.specialist_name || !form.specialty || !form.reason) {
      toast.error("Please fill required fields"); return;
    }
    await supabase.from("referrals").insert({
      physician_id: user.id, ...form,
      icd_code: form.icd_code || null, notes: form.notes || null,
      scheduled_date: form.scheduled_date || null,
    });
    toast.success("Referral created");
    setDialogOpen(false);
    setForm({ patient_name: "", specialist_name: "", specialty: "", reason: "", icd_code: "", urgency: "routine", notes: "", scheduled_date: "" });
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
    toast.success(`Status updated to ${status}`);
    fetchReferrals();
  };

  const filtered = referrals.filter(r => {
    const matchSearch = !search || r.patient_name.toLowerCase().includes(search.toLowerCase()) || r.specialist_name.toLowerCase().includes(search.toLowerCase());
    const matchStatus = statusFilter === "all" || r.status === statusFilter;
    return matchSearch && matchStatus;
  });

  const statusCounts = referrals.reduce((acc, r) => { acc[r.status] = (acc[r.status] || 0) + 1; return acc; }, {} as Record<string, number>);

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
                <div><Label>Patient Name *</Label><Input value={form.patient_name} onChange={e => setForm({...form, patient_name: e.target.value})} /></div>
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

      {/* Status pipeline */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        {["pending","sent","scheduled","completed","cancelled"].map(s => (
          <Card key={s} className={`cursor-pointer transition-all ${statusFilter === s ? 'ring-2 ring-primary' : ''}`} onClick={() => setStatusFilter(statusFilter === s ? 'all' : s)}>
            <CardContent className="p-4 text-center">
              <p className="text-2xl font-bold text-foreground">{statusCounts[s] || 0}</p>
              <p className="text-xs text-muted-foreground capitalize">{s}</p>
            </CardContent>
          </Card>
        ))}
      </div>

      <div className="relative"><Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" /><Input className="pl-10" placeholder="Search referrals..." value={search} onChange={e => setSearch(e.target.value)} /></div>

      <div className="space-y-3">
        {loading ? <TableSkeleton rows={4} /> :
         filtered.length === 0 ? <p className="text-muted-foreground text-center py-8">No referrals found</p> :
         filtered.map(r => (
          <Card key={r.id}>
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
                    {r.icd_code && <Badge variant="outline" className="text-xs">{r.icd_code}</Badge>}
                    {r.scheduled_date && <span className="text-xs text-muted-foreground flex items-center gap-1"><Calendar className="w-3 h-3" />{format(new Date(r.scheduled_date), "MMM d, yyyy")}</span>}
                    <span className="text-xs text-muted-foreground flex items-center gap-1"><Clock className="w-3 h-3" />{format(new Date(r.created_at), "MMM d")}</span>
                  </div>
                </div>
                <Select onValueChange={v => updateStatus(r.id, v)}>
                  <SelectTrigger className="w-32"><SelectValue placeholder="Update" /></SelectTrigger>
                  <SelectContent>
                    {["pending","sent","scheduled","completed","cancelled"].filter(s => s !== r.status).map(s => (
                      <SelectItem key={s} value={s} className="capitalize">{s}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}
