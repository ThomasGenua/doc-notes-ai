import { usePracticeJurisdiction } from "@/hooks/usePracticeJurisdiction";
import { OhipCodeInput } from "./OhipCodeInput";
import { useState, useEffect } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { Slider } from "@/components/ui/slider";
import { api } from "@/lib/api/client";
import { useAuth } from "@/hooks/useAuth";
import { toast } from "sonner";
import { Heart, Plus, Target, Pill, Calendar, Trash2 } from "lucide-react";
import { format } from "date-fns";
import { TableSkeleton } from "@/components/TableSkeleton";

interface Goal { text: string; target_date: string; progress: number; }
interface Intervention { type: string; detail: string; }
interface CarePlan {
  id: string; patient_name: string; title: string; diagnosis: string | null;
  icd_code: string | null; status: string; start_date: string | null;
  target_date: string | null; goals: Goal[]; interventions: Intervention[];
  notes: string | null; created_at: string;
}

export function CarePlanBuilderView() {
  const { user } = useAuth();
  const { code: jurisdiction } = usePracticeJurisdiction();
  const [plans, setPlans] = useState<CarePlan[]>([]);
  const [loading, setLoading] = useState(true);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [statusFilter, setStatusFilter] = useState("all");
  const [form, setForm] = useState({
    patient_name: "", title: "", diagnosis: "", icd_code: "", target_date: "", notes: "",
    goals: [] as Goal[], interventions: [] as Intervention[],
  });
  const [newGoal, setNewGoal] = useState({ text: "", target_date: "" });
  const [newIntervention, setNewIntervention] = useState({ type: "medication", detail: "" });

  const fetchPlans = async () => {
    if (!user) return;
    const { data } = await api.from("care_plans").select("*")
      .eq("physician_id", user.id).order("created_at", { ascending: false });
    setPlans((data || []).map((d: any) => ({
      ...d,
      goals: Array.isArray(d.goals) ? d.goals : [],
      interventions: Array.isArray(d.interventions) ? d.interventions : [],
    })));
    setLoading(false);
  };

  useEffect(() => { fetchPlans(); }, [user]);

  const addGoal = () => {
    if (!newGoal.text) return;
    setForm({ ...form, goals: [...form.goals, { ...newGoal, progress: 0 }] });
    setNewGoal({ text: "", target_date: "" });
  };

  const addIntervention = () => {
    if (!newIntervention.detail) return;
    setForm({ ...form, interventions: [...form.interventions, newIntervention] });
    setNewIntervention({ type: "medication", detail: "" });
  };

  const handleCreate = async () => {
    if (!user || !form.patient_name || !form.title) { toast.error("Fill required fields"); return; }
    await api.from("care_plans").insert({
      physician_id: user.id, patient_name: form.patient_name, title: form.title,
      diagnosis: form.diagnosis || null, icd_code: form.icd_code || null,
      target_date: form.target_date || null, notes: form.notes || null,
      goals: form.goals, interventions: form.interventions,
    });
    toast.success("Care plan created");
    setDialogOpen(false);
    setForm({ patient_name: "", title: "", diagnosis: "", icd_code: "", target_date: "", notes: "", goals: [], interventions: [] });
    fetchPlans();
  };

  const updateGoalProgress = async (planId: string, goalIdx: number, progress: number) => {
    const plan = plans.find(p => p.id === planId);
    if (!plan) return;
    const updatedGoals = [...plan.goals];
    updatedGoals[goalIdx] = { ...updatedGoals[goalIdx], progress };
    await api.from("care_plans").update({ goals: updatedGoals }).eq("id", planId);
    fetchPlans();
  };

  const filtered = plans.filter(p => statusFilter === "all" || p.status === statusFilter);
  const avgProgress = (goals: Goal[]) => goals.length === 0 ? 0 : Math.round(goals.reduce((s, g) => s + g.progress, 0) / goals.length);

  return (
    <div className="flex-1 overflow-auto p-4 md:p-6 space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-foreground flex items-center gap-2">
            <Heart className="w-6 h-6 text-primary" /> Care Plan Builder
          </h1>
          <p className="text-muted-foreground">SMART goals, interventions, and progress tracking</p>
        </div>
        <div className="flex items-center gap-2">
          <Select value={statusFilter} onValueChange={setStatusFilter}>
            <SelectTrigger className="w-32"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All</SelectItem>
              <SelectItem value="active">Active</SelectItem>
              <SelectItem value="completed">Completed</SelectItem>
              <SelectItem value="on-hold">On Hold</SelectItem>
            </SelectContent>
          </Select>
          <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
            <DialogTrigger asChild><Button><Plus className="w-4 h-4 mr-2" />New Plan</Button></DialogTrigger>
            <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
              <DialogHeader><DialogTitle>Create Care Plan</DialogTitle></DialogHeader>
              <div className="space-y-4">
                <div className="grid grid-cols-2 gap-4">
                  <div><Label>Patient Name *</Label><Input value={form.patient_name} onChange={e => setForm({...form, patient_name: e.target.value})} /></div>
                  <div><Label>Plan Title *</Label><Input value={form.title} onChange={e => setForm({...form, title: e.target.value})} placeholder="e.g. Diabetes Management" /></div>
                </div>
                <div className="grid grid-cols-3 gap-4">
                  <div><Label>Diagnosis</Label><Input value={form.diagnosis} onChange={e => setForm({...form, diagnosis: e.target.value})} /></div>
                  <div>
                  <Label>{jurisdiction === 'CA' ? 'OHIP diagnostic code' : 'Diagnosis code'}</Label>
                  {jurisdiction === 'CA'
                    ? <OhipCodeInput kind="diagnostic" value={form.icd_code} onChange={icd_code => setForm({ ...form, icd_code })} />
                    : <Input value={form.icd_code} onChange={e => setForm({ ...form, icd_code: e.target.value })} />}
                </div>
                  <div><Label>Target Date</Label><Input type="date" value={form.target_date} onChange={e => setForm({...form, target_date: e.target.value})} /></div>
                </div>

                <Card><CardHeader className="pb-2"><CardTitle className="text-sm flex items-center gap-2"><Target className="w-4 h-4" />Goals</CardTitle></CardHeader>
                  <CardContent className="space-y-2">
                    {form.goals.map((g, i) => (
                      <div key={i} className="flex items-center gap-2 text-sm p-2 bg-muted rounded">
                        <Target className="w-3 h-3" /><span className="flex-1">{g.text}</span>
                        {g.target_date && <span className="text-muted-foreground">{g.target_date}</span>}
                        <Button variant="ghost" size="icon" className="h-6 w-6" onClick={() => setForm({...form, goals: form.goals.filter((_, j) => j !== i)})}><Trash2 className="w-3 h-3" /></Button>
                      </div>
                    ))}
                    <div className="flex gap-2">
                      <Input placeholder="Goal description" value={newGoal.text} onChange={e => setNewGoal({...newGoal, text: e.target.value})} className="flex-1" />
                      <Input type="date" value={newGoal.target_date} onChange={e => setNewGoal({...newGoal, target_date: e.target.value})} className="w-40" />
                      <Button variant="outline" size="sm" onClick={addGoal}>Add</Button>
                    </div>
                  </CardContent>
                </Card>

                <Card><CardHeader className="pb-2"><CardTitle className="text-sm flex items-center gap-2"><Pill className="w-4 h-4" />Interventions</CardTitle></CardHeader>
                  <CardContent className="space-y-2">
                    {form.interventions.map((iv, i) => (
                      <div key={i} className="flex items-center gap-2 text-sm p-2 bg-muted rounded">
                        <Badge variant="outline" className="text-xs">{iv.type}</Badge>
                        <span className="flex-1">{iv.detail}</span>
                        <Button variant="ghost" size="icon" className="h-6 w-6" onClick={() => setForm({...form, interventions: form.interventions.filter((_, j) => j !== i)})}><Trash2 className="w-3 h-3" /></Button>
                      </div>
                    ))}
                    <div className="flex gap-2">
                      <Select value={newIntervention.type} onValueChange={v => setNewIntervention({...newIntervention, type: v})}>
                        <SelectTrigger className="w-36"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="medication">Medication</SelectItem>
                          <SelectItem value="lifestyle">Lifestyle</SelectItem>
                          <SelectItem value="follow-up">Follow-up</SelectItem>
                          <SelectItem value="referral">Referral</SelectItem>
                          <SelectItem value="lab">Lab Work</SelectItem>
                        </SelectContent>
                      </Select>
                      <Input placeholder="Details" value={newIntervention.detail} onChange={e => setNewIntervention({...newIntervention, detail: e.target.value})} className="flex-1" />
                      <Button variant="outline" size="sm" onClick={addIntervention}>Add</Button>
                    </div>
                  </CardContent>
                </Card>

                <div><Label>Notes</Label><Textarea value={form.notes} onChange={e => setForm({...form, notes: e.target.value})} /></div>
                <Button className="w-full" onClick={handleCreate}>Create Care Plan</Button>
              </div>
            </DialogContent>
          </Dialog>
        </div>
      </div>

      {loading ? <TableSkeleton rows={4} /> :
       filtered.length === 0 ? <Card><CardContent className="p-12 text-center"><Heart className="w-12 h-12 mx-auto text-muted-foreground mb-4" /><p className="text-muted-foreground">No care plans found</p></CardContent></Card> :
       filtered.map(plan => (
        <Card key={plan.id}>
          <CardContent className="p-5 space-y-4">
            <div className="flex items-start justify-between">
              <div>
                <h3 className="font-semibold text-foreground">{plan.title}</h3>
                <p className="text-sm text-muted-foreground">{plan.patient_name} {plan.diagnosis && `· ${plan.diagnosis}`} {plan.icd_code && `(${plan.icd_code})`}</p>
              </div>
              <div className="flex items-center gap-2">
                <Badge variant={plan.status === 'active' ? 'default' : 'secondary'}>{plan.status}</Badge>
                <div className="text-right">
                  <p className="text-sm font-medium text-foreground">{avgProgress(plan.goals)}%</p>
                  <p className="text-xs text-muted-foreground">Overall</p>
                </div>
              </div>
            </div>

            {plan.goals.length > 0 && (
              <div className="space-y-2">
                <p className="text-xs font-medium text-muted-foreground uppercase">Goals</p>
                {plan.goals.map((g, i) => (
                  <div key={i} className="space-y-1">
                    <div className="flex items-center justify-between text-sm">
                      <span className="text-foreground">{g.text}</span>
                      <span className="text-muted-foreground">{g.progress}%</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <Progress value={g.progress} className="flex-1 h-2" />
                      <Slider value={[g.progress]} max={100} step={5} className="w-24" onValueChange={([v]) => updateGoalProgress(plan.id, i, v)} />
                    </div>
                  </div>
                ))}
              </div>
            )}

            {plan.interventions.length > 0 && (
              <div className="space-y-1">
                <p className="text-xs font-medium text-muted-foreground uppercase">Interventions</p>
                <div className="flex flex-wrap gap-2">
                  {plan.interventions.map((iv, i) => (
                    <Badge key={i} variant="outline" className="text-xs">
                      <span className="capitalize">{iv.type}:</span>&nbsp;{iv.detail}
                    </Badge>
                  ))}
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      ))}
    </div>
  );
}
