import { useState, useEffect } from 'react';
import { Plus, Edit, Trash2, CreditCard, Check, X, Phone, Building2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import { useToast } from '@/hooks/use-toast';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/hooks/useAuth';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { format } from 'date-fns';
import { parseCalendarDate, toCalendarDate } from '@/lib/calendarDate';
import { saveInsurance, type InsuranceClient } from '@/lib/patientInsurance';

interface PatientInsurance {
  id: string;
  patientId: string;
  isPrimary: boolean;
  payerName: string;
  payerId?: string;
  memberId: string;
  groupNumber?: string;
  subscriberName?: string;
  subscriberDob?: Date;
  relationshipToPatient: string;
  planType: string;
  effectiveDate?: Date;
  terminationDate?: Date;
  copayAmount?: number;
  deductibleAmount?: number;
  insurancePhone?: string;
  notes?: string;
}

// Stored plan_type values offered in the form, in display order.
const PLAN_TYPES = ['HMO', 'PPO', 'Medicare', 'Medicaid', 'Other'] as const;

interface PatientInsuranceViewProps {
  patientId: string;
  patientName: string;
}

export function PatientInsuranceView({ patientId, patientName }: PatientInsuranceViewProps) {
  const { user } = useAuth();
  const { toast } = useToast();
  const ui = useUiTranslation();
  const [insurances, setInsurances] = useState<PatientInsurance[]>([]);
  const [loading, setLoading] = useState(true);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingInsurance, setEditingInsurance] = useState<PatientInsurance | null>(null);
  const [formData, setFormData] = useState({
    isPrimary: true,
    payerName: '',
    payerId: '',
    memberId: '',
    groupNumber: '',
    subscriberName: '',
    subscriberDob: '',
    relationshipToPatient: 'self',
    planType: 'Other',
    effectiveDate: '',
    terminationDate: '',
    copayAmount: '',
    deductibleAmount: '',
    insurancePhone: '',
    notes: '',
  });

  useEffect(() => {
    fetchInsurances();
  }, [patientId]);

  const fetchInsurances = async () => {
    if (!user || !patientId) return;
    setLoading(true);

    const { data, error } = await supabase
      .from('patient_insurance')
      .select('*')
      .eq('patient_id', patientId)
      .order('is_primary', { ascending: false });

    if (error) {
      toast({ title: ui('Error'), description: ui('Failed to load insurance information'), variant: 'destructive' });
    } else {
      setInsurances((data || []).map(ins => ({
        id: ins.id,
        patientId: ins.patient_id,
        isPrimary: ins.is_primary,
        payerName: ins.payer_name,
        payerId: ins.payer_id || undefined,
        memberId: ins.member_id,
        groupNumber: ins.group_number || undefined,
        subscriberName: ins.subscriber_name || undefined,
        subscriberDob: parseCalendarDate(ins.subscriber_dob) ?? undefined,
        relationshipToPatient: ins.relationship_to_patient || 'self',
        planType: ins.plan_type || 'Other',
        effectiveDate: parseCalendarDate(ins.effective_date) ?? undefined,
        terminationDate: parseCalendarDate(ins.termination_date) ?? undefined,
        copayAmount: ins.copay_amount || undefined,
        deductibleAmount: ins.deductible_amount || undefined,
        insurancePhone: ins.insurance_phone || undefined,
        notes: ins.notes || undefined,
      })));
    }
    setLoading(false);
  };

  const openNewDialog = () => {
    setEditingInsurance(null);
    setFormData({
      isPrimary: insurances.length === 0,
      payerName: '',
      payerId: '',
      memberId: '',
      groupNumber: '',
      subscriberName: patientName,
      subscriberDob: '',
      relationshipToPatient: 'self',
      planType: 'Other',
      effectiveDate: '',
      terminationDate: '',
      copayAmount: '',
      deductibleAmount: '',
      insurancePhone: '',
      notes: '',
    });
    setDialogOpen(true);
  };

  const openEditDialog = (insurance: PatientInsurance) => {
    setEditingInsurance(insurance);
    setFormData({
      isPrimary: insurance.isPrimary,
      payerName: insurance.payerName,
      payerId: insurance.payerId || '',
      memberId: insurance.memberId,
      groupNumber: insurance.groupNumber || '',
      subscriberName: insurance.subscriberName || '',
      subscriberDob: insurance.subscriberDob ? toCalendarDate(insurance.subscriberDob) : '',
      relationshipToPatient: insurance.relationshipToPatient,
      planType: insurance.planType,
      effectiveDate: insurance.effectiveDate ? toCalendarDate(insurance.effectiveDate) : '',
      terminationDate: insurance.terminationDate ? toCalendarDate(insurance.terminationDate) : '',
      copayAmount: insurance.copayAmount?.toString() || '',
      deductibleAmount: insurance.deductibleAmount?.toString() || '',
      insurancePhone: insurance.insurancePhone || '',
      notes: insurance.notes || '',
    });
    setDialogOpen(true);
  };

  const handleSave = async () => {
    if (!user || !formData.payerName || !formData.memberId) {
      toast({ title: ui('Missing Information'), description: ui('Payer name and Member ID are required'), variant: 'destructive' });
      return;
    }

    const insuranceData = {
      physician_id: user.id,
      patient_id: patientId,
      is_primary: formData.isPrimary,
      payer_name: formData.payerName,
      payer_id: formData.payerId || null,
      member_id: formData.memberId,
      group_number: formData.groupNumber || null,
      subscriber_name: formData.subscriberName || null,
      subscriber_dob: formData.subscriberDob || null,
      relationship_to_patient: formData.relationshipToPatient,
      plan_type: formData.planType,
      effective_date: formData.effectiveDate || null,
      termination_date: formData.terminationDate || null,
      copay_amount: formData.copayAmount ? parseFloat(formData.copayAmount) : null,
      deductible_amount: formData.deductibleAmount ? parseFloat(formData.deductibleAmount) : null,
      insurance_phone: formData.insurancePhone || null,
      notes: formData.notes || null,
    };

    // Save first, then make it the only primary. Clearing the others first,
    // excluding "the plan being edited", sent `id <> ''` for a new plan and the
    // database refused it as an invalid uuid: a first insurance never saved.
    const result = await saveInsurance(supabase as unknown as InsuranceClient, {
      patientId,
      editingId: editingInsurance?.id ?? null,
      values: insuranceData,
    });
    if (result.stage !== 'done') {
      if (result.stage === 'save') {
        toast({
          title: ui('Error'),
          description: editingInsurance ? ui('Failed to update insurance') : ui('Failed to add insurance'),
          variant: 'destructive',
        });
        return;
      }
      // Saved, but another plan is still marked primary: say exactly that.
      toast({
        title: ui('Error'),
        description: ui('The insurance was saved, but the previous primary plan could not be unmarked. Check which plan is primary.'),
        variant: 'destructive',
      });
    } else {
      toast(
        editingInsurance
          ? { title: ui('Insurance Updated'), description: ui('Insurance information has been saved') }
          : { title: ui('Insurance Added'), description: ui('New insurance has been added') },
      );
    }

    setDialogOpen(false);
    fetchInsurances();
  };

  const handleDelete = async (id: string) => {
    const { error } = await supabase
      .from('patient_insurance')
      .delete()
      .eq('id', id);

    if (error) {
      toast({ title: ui('Error'), description: ui('Failed to delete insurance'), variant: 'destructive' });
      return;
    }

    toast({ title: ui('Insurance Deleted'), description: ui('Insurance has been removed') });
    fetchInsurances();
  };

  // plan_type is stored. HMO, PPO, Medicare and Medicaid are acronyms and
  // program names, shown as themselves in every language; only "Other" is
  // interface copy. An unanticipated stored value is shown as itself.
  const planTypeLabel = (planType: string) => (planType === 'Other' ? ui('Other') : planType);

  // relationship_to_patient is stored lowercase and the card has always shown
  // it that way; an unanticipated stored value is shown as itself.
  const relationshipOnCard = (relationship: string) => {
    switch (relationship) {
      case 'spouse': return ui('spouse');
      case 'child': return ui('child');
      case 'other': return ui('other');
      default: return relationship;
    }
  };

  const getPlanTypeColor = (planType: string) => {
    switch (planType) {
      case 'Medicare': return 'bg-info/10 text-info border-info/30';
      case 'Medicaid': return 'bg-success/10 text-success border-success/30';
      case 'HMO': return 'bg-info/10 text-info border-info/30';
      case 'PPO': return 'bg-warning/10 text-warning border-warning/30';
      default: return 'bg-muted text-muted-foreground';
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center p-8">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary"></div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h3 className="text-lg font-medium flex items-center gap-2">
          <CreditCard className="w-5 h-5 text-primary" />
          {ui('Insurance Information')}
        </h3>
        <Button onClick={openNewDialog} size="sm">
          <Plus className="w-4 h-4 mr-2" />
          {ui('Add Insurance')}
        </Button>
      </div>

      {insurances.length === 0 ? (
        <Card className="border-dashed">
          <CardContent className="flex flex-col items-center justify-center py-8 text-center">
            <CreditCard className="w-12 h-12 text-muted-foreground mb-4" />
            <h4 className="font-medium text-muted-foreground">{ui('No Insurance on File')}</h4>
            <p className="text-sm text-muted-foreground mt-1">{ui('Add patient insurance information for billing')}</p>
            <Button onClick={openNewDialog} className="mt-4" variant="outline">
              <Plus className="w-4 h-4 mr-2" />
              {ui('Add Insurance')}
            </Button>
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-4">
          {insurances.map((insurance) => (
            <Card key={insurance.id} className={insurance.isPrimary ? 'ring-2 ring-primary' : ''}>
              <CardHeader className="pb-3">
                <div className="flex items-start justify-between">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-lg bg-primary/10 flex items-center justify-center">
                      <Building2 className="w-5 h-5 text-primary" />
                    </div>
                    <div>
                      <CardTitle className="text-base flex items-center gap-2">
                        {insurance.payerName}
                        {insurance.isPrimary && (
                          <Badge variant="default" className="text-xs">{ui('Primary')}</Badge>
                        )}
                      </CardTitle>
                      <div className="flex items-center gap-2 mt-1">
                        <Badge variant="outline" className={getPlanTypeColor(insurance.planType)}>
                          {planTypeLabel(insurance.planType)}
                        </Badge>
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-1">
                    <Button variant="ghost" size="icon" onClick={() => openEditDialog(insurance)}>
                      <Edit className="w-4 h-4" />
                    </Button>
                    <Button variant="ghost" size="icon" onClick={() => handleDelete(insurance.id)} className="text-destructive hover:text-destructive">
                      <Trash2 className="w-4 h-4" />
                    </Button>
                  </div>
                </div>
              </CardHeader>
              <CardContent>
                <div className="grid grid-cols-2 md:grid-cols-4 gap-4 text-sm">
                  <div>
                    <p className="text-muted-foreground">{ui('Member ID')}</p>
                    <p className="font-medium">{insurance.memberId}</p>
                  </div>
                  {insurance.groupNumber && (
                    <div>
                      <p className="text-muted-foreground">{ui('Group #')}</p>
                      <p className="font-medium">{insurance.groupNumber}</p>
                    </div>
                  )}
                  {insurance.copayAmount !== undefined && (
                    <div>
                      <p className="text-muted-foreground">{ui('Copay')}</p>
                      <p className="font-medium">${insurance.copayAmount.toFixed(2)}</p>
                    </div>
                  )}
                  {insurance.deductibleAmount !== undefined && (
                    <div>
                      <p className="text-muted-foreground">{ui('Deductible')}</p>
                      <p className="font-medium">${insurance.deductibleAmount.toFixed(2)}</p>
                    </div>
                  )}
                  {insurance.subscriberName && insurance.relationshipToPatient !== 'self' && (
                    <div>
                      <p className="text-muted-foreground">{ui('Subscriber')}</p>
                      <p className="font-medium">
                        {ui('{name} ({relationship})', {
                          name: insurance.subscriberName,
                          relationship: relationshipOnCard(insurance.relationshipToPatient),
                        })}
                      </p>
                    </div>
                  )}
                  {insurance.effectiveDate && (
                    <div>
                      <p className="text-muted-foreground">{ui('Effective Date')}</p>
                      <p className="font-medium">{format(insurance.effectiveDate, 'MM/dd/yyyy')}</p>
                    </div>
                  )}
                  {insurance.insurancePhone && (
                    <div>
                      <p className="text-muted-foreground">{ui('Phone')}</p>
                      <p className="font-medium flex items-center gap-1">
                        <Phone className="w-3 h-3" />
                        {insurance.insurancePhone}
                      </p>
                    </div>
                  )}
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {/* Add/Edit Insurance Dialog */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {editingInsurance ? ui('Edit Insurance') : ui('Add Insurance')}
            </DialogTitle>
          </DialogHeader>

          <div className="grid gap-4 py-4">
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="payerName">{ui('Payer Name *')}</Label>
                <Input
                  id="payerName"
                  value={formData.payerName}
                  onChange={(e) => setFormData({ ...formData, payerName: e.target.value })}
                  placeholder={ui('Blue Cross Blue Shield')}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="planType">{ui('Plan Type')}</Label>
                <Select value={formData.planType} onValueChange={(v) => setFormData({ ...formData, planType: v })}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {PLAN_TYPES.map((planType) => (
                      <SelectItem key={planType} value={planType}>{planTypeLabel(planType)}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="memberId">{ui('Member ID *')}</Label>
                <Input
                  id="memberId"
                  value={formData.memberId}
                  onChange={(e) => setFormData({ ...formData, memberId: e.target.value })}
                  placeholder={ui('XYZ123456789')}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="groupNumber">{ui('Group Number')}</Label>
                <Input
                  id="groupNumber"
                  value={formData.groupNumber}
                  onChange={(e) => setFormData({ ...formData, groupNumber: e.target.value })}
                  placeholder={ui('GRP001')}
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="payerId">{ui('Payer ID')}</Label>
                <Input
                  id="payerId"
                  value={formData.payerId}
                  onChange={(e) => setFormData({ ...formData, payerId: e.target.value })}
                  placeholder={ui('Electronic payer ID')}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="insurancePhone">{ui('Insurance Phone')}</Label>
                <Input
                  id="insurancePhone"
                  value={formData.insurancePhone}
                  onChange={(e) => setFormData({ ...formData, insurancePhone: e.target.value })}
                  placeholder="(800) 555-1234"
                />
              </div>
            </div>

            <div className="border-t pt-4">
              <h4 className="font-medium mb-3">{ui('Subscriber Information')}</h4>
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label htmlFor="subscriberName">{ui('Subscriber Name')}</Label>
                  <Input
                    id="subscriberName"
                    value={formData.subscriberName}
                    onChange={(e) => setFormData({ ...formData, subscriberName: e.target.value })}
                    placeholder={ui('Policy holder name')}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="relationshipToPatient">{ui('Relationship to Patient')}</Label>
                  <Select value={formData.relationshipToPatient} onValueChange={(v) => setFormData({ ...formData, relationshipToPatient: v })}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="self">{ui('Self')}</SelectItem>
                      <SelectItem value="spouse">{ui('Spouse')}</SelectItem>
                      <SelectItem value="child">{ui('Child')}</SelectItem>
                      <SelectItem value="other">{ui('Other')}</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-4 mt-4">
                <div className="space-y-2">
                  <Label htmlFor="subscriberDob">{ui('Subscriber DOB')}</Label>
                  <Input
                    id="subscriberDob"
                    type="date"
                    value={formData.subscriberDob}
                    onChange={(e) => setFormData({ ...formData, subscriberDob: e.target.value })}
                  />
                </div>
              </div>
            </div>

            <div className="border-t pt-4">
              <h4 className="font-medium mb-3">{ui('Coverage Details')}</h4>
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label htmlFor="effectiveDate">{ui('Effective Date')}</Label>
                  <Input
                    id="effectiveDate"
                    type="date"
                    value={formData.effectiveDate}
                    onChange={(e) => setFormData({ ...formData, effectiveDate: e.target.value })}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="terminationDate">{ui('Termination Date')}</Label>
                  <Input
                    id="terminationDate"
                    type="date"
                    value={formData.terminationDate}
                    onChange={(e) => setFormData({ ...formData, terminationDate: e.target.value })}
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-4 mt-4">
                <div className="space-y-2">
                  <Label htmlFor="copayAmount">{ui('Copay Amount ($)')}</Label>
                  <Input
                    id="copayAmount"
                    type="number"
                    step="0.01"
                    value={formData.copayAmount}
                    onChange={(e) => setFormData({ ...formData, copayAmount: e.target.value })}
                    placeholder="25.00"
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="deductibleAmount">{ui('Deductible Amount ($)')}</Label>
                  <Input
                    id="deductibleAmount"
                    type="number"
                    step="0.01"
                    value={formData.deductibleAmount}
                    onChange={(e) => setFormData({ ...formData, deductibleAmount: e.target.value })}
                    placeholder="1500.00"
                  />
                </div>
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="notes">{ui('Notes')}</Label>
              <Textarea
                id="notes"
                value={formData.notes}
                onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
                placeholder={ui('Additional notes about this insurance...')}
                rows={2}
              />
            </div>

            <div className="flex items-center gap-2">
              <input
                type="checkbox"
                id="isPrimary"
                checked={formData.isPrimary}
                onChange={(e) => setFormData({ ...formData, isPrimary: e.target.checked })}
                className="h-4 w-4"
              />
              <Label htmlFor="isPrimary" className="cursor-pointer">{ui('Set as Primary Insurance')}</Label>
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setDialogOpen(false)}>{ui('Cancel')}</Button>
            <Button onClick={handleSave}>
              {editingInsurance ? ui('Update Insurance') : ui('Add Insurance')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
