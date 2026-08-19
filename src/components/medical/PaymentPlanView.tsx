import { useState, useEffect } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { toast } from "sonner";
import { DollarSign, Plus, Calendar, CreditCard } from "lucide-react";
import { format, addMonths } from "date-fns";
import { TableSkeleton } from "@/components/TableSkeleton";

export function PaymentPlanView() {
  const { user } = useAuth();
  const [plans, setPlans] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [form, setForm] = useState({
    patient_name: "", total_amount: "", num_installments: "6", start_date: format(new Date(), "yyyy-MM-dd"), notes: "",
  });

  const fetchPlans = async () => {
    if (!user) return;
    const { data } = await supabase.from("payment_plans").select("*")
      .eq("physician_id", user.id).order("created_at", { ascending: false });
    setPlans(data || []);
    setLoading(false);
  };

  useEffect(() => { fetchPlans(); }, [user]);

  const handleCreate = async () => {
    if (!user || !form.patient_name || !form.total_amount || !form.num_installments) {
      toast.error("Fill required fields"); return;
    }
    const total = parseFloat(form.total_amount);
    const installments = parseInt(form.num_installments);
    const monthly = Math.round((total / installments) * 100) / 100;
    const startDate = new Date(form.start_date);

    const { error } = await supabase.from("payment_plans").insert({
      physician_id: user.id, patient_name: form.patient_name,
      total_amount: total, monthly_amount: monthly, remaining_balance: total,
      start_date: form.start_date, num_installments: installments,
      next_payment_date: form.start_date, notes: form.notes || null,
    });
    if (error) { toast.error(`Could not create the payment plan: ${error.message}`); return; }
    toast.success("Payment plan created");
    setDialogOpen(false);
    setForm({ patient_name: "", total_amount: "", num_installments: "6", start_date: format(new Date(), "yyyy-MM-dd"), notes: "" });
    fetchPlans();
  };

  const recordPayment = async (plan: any) => {
    const newPaid = (plan.installments_paid || 0) + 1;
    const newBalance = Math.max(0, plan.remaining_balance - plan.monthly_amount);
    const isComplete = newPaid >= plan.num_installments;
    const nextDate = isComplete ? null : format(addMonths(new Date(plan.next_payment_date), 1), "yyyy-MM-dd");

    // A payment the patient made. Reported as recorded while the balance stays
    // where it was, they get chased for money they have already paid.
    const { error } = await supabase.from("payment_plans").update({
      installments_paid: newPaid, remaining_balance: newBalance,
      next_payment_date: nextDate, status: isComplete ? "completed" : "active",
    }).eq("id", plan.id);
    if (error) { toast.error(`Could not record the payment: ${error.message}`); return; }
    toast.success("Payment recorded");
    fetchPlans();
  };

  const activePlans = plans.filter(p => p.status === "active");
  const totalOutstanding = activePlans.reduce((s, p) => s + (p.remaining_balance || 0), 0);
  const overdueCount = activePlans.filter(p => p.next_payment_date && new Date(p.next_payment_date) < new Date()).length;

  return (
    <div className="flex-1 overflow-auto p-4 md:p-6 space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-foreground flex items-center gap-2"><DollarSign className="w-6 h-6 text-primary" />Payment Plans</h1>
          <p className="text-muted-foreground">Patient installment plan management</p>
        </div>
        <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
          <DialogTrigger asChild><Button><Plus className="w-4 h-4 mr-2" />New Plan</Button></DialogTrigger>
          <DialogContent>
            <DialogHeader><DialogTitle>Create Payment Plan</DialogTitle></DialogHeader>
            <div className="space-y-4">
              <div><Label>Patient Name *</Label><Input value={form.patient_name} onChange={e => setForm({...form, patient_name: e.target.value})} /></div>
              <div className="grid grid-cols-2 gap-4">
                <div><Label>Total Amount *</Label><Input type="number" value={form.total_amount} onChange={e => setForm({...form, total_amount: e.target.value})} placeholder="0.00" /></div>
                <div><Label># Installments *</Label><Input type="number" value={form.num_installments} onChange={e => setForm({...form, num_installments: e.target.value})} /></div>
              </div>
              {form.total_amount && form.num_installments && (
                <p className="text-sm text-muted-foreground">Monthly payment: ${(parseFloat(form.total_amount || "0") / parseInt(form.num_installments || "1")).toFixed(2)}</p>
              )}
              <div><Label>Start Date</Label><Input type="date" value={form.start_date} onChange={e => setForm({...form, start_date: e.target.value})} /></div>
              <div><Label>Notes</Label><Textarea value={form.notes} onChange={e => setForm({...form, notes: e.target.value})} /></div>
              <Button className="w-full" onClick={handleCreate}>Create Plan</Button>
            </div>
          </DialogContent>
        </Dialog>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <Card><CardContent className="p-4 text-center"><p className="text-2xl font-bold text-foreground">{activePlans.length}</p><p className="text-sm text-muted-foreground">Active Plans</p></CardContent></Card>
        <Card><CardContent className="p-4 text-center"><p className="text-2xl font-bold text-foreground">${totalOutstanding.toFixed(2)}</p><p className="text-sm text-muted-foreground">Total Outstanding</p></CardContent></Card>
        <Card><CardContent className="p-4 text-center"><p className="text-2xl font-bold text-foreground">{overdueCount}</p><p className="text-sm text-muted-foreground">Overdue</p></CardContent></Card>
      </div>

      {loading ? <TableSkeleton rows={4} /> :
       plans.length === 0 ? <Card><CardContent className="p-12 text-center"><DollarSign className="w-12 h-12 mx-auto text-muted-foreground mb-4" /><p className="text-muted-foreground">No payment plans</p></CardContent></Card> :
       plans.map(plan => {
        const pct = plan.num_installments > 0 ? ((plan.installments_paid || 0) / plan.num_installments) * 100 : 0;
        const isOverdue = plan.next_payment_date && new Date(plan.next_payment_date) < new Date() && plan.status === "active";
        return (
          <Card key={plan.id} className={isOverdue ? "border-destructive dark:border-destructive" : ""}>
            <CardContent className="p-4 space-y-3">
              <div className="flex items-start justify-between">
                <div>
                  <h3 className="font-semibold text-foreground">{plan.patient_name}</h3>
                  <p className="text-sm text-muted-foreground">${plan.monthly_amount}/mo × {plan.num_installments} installments</p>
                </div>
                <div className="flex items-center gap-2">
                  <Badge variant={plan.status === "active" ? "default" : plan.status === "completed" ? "secondary" : "destructive"}>{plan.status}</Badge>
                  {isOverdue && <Badge className="bg-destructive text-destructive dark:bg-destructive/10 dark:text-destructive">Overdue</Badge>}
                </div>
              </div>
              <div className="flex items-center justify-between text-sm">
                <span className="text-muted-foreground">Progress: {plan.installments_paid || 0}/{plan.num_installments}</span>
                <span className="text-foreground font-medium">${plan.remaining_balance?.toFixed(2)} remaining</span>
              </div>
              <Progress value={pct} className="h-2" />
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-3 text-xs text-muted-foreground">
                  {plan.next_payment_date && <span className="flex items-center gap-1"><Calendar className="w-3 h-3" />Next: {format(new Date(plan.next_payment_date), "MMM d, yyyy")}</span>}
                </div>
                {plan.status === "active" && (
                  <Button size="sm" variant="outline" onClick={() => recordPayment(plan)}>
                    <CreditCard className="w-3 h-3 mr-1" />Record Payment
                  </Button>
                )}
              </div>
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
}
