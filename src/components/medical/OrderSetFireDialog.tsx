import { useState } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Checkbox } from '@/components/ui/checkbox';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Zap, Loader2 } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/hooks/useAuth';
import { toast } from 'sonner';

interface OrderItem {
  type: 'lab' | 'medication' | 'referral' | 'task';
  name: string;
  details?: string;
  urgency?: string;
  dosage?: string;
  frequency?: string;
}

export interface MatchedOrderSet {
  id: string;
  name: string;
  icd_code: string | null;
  diagnosis: string | null;
  orders: OrderItem[];
}

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  matches: MatchedOrderSet[];
  patientId: string;
  patientName: string;
  problemId?: string;
  triggerReason: string;
}

const typeColor = (type: string) => {
  switch (type) {
    case 'lab': return 'bg-info/10 text-info';
    case 'medication': return 'bg-success/10 text-success';
    case 'referral': return 'bg-info/10 text-info';
    case 'task': return 'bg-warning/10 text-warning';
    default: return '';
  }
};

export function OrderSetFireDialog({ open, onOpenChange, matches, patientId, patientName, problemId, triggerReason }: Props) {
  const { user } = useAuth();
  const [selected, setSelected] = useState<Record<string, boolean>>(() => {
    // pre-check all items
    const init: Record<string, boolean> = {};
    matches.forEach(m => m.orders.forEach((_, i) => { init[`${m.id}:${i}`] = true; }));
    return init;
  });
  const [submitting, setSubmitting] = useState(false);

  const toggle = (key: string) => setSelected(s => ({ ...s, [key]: !s[key] }));

  const applyAll = async () => {
    if (!user) return;
    setSubmitting(true);
    let labCount = 0, medCount = 0, taskCount = 0;
    const fireRows: any[] = [];

    // Every write here is a clinical order — a lab, a prescription, a task —
    // and every one was unchecked, with "Applied: …" reported regardless. An
    // item is only counted, and only recorded in applied_items, once its row
    // actually exists.
    try {
      for (const set of matches) {
        const appliedItems: OrderItem[] = [];
        for (let i = 0; i < set.orders.length; i++) {
          if (!selected[`${set.id}:${i}`]) continue;
          const item = set.orders[i];

          if (item.type === 'lab') {
            const { error } = await supabase.from('lab_orders').insert({
              physician_id: user.id,
              patient_id: patientId,
              patient_name: patientName,
              test_name: item.name,
              priority: item.urgency || 'routine',
              ordering_diagnosis: set.diagnosis || null,
              status: 'pending',
            });
            if (error) throw error;
            labCount++;
          } else if (item.type === 'medication') {
            const { error } = await supabase.from('prescriptions').insert({
              physician_id: user.id,
              patient_id: patientId,
              patient_name: patientName,
              medication_name: item.name,
              dosage: item.dosage || item.details || '',
              frequency: item.frequency || '',
              refills: 0,
              warnings: [],
            });
            if (error) throw error;
            medCount++;
          } else if (item.type === 'task' || item.type === 'referral') {
            const { error } = await supabase.from('tasks').insert({
              physician_id: user.id,
              patient_id: patientId,
              patient_name: patientName,
              title: item.type === 'referral' ? `Referral: ${item.name}` : item.name,
              description: item.details || null,
              task_type: item.type === 'referral' ? 'referral' : 'general',
              priority: 'medium',
              status: 'pending',
            });
            if (error) throw error;
            taskCount++;
          }
          appliedItems.push(item);
        }

        fireRows.push({
          physician_id: user.id,
          patient_id: patientId,
          patient_name: patientName,
          order_set_id: set.id,
          problem_id: problemId || null,
          trigger_reason: triggerReason,
          status: 'applied',
          applied_items: appliedItems,
          resolved_at: new Date().toISOString(),
        });
      }

      if (fireRows.length) {
        const { error } = await supabase.from('order_set_fires').insert(fireRows);
        if (error) throw error;
      }
    } catch (err) {
      const applied = labCount + medCount + taskCount;
      const message = (err as { message?: string })?.message ?? 'unknown error';
      toast.error(
        applied
          ? `Order set only partly applied — ${applied} item${applied === 1 ? ' was' : 's were'} written before it failed; check the chart. ${message}`
          : `Could not apply the order set: ${message}`,
      );
      return;
    } finally {
      setSubmitting(false);
    }

    const parts = [];
    if (labCount) parts.push(`${labCount} lab${labCount > 1 ? 's' : ''}`);
    if (medCount) parts.push(`${medCount} medication${medCount > 1 ? 's' : ''}`);
    if (taskCount) parts.push(`${taskCount} task${taskCount > 1 ? 's' : ''}`);
    toast.success(`Applied: ${parts.join(', ') || 'no items'}`);
    onOpenChange(false);
  };

  const dismissAll = async () => {
    if (!user) return;
    setSubmitting(true);
    const { error } = await supabase.from('order_set_fires').insert(
      matches.map(set => ({
        physician_id: user.id,
        patient_id: patientId,
        patient_name: patientName,
        order_set_id: set.id,
        problem_id: problemId || null,
        trigger_reason: triggerReason,
        status: 'dismissed',
        applied_items: [],
        resolved_at: new Date().toISOString(),
      }))
    );
    setSubmitting(false);
    if (error) {
      toast.error(`Could not record the dismissal: ${error.message}`);
      return;
    }
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl max-h-[85vh] overflow-hidden flex flex-col">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Zap className="h-5 w-5 text-warning" />
            Suggested Order Sets
          </DialogTitle>
          <DialogDescription>
            Triggered by: <span className="text-foreground font-medium">{triggerReason}</span>
          </DialogDescription>
        </DialogHeader>

        <ScrollArea className="flex-1 -mx-6 px-6">
          <div className="space-y-4">
            {matches.map(set => (
              <div key={set.id} className="border border-border rounded-lg p-3">
                <div className="flex items-center gap-2 mb-2">
                  <h4 className="font-semibold text-foreground">{set.name}</h4>
                  {set.icd_code && <Badge variant="outline" className="text-xs">{set.icd_code}</Badge>}
                </div>
                <div className="space-y-1.5">
                  {set.orders.map((item, i) => {
                    const key = `${set.id}:${i}`;
                    return (
                      <label key={key} className="flex items-start gap-2 p-2 rounded hover:bg-accent/40 cursor-pointer">
                        <Checkbox checked={!!selected[key]} onCheckedChange={() => toggle(key)} className="mt-0.5" />
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <Badge className={`text-xs ${typeColor(item.type)}`}>{item.type}</Badge>
                            <span className="text-sm text-foreground">{item.name}</span>
                          </div>
                          {(item.details || item.dosage || item.frequency || item.urgency) && (
                            <p className="text-xs text-muted-foreground mt-0.5">
                              {[item.dosage, item.frequency, item.urgency, item.details].filter(Boolean).join(' • ')}
                            </p>
                          )}
                        </div>
                      </label>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </ScrollArea>

        <DialogFooter>
          <Button variant="outline" onClick={dismissAll} disabled={submitting}>Dismiss</Button>
          <Button onClick={applyAll} disabled={submitting}>
            {submitting && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
            Apply Selected
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
