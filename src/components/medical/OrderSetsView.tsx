import { useState, useEffect } from 'react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Switch } from '@/components/ui/switch';
import { Plus, Trash2, Search, ClipboardList, Play, Edit, Copy, Loader2, Zap } from 'lucide-react';
import { api } from '@/lib/api/client';
import { useAuth } from '@/hooks/useAuth';
import { useActivePatients } from '@/hooks/useActivePatients';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { toast } from 'sonner';
import { OrderSetFireDialog } from './OrderSetFireDialog';

interface OrderItem {
  type: 'lab' | 'medication' | 'referral' | 'task';
  name: string;
  details?: string;
  urgency?: string;
  dosage?: string;
  frequency?: string;
}

interface OrderSet {
  id: string;
  name: string;
  description: string | null;
  diagnosis: string | null;
  icd_code: string | null;
  orders: OrderItem[];
  is_active: boolean;
  auto_fire?: boolean;
  trigger_icd_codes?: string[];
  trigger_keywords?: string[];
  created_at: string;
}

const DEFAULT_TEMPLATES: Omit<OrderSet, 'id' | 'created_at'>[] = [
  {
    name: 'New Diabetes Workup',
    description: 'Initial workup for suspected Type 2 Diabetes',
    diagnosis: 'Type 2 Diabetes Mellitus',
    icd_code: 'E11.9',
    orders: [
      { type: 'lab', name: 'HbA1c', urgency: 'routine' },
      { type: 'lab', name: 'Fasting Glucose', urgency: 'routine' },
      { type: 'lab', name: 'Comprehensive Metabolic Panel', urgency: 'routine' },
      { type: 'lab', name: 'Lipid Panel', urgency: 'routine' },
      { type: 'lab', name: 'Urinalysis with Microalbumin', urgency: 'routine' },
      { type: 'medication', name: 'Metformin', dosage: '500mg', frequency: 'twice daily' },
      { type: 'referral', name: 'Ophthalmology', details: 'Annual diabetic eye exam' },
      { type: 'referral', name: 'Nutrition/Dietitian', details: 'Diabetic diet counseling' },
      { type: 'task', name: 'Schedule 3-month follow-up' },
    ],
    is_active: true,
  },
  {
    name: 'Chest Pain Evaluation',
    description: 'Initial workup for acute chest pain',
    diagnosis: 'Chest Pain, unspecified',
    icd_code: 'R07.9',
    orders: [
      { type: 'lab', name: 'Troponin I', urgency: 'stat' },
      { type: 'lab', name: 'CBC', urgency: 'stat' },
      { type: 'lab', name: 'BMP', urgency: 'stat' },
      { type: 'lab', name: 'D-Dimer', urgency: 'stat' },
      { type: 'lab', name: 'BNP', urgency: 'stat' },
      { type: 'task', name: 'Order 12-lead ECG' },
      { type: 'task', name: 'Order Chest X-ray' },
    ],
    is_active: true,
  },
  {
    name: 'Annual Physical - Adult',
    description: 'Routine annual physical examination labs and screening',
    diagnosis: 'Annual physical',
    icd_code: 'Z00.00',
    orders: [
      { type: 'lab', name: 'CBC', urgency: 'routine' },
      { type: 'lab', name: 'Comprehensive Metabolic Panel', urgency: 'routine' },
      { type: 'lab', name: 'Lipid Panel', urgency: 'routine' },
      { type: 'lab', name: 'TSH', urgency: 'routine' },
      { type: 'lab', name: 'Urinalysis', urgency: 'routine' },
      { type: 'task', name: 'Review immunization status' },
      { type: 'task', name: 'Schedule follow-up if needed' },
    ],
    is_active: true,
  },
];

