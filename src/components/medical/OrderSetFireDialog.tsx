import { useEffect, useState } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Checkbox } from '@/components/ui/checkbox';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Zap, Loader2, FlaskConical } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/hooks/useAuth';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { toast } from 'sonner';
import { bundleCounts, bundleItemKey, initialBundleSelection, type BundleItem } from '@/lib/orderBundles';
import { newRequisitionNumber, type RequisitionOrder } from '@/lib/requisition';
import { RequisitionDialog } from './RequisitionDialog';

export interface MatchedOrderSet {
  id: string;
  name: string;
  icd_code: string | null;
  diagnosis: string | null;
  orders: BundleItem[];
}

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  matches: MatchedOrderSet[];
  patientId: string;
  patientName: string;
  problemId?: string;
  /** Stored on the fire record. */
  triggerReason: string;
  /** Shown to the clinician instead of triggerReason, in their interface language. */
  triggerLabel?: string;
  /** Opened by the clinician rather than suggested: closing it records nothing. */
  manual?: boolean;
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

interface Applied {
  labs: RequisitionOrder[];
  counts: ReturnType<typeof bundleCounts>;
}

/**
 * Apply an order bundle to one patient. Each ticked item becomes its own order
 * on the chart; labs from one apply share a requisition number so they print
 * on one requisition. The bundle's diagnosis is not written onto the orders:
 * it is the bundle's name for itself, not a finding about this patient.
 */
