import { useState, useEffect } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/lib/api/client";
import { useAuth } from "@/hooks/useAuth";
import { toast } from "sonner";
import { Phone, Plus, Search, Calendar, Clock, CheckCircle } from "lucide-react";
import { format, differenceInDays } from "date-fns";
import { TableSkeleton } from "@/components/TableSkeleton";

const RECALL_TYPES = ["annual_visit", "follow_up", "screening", "chronic_care", "immunization", "lab_recheck"];

export function RecallManagementView() {
  const { user } = useAuth();
  const [recalls, setRecalls] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [dialogOpen, setDialogOpen] = useState(false);
  const [form, setForm] = useState({
    patient_name: "", recall_type: "annual_visit", last_visit_date: "", due_date: "",
    contact_method: "phone", notes: "",
  });

  const fetchRecalls = async () => {
    if (!user) return;
    const { data } = await api.from("recall_list").select("*")
      .eq("physician_id", user.id).order("due_date", { ascending: true });
    setRecalls(data || []);
    setLoading(false);
  };

  useEffect(() => { fetchRecalls(); }, [user]);

  const handleCreate = async () => {
    if (!user || !form.patient_name || !form.due_date) { toast.error("Fill required fields"); return; }
    const { error } = await api.from("recall_list").insert({
      physician_id: user.id, patient_name: form.patient_name,
      recall_type: form.recall_type, due_date: form.due_date,
      last_visit_date: form.last_visit_date || null,
      contact_method: form.contact_method, notes: form.notes || null,
    });
    if (error) { toast.error(`Could not add this recall: ${error.message}`); return; }
    toast.success("Recall entry created");
    setDialogOpen(false);
    setForm({ patient_name: "", recall_type: "annual_visit", last_visit_date: "", due_date: "", contact_method: "phone", notes: "" });
    fetchRecalls();
  };

  // A recall list is the record of who is overdue for care and who has been
  // chased. Every one of these reported success unchecked, so a patient could
  // be marked contacted, scheduled or dismissed in a staff member's mind while
  // the list still said otherwise — or, worse, the reverse.
  const markContacted = async (id: string) => {
    const recall = recalls.find(r => r.id === id);
    const { error } = await api.from("recall_list").update({
      attempts: (recall?.attempts || 0) + 1,
      last_contact_date: new Date().toISOString(),
      status: "contacted",
    }).eq("id", id);
    if (error) { toast.error(`Could not mark this recall as contacted: ${error.message}`); return; }
    toast.success("Marked as contacted");
    fetchRecalls();
  };

  const markScheduled = async (id: string) => {
    const { error } = await api.from("recall_list").update({ status: "scheduled" }).eq("id", id);
    if (error) { toast.error(`Could not mark this recall as scheduled: ${error.message}`); return; }
    toast.success("Marked as scheduled");
    fetchRecalls();
  };

  const dismiss = async (id: string) => {
    const { error } = await api.from("recall_list").update({ status: "dismissed" }).eq("id", id);
    if (error) { toast.error(`Could not dismiss this recall: ${error.message}`); return; }
    fetchRecalls();
  };

  const filtered = recalls.filter(r => {
    const matchSearch = !search || r.patient_name.toLowerCase().includes(search.toLowerCase());
    const matchStatus = statusFilter === "all" || r.status === statusFilter;
    return matchSearch && matchStatus;
  });

  const overdueCount = recalls.filter(r => r.status === "pending" && new Date(r.due_date) < new Date()).length;
  const pendingCount = recalls.filter(r => r.status === "pending").length;

  return (
    <div className="flex-1 overflow-auto p-4 md:p-6 space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-foreground flex items-center gap-2"><Phone className="w-6 h-6 text-primary" />Recall Management</h1>
          <p className="text-muted-foreground">Track and contact overdue patients</p>
        </div>
        <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
          <DialogTrigger asChild><Button><Plus className="w-4 h-4 mr-2" />Add Recall</Button></DialogTrigger>
          <DialogContent>
            <DialogHeader><DialogTitle>Add Patient Recall</DialogTitle></DialogHeader>
            <div className="space-y-4">
              <div><Label>Patient Name *</Label><Input value={form.patient_name} onChange={e => setForm({...form, patient_name: e.target.value})} /></div>
              <div className="grid grid-cols-2 gap-4">
                <div><Label>Recall Type</Label>
                  <Select value={form.recall_type} onValueChange={v => setForm({...form, recall_type: v})}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>{RECALL_TYPES.map(t => <SelectItem key={t} value={t} className="capitalize">{t.replace(/_/g, " ")}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
                <div><Label>Contact Method</Label>
                  <Select value={form.contact_method} onValueChange={v => setForm({...form, contact_method: v})}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="phone">Phone</SelectItem>
                      <SelectItem value="email">Email</SelectItem>
                      <SelectItem value="sms">SMS</SelectItem>
                      <SelectItem value="mail">Mail</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div><Label>Last Visit Date</Label><Input type="date" value={form.last_visit_date} onChange={e => setForm({...form, last_visit_date: e.target.value})} /></div>
                <div><Label>Due Date *</Label><Input type="date" value={form.due_date} onChange={e => setForm({...form, due_date: e.target.value})} /></div>
              </div>
              <div><Label>Notes</Label><Textarea value={form.notes} onChange={e => setForm({...form, notes: e.target.value})} /></div>
              <Button className="w-full" onClick={handleCreate}>Add to Recall List</Button>
            </div>
          </DialogContent>
        </Dialog>
      </div>

      <div className="grid grid-cols-3 gap-3">
        <Card><CardContent className="p-4 text-center"><p className="text-2xl font-bold text-foreground">{pendingCount}</p><p className="text-sm text-muted-foreground">Pending</p></CardContent></Card>
        <Card><CardContent className="p-4 text-center"><p className="text-2xl font-bold text-destructive">{overdueCount}</p><p className="text-sm text-muted-foreground">Overdue</p></CardContent></Card>
        <Card><CardContent className="p-4 text-center"><p className="text-2xl font-bold text-foreground">{recalls.filter(r => r.status === "scheduled").length}</p><p className="text-sm text-muted-foreground">Scheduled</p></CardContent></Card>
      </div>

      <div className="flex gap-3">
        <div className="relative flex-1"><Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" /><Input className="pl-10" placeholder="Search patients..." value={search} onChange={e => setSearch(e.target.value)} /></div>
        <Select value={statusFilter} onValueChange={setStatusFilter}>
          <SelectTrigger className="w-36"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Status</SelectItem>
            <SelectItem value="pending">Pending</SelectItem>
            <SelectItem value="contacted">Contacted</SelectItem>
            <SelectItem value="scheduled">Scheduled</SelectItem>
            <SelectItem value="dismissed">Dismissed</SelectItem>
          </SelectContent>
        </Select>
      </div>

      <div className="space-y-3">
        {loading ? <TableSkeleton rows={4} /> :
         filtered.length === 0 ? <p className="text-center text-muted-foreground py-8">No recall entries</p> :
         filtered.map(r => {
          const daysOverdue = differenceInDays(new Date(), new Date(r.due_date));
          const isOverdue = daysOverdue > 0 && r.status === "pending";
          return (
            <Card key={r.id} className={isOverdue ? "border-destructive dark:border-destructive" : ""}>
              <CardContent className="p-4">
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div className="flex-1 min-w-0 space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-semibold text-foreground">{r.patient_name}</span>
                      <Badge variant="outline" className="text-xs capitalize">{r.recall_type.replace(/_/g, " ")}</Badge>
                      <Badge variant={r.status === "scheduled" ? "default" : "secondary"} className="text-xs">{r.status}</Badge>
                      {isOverdue && <Badge className="bg-destructive/10 text-destructive text-xs">{daysOverdue}d overdue</Badge>}
                    </div>
                    <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
                      <span className="flex items-center gap-1"><Calendar className="w-3 h-3" />Due: {format(new Date(r.due_date), "MMM d, yyyy")}</span>
                      {r.last_visit_date && <span>Last visit: {format(new Date(r.last_visit_date), "MMM d, yyyy")}</span>}
                      <span>Attempts: {r.attempts || 0}</span>
                      <span className="capitalize">{r.contact_method}</span>
                    </div>
                  </div>
                  {r.status === "pending" || r.status === "contacted" ? (
                    <div className="flex w-full gap-1 sm:w-auto">
                      <Button size="sm" variant="outline" onClick={() => markContacted(r.id)}><Phone className="w-3 h-3 mr-1" />Contact</Button>
                      <Button size="sm" variant="outline" onClick={() => markScheduled(r.id)}><CheckCircle className="w-3 h-3 mr-1" />Scheduled</Button>
                    </div>
                  ) : null}
                </div>
              </CardContent>
            </Card>
          );
        })}
      </div>
    </div>
  );
}