export function OrderSetsView() {
  const { user } = useAuth();
  const ui = useUiTranslation();
  const { patients: activePatients, error: patientsError } = useActivePatients();
  const [applySet, setApplySet] = useState<OrderSet | null>(null);
  const [applyPatientId, setApplyPatientId] = useState('');
  const [applyConfirmed, setApplyConfirmed] = useState(false);
  const applyPatient = activePatients?.find(p => p.id === applyPatientId) ?? null;
  const closeApply = () => { setApplySet(null); setApplyPatientId(''); setApplyConfirmed(false); };
  const [orderSets, setOrderSets] = useState<OrderSet[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [showDialog, setShowDialog] = useState(false);
  const [editingSet, setEditingSet] = useState<OrderSet | null>(null);

  // Form state
  const [formName, setFormName] = useState('');
  const [formDescription, setFormDescription] = useState('');
  const [formDiagnosis, setFormDiagnosis] = useState('');
  const [formIcdCode, setFormIcdCode] = useState('');
  const [formOrders, setFormOrders] = useState<OrderItem[]>([]);
  const [formAutoFire, setFormAutoFire] = useState(false);
  const [formTriggerIcd, setFormTriggerIcd] = useState('');
  const [formTriggerKeywords, setFormTriggerKeywords] = useState('');

  // New order item
  const [newOrderType, setNewOrderType] = useState<OrderItem['type']>('lab');
  const [newOrderName, setNewOrderName] = useState('');
  const [newOrderDetails, setNewOrderDetails] = useState('');

  useEffect(() => {
    if (user) fetchOrderSets();
  }, [user]);

  const fetchOrderSets = async () => {
    if (!user) return;
    setLoading(true);
    const { data } = await api
      .from('order_sets')
      .select('*')
      .eq('physician_id', user.id)
      .order('name');
    if (data) {
      setOrderSets(data.map(d => ({
        ...d,
        orders: (d.orders as any) || [],
      })));
    }
    setLoading(false);
  };

  const openNewDialog = (template?: Omit<OrderSet, 'id' | 'created_at'>) => {
    setEditingSet(null);
    setFormName(template?.name || '');
    setFormDescription(template?.description || '');
    setFormDiagnosis(template?.diagnosis || '');
    setFormIcdCode(template?.icd_code || '');
    setFormOrders(template?.orders || []);
    setFormAutoFire(template?.auto_fire || false);
    setFormTriggerIcd((template?.trigger_icd_codes || []).join(', '));
    setFormTriggerKeywords((template?.trigger_keywords || []).join(', '));
    setShowDialog(true);
  };

  const openEditDialog = (set: OrderSet) => {
    setEditingSet(set);
    setFormName(set.name);
    setFormDescription(set.description || '');
    setFormDiagnosis(set.diagnosis || '');
    setFormIcdCode(set.icd_code || '');
    setFormOrders(set.orders);
    setFormAutoFire(set.auto_fire || false);
    setFormTriggerIcd((set.trigger_icd_codes || []).join(', '));
    setFormTriggerKeywords((set.trigger_keywords || []).join(', '));
    setShowDialog(true);
  };

  const addOrderItem = () => {
    if (!newOrderName.trim()) return;
    setFormOrders([...formOrders, { type: newOrderType, name: newOrderName, details: newOrderDetails || undefined }]);
    setNewOrderName('');
    setNewOrderDetails('');
  };

  const removeOrderItem = (index: number) => {
    setFormOrders(formOrders.filter((_, i) => i !== index));
  };

  const saveOrderSet = async () => {
    if (!user || !formName.trim()) return;
    const splitTags = (s: string) => s.split(',').map(t => t.trim()).filter(Boolean);
    const payload = {
      physician_id: user.id,
      name: formName.trim(),
      description: formDescription || null,
      diagnosis: formDiagnosis || null,
      icd_code: formIcdCode || null,
      orders: formOrders as any,
      is_active: true,
      auto_fire: formAutoFire,
      trigger_icd_codes: splitTags(formTriggerIcd),
      trigger_keywords: splitTags(formTriggerKeywords),
    };

    if (editingSet) {
      const { error } = await api.from('order_sets').update(payload).eq('id', editingSet.id);
      if (error) { toast.error('Failed to update'); return; }
      toast.success('Order set updated');
    } else {
      const { error } = await api.from('order_sets').insert(payload);
      if (error) { toast.error('Failed to create'); return; }
      toast.success('Order set created');
    }
    setShowDialog(false);
    fetchOrderSets();
  };

  const deleteOrderSet = async (id: string) => {
    const { error } = await api.from('order_sets').delete().eq('id', id);
    if (error) { toast.error('Failed to delete'); return; }
    toast.success('Order set deleted');
    fetchOrderSets();
  };

  const duplicateOrderSet = (set: OrderSet) => {
    openNewDialog({
      name: `${set.name} (Copy)`,
      description: set.description,
      diagnosis: set.diagnosis,
      icd_code: set.icd_code,
      orders: [...set.orders],
      is_active: true,
    });
  };

  const typeColor = (type: string) => {
    switch (type) {
      case 'lab': return 'bg-info/10 text-info';
      case 'medication': return 'bg-success/10 text-success';
      case 'referral': return 'bg-info/10 text-info';
      case 'task': return 'bg-warning/10 text-warning';
      default: return '';
    }
  };

  const filtered = orderSets.filter(s =>
    s.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
    (s.diagnosis || '').toLowerCase().includes(searchQuery.toLowerCase())
  );

  return (
    <ScrollArea className="flex-1">
      <div className="p-4 md:p-6 space-y-6 max-w-6xl mx-auto">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-2xl font-bold text-foreground flex items-center gap-2">
              <ClipboardList className="h-6 w-6 text-primary" />
              Order Sets
            </h1>
            <p className="text-muted-foreground">Pre-built bundles of labs, medications, and orders</p>
          </div>
          <Button onClick={() => openNewDialog()}>
            <Plus className="h-4 w-4 mr-2" /> New Order Set
          </Button>
        </div>

        <div className="relative">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input
            className="pl-9"
            placeholder="Search order sets..."
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
          />
        </div>

        {/* Templates */}
        {orderSets.length === 0 && !loading && (
          <Card>
            <CardHeader>
              <CardTitle className="text-lg">Quick Start Templates</CardTitle>
              <CardDescription>Get started with common order set templates</CardDescription>
            </CardHeader>
            <CardContent className="grid grid-cols-1 md:grid-cols-3 gap-3">
              {DEFAULT_TEMPLATES.map((tpl, i) => (
                <Card key={i} className="cursor-pointer hover:bg-accent/50 transition-colors" onClick={() => openNewDialog(tpl)}>
                  <CardContent className="py-4">
                    <p className="font-medium text-foreground">{tpl.name}</p>
                    <p className="text-xs text-muted-foreground mt-1">{tpl.orders.length} orders • {tpl.icd_code}</p>
                  </CardContent>
                </Card>
              ))}
            </CardContent>
          </Card>
        )}

        {/* Order Sets List */}
        {loading ? (
          <div className="flex justify-center py-12"><Loader2 className="h-8 w-8 animate-spin text-muted-foreground" /></div>
        ) : (
          <div className="space-y-3">
            {filtered.map(set => (
              <Card key={set.id}>
                <CardContent className="py-4">
                  <div className="flex items-start justify-between">
                    <div className="flex-1">
                      <div className="flex items-center gap-2 mb-1 flex-wrap">
                        <h3 className="font-semibold text-foreground">{set.name}</h3>
                        {set.icd_code && <Badge variant="outline" className="text-xs">{set.icd_code}</Badge>}
                        {set.auto_fire && (
                          <Badge className="text-xs bg-warning/10 text-warning border-warning/30">
                            <Zap className="h-3 w-3 mr-1" /> Auto-fire
                          </Badge>
                        )}
                      </div>
                      {set.description && <p className="text-sm text-muted-foreground mb-2">{set.description}</p>}
                      <div className="flex flex-wrap gap-1">
                        {set.orders.map((order, i) => (
                          <Badge key={i} className={`text-xs ${typeColor(order.type)}`}>
                            {order.type}: {order.name}
                          </Badge>
                        ))}
                      </div>
                    </div>
                    <div className="flex gap-1">
                      <Button variant="outline" size="sm" onClick={() => setApplySet(set)} disabled={set.orders.length === 0}>
                        <Play className="h-4 w-4 mr-1" />{ui('Apply to patient')}
                      </Button>
                      <Button variant="ghost" size="icon" onClick={() => openEditDialog(set)}><Edit className="h-4 w-4" /></Button>
                      <Button variant="ghost" size="icon" onClick={() => duplicateOrderSet(set)}><Copy className="h-4 w-4" /></Button>
                      <Button variant="ghost" size="icon" onClick={() => deleteOrderSet(set.id)}><Trash2 className="h-4 w-4 text-destructive" /></Button>
                    </div>
                  </div>
                </CardContent>
              </Card>
            ))}
            {filtered.length === 0 && !loading && orderSets.length > 0 && (
              <p className="text-center text-muted-foreground py-8">No order sets match your search.</p>
            )}
          </div>
        )}

        {/* Apply to a patient */}
        <Dialog open={!!applySet && !applyConfirmed} onOpenChange={(open) => { if (!open) closeApply(); }}>
          <DialogContent className="max-w-md">
            <DialogHeader>
              <DialogTitle>{ui('Apply {name}', { name: applySet?.name ?? '' })}</DialogTitle>
            </DialogHeader>
            <div className="space-y-2">
              <Label htmlFor="order-set-patient">{ui('Patient')}</Label>
              {patientsError
                ? <p role="alert" className="text-sm text-destructive">{patientsError}</p>
                : (
                  <Select value={applyPatientId} onValueChange={setApplyPatientId}>
                    <SelectTrigger id="order-set-patient"><SelectValue placeholder={ui('Choose a patient')} /></SelectTrigger>
                    <SelectContent>
                      {(activePatients ?? []).map(p => (
                        <SelectItem key={p.id} value={p.id}>{p.lastName}, {p.firstName}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              <p className="text-xs text-muted-foreground">{ui('You choose which items to order on the next screen. Nothing is written to the chart until you apply.')}</p>
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={closeApply}>{ui('Cancel')}</Button>
              <Button onClick={() => setApplyConfirmed(true)} disabled={!applyPatient}>{ui('Continue')}</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
        {applySet && applyPatient && (
          <OrderSetFireDialog
            open={applyConfirmed}
            onOpenChange={(open) => { if (!open) closeApply(); }}
            matches={[{ id: applySet.id, name: applySet.name, icd_code: applySet.icd_code, diagnosis: applySet.diagnosis, orders: applySet.orders }]}
            patientId={applyPatient.id}
            patientName={`${applyPatient.firstName} ${applyPatient.lastName}`}
            triggerReason="Applied by hand from Order Sets"
            manual
          />
        )}

        {/* Create/Edit Dialog */}
        <Dialog open={showDialog} onOpenChange={setShowDialog}>
          <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle>{editingSet ? 'Edit Order Set' : 'New Order Set'}</DialogTitle>
            </DialogHeader>
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <Label>Name *</Label>
                  <Input value={formName} onChange={e => setFormName(e.target.value)} placeholder="e.g. New Diabetes Workup" />
                </div>
                <div>
                  <Label>ICD Code</Label>
                  <Input value={formIcdCode} onChange={e => setFormIcdCode(e.target.value)} placeholder="e.g. E11.9" />
                </div>
              </div>
              <div>
                <Label>Diagnosis</Label>
                <Input value={formDiagnosis} onChange={e => setFormDiagnosis(e.target.value)} placeholder="e.g. Type 2 Diabetes Mellitus" />
              </div>
              <div>
                <Label>Description</Label>
                <Textarea value={formDescription} onChange={e => setFormDescription(e.target.value)} placeholder="Describe the order set..." />
              </div>

              {/* Auto-fire */}
              <div className="rounded-lg border border-border p-3 space-y-3 bg-muted/30">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <Label className="flex items-center gap-2 text-sm">
                      <Zap className="h-4 w-4 text-warning" />
                      Auto-fire when matching diagnosis added
                    </Label>
                    <p className="text-xs text-muted-foreground mt-1">
                      Suggest this order set when a matching problem is added to the patient's problem list.
                    </p>
                  </div>
                  <Switch checked={formAutoFire} onCheckedChange={setFormAutoFire} />
                </div>
                {formAutoFire && (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-2 border-t border-border">
                    <div>
                      <Label className="text-xs">Additional trigger ICD codes</Label>
                      <Input
                        value={formTriggerIcd}
                        onChange={e => setFormTriggerIcd(e.target.value)}
                        placeholder="E11.8, E11.65 (comma-separated)"
                      />
                    </div>
                    <div>
                      <Label className="text-xs">Trigger keywords (problem name contains)</Label>
                      <Input
                        value={formTriggerKeywords}
                        onChange={e => setFormTriggerKeywords(e.target.value)}
                        placeholder="diabetes, hyperglycemia"
                      />
                    </div>
                  </div>
                )}
              </div>


              {/* Order Items */}
              <div>
                <Label>Orders ({formOrders.length})</Label>
                {formOrders.length > 0 && (
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Type</TableHead>
                        <TableHead>Name</TableHead>
                        <TableHead>Details</TableHead>
                        <TableHead className="w-10"></TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {formOrders.map((order, i) => (
                        <TableRow key={i}>
                          <TableCell><Badge className={`text-xs ${typeColor(order.type)}`}>{order.type}</Badge></TableCell>
                          <TableCell className="text-sm">{order.name}</TableCell>
                          <TableCell className="text-sm text-muted-foreground">{order.details || order.dosage || order.urgency || '-'}</TableCell>
                          <TableCell>
                            <Button variant="ghost" size="icon" onClick={() => removeOrderItem(i)}>
                              <Trash2 className="h-3 w-3 text-destructive" />
                            </Button>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                )}

                <div className="flex gap-2 mt-2">
                  <Select value={newOrderType} onValueChange={v => setNewOrderType(v as OrderItem['type'])}>
                    <SelectTrigger className="w-32"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="lab">Lab</SelectItem>
                      <SelectItem value="medication">Medication</SelectItem>
                      <SelectItem value="referral">Referral</SelectItem>
                      <SelectItem value="task">Task</SelectItem>
                    </SelectContent>
                  </Select>
                  <Input className="flex-1" value={newOrderName} onChange={e => setNewOrderName(e.target.value)} placeholder="Order name" />
                  <Input className="flex-1" value={newOrderDetails} onChange={e => setNewOrderDetails(e.target.value)} placeholder="Details (optional)" />
                  <Button variant="outline" onClick={addOrderItem}><Plus className="h-4 w-4" /></Button>
                </div>
              </div>
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setShowDialog(false)}>Cancel</Button>
              <Button onClick={saveOrderSet} disabled={!formName.trim()}>{editingSet ? 'Update' : 'Create'}</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>
    </ScrollArea>
  );
}