export function OrderSetFireDialog({ open, onOpenChange, matches, patientId, patientName, problemId, triggerReason, triggerLabel, manual = false }: Props) {
  const { user } = useAuth();
  const ui = useUiTranslation();
  const [selected, setSelected] = useState<Record<string, boolean>>(() => initialBundleSelection(matches));
  const [submitting, setSubmitting] = useState(false);
  const [applied, setApplied] = useState<Applied | null>(null);
  const [requisitionOpen, setRequisitionOpen] = useState(false);
  const matchKey = matches.map((m) => m.id).join(',');

  useEffect(() => {
    if (!open) return;
    setSelected(initialBundleSelection(matches));
    setApplied(null);
    setRequisitionOpen(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, matchKey, patientId]);

  const toggle = (key: string) => setSelected(s => ({ ...s, [key]: !s[key] }));
  const typeLabel = (type: BundleItem['type']) => ui({ lab: 'Lab', medication: 'Medication', referral: 'Referral', task: 'Task' }[type]);

  const applyAll = async () => {
    if (!user) return;
    setSubmitting(true);
    const requisitionNumber = newRequisitionNumber();
    const labs: RequisitionOrder[] = [];
    const written: BundleItem[] = [];
    const fireRows: Record<string, unknown>[] = [];

    // Every write here is a clinical order. An item is only counted, and only
    // recorded in applied_items, once its row actually exists.
    try {
      for (const set of matches) {
        const appliedItems: BundleItem[] = [];
        for (let i = 0; i < set.orders.length; i++) {
          if (!selected[bundleItemKey(set.id, i)]) continue;
          const item = set.orders[i];

          if (item.type === 'lab') {
            const priority = item.urgency === 'stat' || item.urgency === 'urgent' ? item.urgency : 'routine';
            const { data, error } = await supabase.from('lab_orders').insert({
              physician_id: user.id,
              patient_id: patientId,
              patient_name: patientName,
              test_name: item.name,
              priority,
              notes: item.details || null,
              requisition_number: requisitionNumber,
              status: 'pending',
            }).select().single();
            if (error || !data) throw error ?? new Error(ui('The lab order could not be confirmed.'));
            labs.push({ id: data.id, patientId, testName: item.name, priority, notes: item.details || null, requisitionNumber, status: 'pending' });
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
          } else {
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
          }
          appliedItems.push(item);
          written.push(item);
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
        const { error } = await supabase.from('order_set_fires').insert(fireRows as never);
        if (error) throw error;
      }
    } catch (err) {
      const message = (err as { message?: string })?.message ?? ui('unknown error');
      toast.error(
        written.length
          ? ui('Order set only partly applied: {count} items were written before it failed. Check the chart. {message}', { count: written.length, message })
          : ui('Could not apply the order set: {message}', { message }),
      );
      return;
    } finally {
      setSubmitting(false);
    }

    const counts = bundleCounts(written);
    toast.success(ui('Applied: {labs} labs, {medications} medications, {referrals} referrals, {tasks} tasks', {
      labs: counts.lab, medications: counts.medication, referrals: counts.referral, tasks: counts.task,
    }));
    setApplied({ labs, counts });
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
      })) as never,
    );
    setSubmitting(false);
    if (error) {
      toast.error(ui('Could not record the dismissal: {message}', { message: error.message }));
      return;
    }
    onOpenChange(false);
  };

  return (
    <>
      <Dialog open={open && !requisitionOpen} onOpenChange={onOpenChange}>
        <DialogContent className="max-w-2xl max-h-[85vh] overflow-hidden flex flex-col">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Zap className="h-5 w-5 text-warning" />
              {ui('Apply order set for {patient}', { patient: patientName })}
            </DialogTitle>
            <DialogDescription>
              {manual ? ui('Chosen by you from Order Sets.') : ui('Reason: {reason}', { reason: triggerLabel ?? triggerReason })}
            </DialogDescription>
            {!manual && !applied && (
              <p className="text-xs text-muted-foreground">{ui('Suggested because this order set is set to auto-fire. Nothing has been ordered. Apply the items you want, or dismiss it.')}</p>
            )}
          </DialogHeader>

          {applied ? (
            <div className="space-y-3" role="status">
              <p className="text-sm">{ui('Applied: {labs} labs, {medications} medications, {referrals} referrals, {tasks} tasks', {
                labs: applied.counts.lab, medications: applied.counts.medication, referrals: applied.counts.referral, tasks: applied.counts.task,
              })}</p>
              {applied.labs.length > 0 && (
                <p className="text-sm text-muted-foreground">{ui('The labs share one requisition. Write it now or later from Lab Orders.')}</p>
              )}
              {applied.counts.referral > 0 && (
                <p className="text-sm text-muted-foreground">{ui('Referrals were added as tasks. Write each letter from Referral Letters, where it is drawn from the chart and you review it before it is sent.')}</p>
              )}
            </div>
          ) : (
            <ScrollArea className="flex-1 -mx-6 px-6">
              <div className="space-y-4">
                <p className="text-xs text-muted-foreground">{ui('Medications start unticked. Tick each one you mean to prescribe for this patient.')}</p>
                {matches.map(set => (
                  <div key={set.id} className="border border-border rounded-lg p-3">
                    <div className="flex items-center gap-2 mb-2">
                      <h4 className="font-semibold text-foreground">{set.name}</h4>
                      {set.icd_code && <Badge variant="outline" className="text-xs">{set.icd_code}</Badge>}
                    </div>
                    <div className="space-y-1.5">
                      {set.orders.map((item, i) => {
                        const key = bundleItemKey(set.id, i);
                        return (
                          <label key={key} className="flex items-start gap-2 p-2 rounded hover:bg-accent/40 cursor-pointer">
                            <Checkbox checked={!!selected[key]} onCheckedChange={() => toggle(key)} className="mt-0.5" />
                            <div className="flex-1 min-w-0">
                              <div className="flex items-center gap-2 flex-wrap">
                                <Badge className={`text-xs ${typeColor(item.type)}`}>{typeLabel(item.type)}</Badge>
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
          )}

          <DialogFooter>
            {applied ? (
              <>
                {applied.labs.length > 0 && (
                  <Button variant="outline" onClick={() => setRequisitionOpen(true)}>
                    <FlaskConical className="h-4 w-4 mr-2" />{ui('Write requisition')}
                  </Button>
                )}
                <Button onClick={() => onOpenChange(false)}>{ui('Done')}</Button>
              </>
            ) : (
              <>
                {manual
                  ? <Button variant="outline" onClick={() => onOpenChange(false)} disabled={submitting}>{ui('Cancel')}</Button>
                  : <Button variant="outline" onClick={dismissAll} disabled={submitting}>{ui('Dismiss')}</Button>}
                <Button onClick={applyAll} disabled={submitting}>
                  {submitting && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
                  {ui('Apply selected')}
                </Button>
              </>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {applied && (
        <RequisitionDialog
          open={open && requisitionOpen}
          onOpenChange={(next) => { if (!next) setRequisitionOpen(false); }}
          orders={applied.labs}
        />
      )}
    </>
  );
}
