import { useState, useEffect } from 'react';
import { Plus, Edit, Trash2, DollarSign, Search, FileCode } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useToast } from '@/hooks/use-toast';
import { api } from '@/lib/api/client';
import { useAuth } from '@/hooks/useAuth';
import { format } from 'date-fns';
import type { BillableService } from '@/lib/provinces';

/** Services a code can be marked as the suggestion for, on the E-Consults and Group Visits screens. */
const SERVICE_LABELS: Record<BillableService, string> = { econsult: 'E-consult', group_visit: 'Group visit' };
const NO_SERVICE = 'none';
const NO_PAYER = 'default';

interface FeeSchedule {
  id: string;
  payerId?: string;
  payerName?: string;
  cptCode: string;
  description?: string;
  contractedRate: number;
  effectiveDate?: Date;
  terminationDate?: Date;
  serviceKey?: BillableService;
}

interface Payer {
  id: string;
  name: string;
}

export function FeeScheduleView() {
  const { user } = useAuth();
  const { toast } = useToast();
  const [feeSchedules, setFeeSchedules] = useState<FeeSchedule[]>([]);
  const [payers, setPayers] = useState<Payer[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedPayerId, setSelectedPayerId] = useState<string>('all');
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingFee, setEditingFee] = useState<FeeSchedule | null>(null);
  const [formData, setFormData] = useState({
    payerId: '',
    cptCode: '',
    description: '',
    contractedRate: '',
    effectiveDate: '',
    terminationDate: '',
    serviceKey: NO_SERVICE as string,
  });

  useEffect(() => {
    fetchPayers();
    fetchFeeSchedules();
  }, [user]);

  const fetchPayers = async () => {
    if (!user) return;

    const { data } = await api
      .from('payers')
      .select('id, name')
      .eq('physician_id', user.id)
      .eq('is_active', true)
      .order('name');

    if (data) {
      setPayers(data.map(p => ({ id: p.id, name: p.name })));
    }
  };

  const fetchFeeSchedules = async () => {
    if (!user) return;
    setLoading(true);

    const { data, error } = await api
      .from('fee_schedules')
      .select(`
        *,
        payers (name)
      `)
      .eq('physician_id', user.id)
      .order('cpt_code');

    if (error) {
      toast({ title: 'Error', description: 'Failed to load fee schedules', variant: 'destructive' });
    } else {
      setFeeSchedules((data || []).map(f => ({
        id: f.id,
        payerId: f.payer_id || undefined,
        // The embedded payer is not in the generated row types: those describe
        // the table's own columns, and `select('*, payers(name)')` returns a
        // nested object PostgREST synthesises per query. api-js recovered
        // this with generics over the select string; the adapter does not, so
        // the shape is stated here instead of inferred.
        payerName: (f as unknown as { payers?: { name?: string } }).payers?.name || 'Default',
        cptCode: f.cpt_code,
        description: f.description || undefined,
        contractedRate: parseFloat(String(f.contracted_rate)),
        effectiveDate: f.effective_date ? new Date(f.effective_date) : undefined,
        terminationDate: f.termination_date ? new Date(f.termination_date) : undefined,
        serviceKey: f.service_key === 'econsult' || f.service_key === 'group_visit' ? f.service_key : undefined,
      })));
    }
    setLoading(false);
  };

  const openNewDialog = () => {
    setEditingFee(null);
    setFormData({
      payerId: '',
      cptCode: '',
      description: '',
      contractedRate: '',
      effectiveDate: '',
      terminationDate: '',
      serviceKey: NO_SERVICE,
    });
    setDialogOpen(true);
  };

  const openEditDialog = (fee: FeeSchedule) => {
    setEditingFee(fee);
    setFormData({
      payerId: fee.payerId || '',
      cptCode: fee.cptCode,
      description: fee.description || '',
      contractedRate: String(fee.contractedRate),
      effectiveDate: fee.effectiveDate ? format(fee.effectiveDate, 'yyyy-MM-dd') : '',
      terminationDate: fee.terminationDate ? format(fee.terminationDate, 'yyyy-MM-dd') : '',
      serviceKey: fee.serviceKey ?? NO_SERVICE,
    });
    setDialogOpen(true);
  };

  const handleSave = async () => {
    if (!user || !formData.cptCode || !formData.contractedRate) {
      toast({ title: 'Missing Information', description: 'Fee code and rate are required', variant: 'destructive' });
      return;
    }

    const feeData = {
      physician_id: user.id,
      payer_id: formData.payerId && formData.payerId !== NO_PAYER ? formData.payerId : null,
      cpt_code: formData.cptCode.toUpperCase(),
      description: formData.description || null,
      contracted_rate: parseFloat(formData.contractedRate),
      effective_date: formData.effectiveDate || null,
      termination_date: formData.terminationDate || null,
      service_key: formData.serviceKey === NO_SERVICE ? null : formData.serviceKey,
    };

    if (editingFee) {
      const { error } = await api
        .from('fee_schedules')
        .update(feeData)
        .eq('id', editingFee.id);

      if (error) {
        toast({ title: 'Error', description: 'Failed to update fee schedule', variant: 'destructive' });
        return;
      }
      toast({ title: 'Fee Updated', description: 'Fee schedule has been saved' });
    } else {
      const { error } = await api
        .from('fee_schedules')
        .insert(feeData);

      if (error) {
        toast({ title: 'Error', description: 'Failed to add fee schedule', variant: 'destructive' });
        return;
      }
      toast({ title: 'Fee Added', description: 'New fee schedule entry has been added' });
    }

    setDialogOpen(false);
    fetchFeeSchedules();
  };

  const handleDelete = async (id: string) => {
    const { error } = await api
      .from('fee_schedules')
      .delete()
      .eq('id', id);

    if (error) {
      toast({ title: 'Error', description: 'Failed to delete fee schedule', variant: 'destructive' });
      return;
    }

    toast({ title: 'Fee Deleted', description: 'Fee schedule entry has been removed' });
    fetchFeeSchedules();
  };

  const filteredFees = feeSchedules.filter(f => {
    const matchesSearch = f.cptCode.toLowerCase().includes(searchTerm.toLowerCase()) ||
      f.description?.toLowerCase().includes(searchTerm.toLowerCase());
    const matchesPayer = selectedPayerId === 'all' || f.payerId === selectedPayerId || (!f.payerId && selectedPayerId === 'default');
    return matchesSearch && matchesPayer;
  });

  return (
    <div className="flex flex-col h-full animate-fade-in">
      <div className="flex items-center justify-between p-6 border-b border-border">
        <div>
          <h1 className="text-xl font-semibold text-foreground">Fee Schedules</h1>
          <p className="text-sm text-muted-foreground">Your fee codes and rates. Mark a code as your e-consult or group visit code and those screens suggest it.</p>
        </div>
        <Button onClick={openNewDialog}>
          <Plus className="w-4 h-4 mr-2" />
          Add Fee
        </Button>
      </div>

      <div className="p-6 border-b border-border flex flex-wrap gap-4">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
          <Input
            placeholder="Search fee code or description..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="pl-10"
          />
        </div>
        <Select value={selectedPayerId} onValueChange={setSelectedPayerId}>
          <SelectTrigger className="w-[200px]">
            <SelectValue placeholder="Filter by payer" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Payers</SelectItem>
            <SelectItem value="default">Default (No Payer)</SelectItem>
            {payers.map(p => (
              <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="flex-1 overflow-y-auto p-6">
        {loading ? (
          <div className="flex items-center justify-center h-48">
            <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary"></div>
          </div>
        ) : filteredFees.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-48 text-center">
            <DollarSign className="w-12 h-12 text-muted-foreground mb-4" />
            <h3 className="font-medium text-muted-foreground">No Fee Schedules Found</h3>
            <p className="text-sm text-muted-foreground mt-1">Add your fee codes, e.g. OHIP, MSP, AHCIP, RAMQ or CPT</p>
            <Button onClick={openNewDialog} className="mt-4">
              <Plus className="w-4 h-4 mr-2" />
              Add First Fee
            </Button>
          </div>
        ) : (
          <Card>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Fee code</TableHead>
                  <TableHead>Description</TableHead>
                  <TableHead>Payer</TableHead>
                  <TableHead>Suggested for</TableHead>
                  <TableHead className="text-right">Rate</TableHead>
                  <TableHead>Effective</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredFees.map((fee) => (
                  <TableRow key={fee.id}>
                    <TableCell className="font-mono font-medium">{fee.cptCode}</TableCell>
                    <TableCell className="max-w-[200px] truncate">{fee.description || '-'}</TableCell>
                    <TableCell>{fee.payerName || 'Default'}</TableCell>
                    <TableCell>{fee.serviceKey ? SERVICE_LABELS[fee.serviceKey] : '-'}</TableCell>
                    <TableCell className="text-right font-medium">${fee.contractedRate.toFixed(2)}</TableCell>
                    <TableCell>
                      {fee.effectiveDate ? format(fee.effectiveDate, 'MM/dd/yyyy') : '-'}
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="flex items-center justify-end gap-1">
                        <Button variant="ghost" size="icon" onClick={() => openEditDialog(fee)}>
                          <Edit className="w-4 h-4" />
                        </Button>
                        <Button variant="ghost" size="icon" onClick={() => handleDelete(fee.id)} className="text-destructive hover:text-destructive">
                          <Trash2 className="w-4 h-4" />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Card>
        )}
      </div>

      {/* Add/Edit Fee Dialog */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>
              {editingFee ? 'Edit Fee Schedule' : 'Add Fee Schedule'}
            </DialogTitle>
          </DialogHeader>

          <div className="grid gap-4 py-4">
            <div className="space-y-2">
              <Label htmlFor="payerId">Payer (Optional)</Label>
              <Select value={formData.payerId || NO_PAYER} onValueChange={(v) => setFormData({ ...formData, payerId: v })}>
                <SelectTrigger>
                  <SelectValue placeholder="Select payer or leave for default" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NO_PAYER}>Default (All Payers)</SelectItem>
                  {payers.map(p => (
                    <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="cptCode">Fee code *</Label>
                <Input
                  id="cptCode"
                  value={formData.cptCode}
                  onChange={(e) => setFormData({ ...formData, cptCode: e.target.value })}
                  placeholder="K738"
                  className="font-mono"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="contractedRate">Contracted Rate ($) *</Label>
                <Input
                  id="contractedRate"
                  type="number"
                  step="0.01"
                  value={formData.contractedRate}
                  onChange={(e) => setFormData({ ...formData, contractedRate: e.target.value })}
                  placeholder="85.00"
                />
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="serviceKey">Suggest this code for</Label>
              <Select value={formData.serviceKey} onValueChange={(v) => setFormData({ ...formData, serviceKey: v })}>
                <SelectTrigger id="serviceKey">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NO_SERVICE}>Nothing — just keep it in my list</SelectItem>
                  {(Object.keys(SERVICE_LABELS) as BillableService[]).map((k) => (
                    <SelectItem key={k} value={k}>{SERVICE_LABELS[k]}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">Pre-filled on that screen instead of the provincial default. You can still change it each time.</p>
            </div>

            <div className="space-y-2">
              <Label htmlFor="description">Description</Label>
              <Input
                id="description"
                value={formData.description}
                onChange={(e) => setFormData({ ...formData, description: e.target.value })}
                placeholder="Office visit, established patient, level 3"
              />
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="effectiveDate">Effective Date</Label>
                <Input
                  id="effectiveDate"
                  type="date"
                  value={formData.effectiveDate}
                  onChange={(e) => setFormData({ ...formData, effectiveDate: e.target.value })}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="terminationDate">Termination Date</Label>
                <Input
                  id="terminationDate"
                  type="date"
                  value={formData.terminationDate}
                  onChange={(e) => setFormData({ ...formData, terminationDate: e.target.value })}
                />
              </div>
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setDialogOpen(false)}>Cancel</Button>
            <Button onClick={handleSave}>
              {editingFee ? 'Update' : 'Add'} Fee
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
