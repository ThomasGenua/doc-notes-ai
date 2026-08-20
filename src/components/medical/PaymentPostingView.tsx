import { useState, useEffect } from 'react';
import { Plus, DollarSign, Search, CreditCard, Receipt, TrendingUp } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useToast } from '@/hooks/use-toast';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/hooks/useAuth';
import { format } from 'date-fns';

interface ClaimPayment {
  id: string;
  claimId: string;
  patientName?: string;
  paymentType: string;
  paymentDate: Date;
  amount: number;
  checkNumber?: string;
  eftNumber?: string;
  adjustmentReason?: string;
  notes?: string;
}

interface Claim {
  id: string;
  patientName: string;
  serviceDate: Date;
  totalBilled: number;
  status: string;
}

export function PaymentPostingView() {
  const { user } = useAuth();
  const { toast } = useToast();
  const [payments, setPayments] = useState<ClaimPayment[]>([]);
  const [claims, setClaims] = useState<Claim[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [dialogOpen, setDialogOpen] = useState(false);
  const [formData, setFormData] = useState({
    claimId: '',
    paymentType: 'insurance',
    paymentDate: format(new Date(), 'yyyy-MM-dd'),
    amount: '',
    checkNumber: '',
    eftNumber: '',
    adjustmentReason: '',
    notes: '',
  });

  useEffect(() => {
    fetchPayments();
    fetchClaims();
  }, [user]);

  const fetchClaims = async () => {
    if (!user) return;

    const { data } = await supabase
      .from('claims')
      .select('id, patient_name, service_date, total_billed, status')
      .eq('physician_id', user.id)
      .order('created_at', { ascending: false });

    if (data) {
      setClaims(data.map(c => ({
        id: c.id,
        patientName: c.patient_name,
        serviceDate: new Date(c.service_date),
        totalBilled: parseFloat(String(c.total_billed)),
        status: c.status,
      })));
    }
  };

  const fetchPayments = async () => {
    if (!user) return;
    setLoading(true);

    const { data, error } = await supabase
      .from('claim_payments')
      .select(`
        *,
        claims (patient_name)
      `)
      .eq('physician_id', user.id)
      .order('payment_date', { ascending: false });

    if (error) {
      toast({ title: 'Error', description: 'Failed to load payments', variant: 'destructive' });
    } else {
      setPayments((data || []).map(p => ({
        id: p.id,
        claimId: p.claim_id,
        // Embedded row from `select('*, claims(patient_name)')`; not part of
        // the generated claim_payments type. See the note in FeeScheduleView.
        patientName: (p as unknown as { claims?: { patient_name?: string } }).claims?.patient_name,
        paymentType: p.payment_type,
        paymentDate: new Date(p.payment_date),
        amount: parseFloat(String(p.amount)),
        checkNumber: p.check_number || undefined,
        eftNumber: p.eft_number || undefined,
        adjustmentReason: p.adjustment_reason || undefined,
        notes: p.notes || undefined,
      })));
    }
    setLoading(false);
  };

  const openNewDialog = () => {
    setFormData({
      claimId: '',
      paymentType: 'insurance',
      paymentDate: format(new Date(), 'yyyy-MM-dd'),
      amount: '',
      checkNumber: '',
      eftNumber: '',
      adjustmentReason: '',
      notes: '',
    });
    setDialogOpen(true);
  };

  const handleSave = async () => {
    if (!user || !formData.claimId || !formData.amount) {
      toast({ title: 'Missing Information', description: 'Claim and amount are required', variant: 'destructive' });
      return;
    }

    const paymentData = {
      physician_id: user.id,
      claim_id: formData.claimId,
      payment_type: formData.paymentType,
      payment_date: formData.paymentDate,
      amount: parseFloat(formData.amount),
      check_number: formData.checkNumber || null,
      eft_number: formData.eftNumber || null,
      adjustment_reason: formData.adjustmentReason || null,
      notes: formData.notes || null,
    };

    const { error } = await supabase
      .from('claim_payments')
      .insert(paymentData);

    if (error) {
      toast({ title: 'Error', description: 'Failed to post payment', variant: 'destructive' });
      return;
    }

    // Update claim's total_paid
    const claim = claims.find(c => c.id === formData.claimId);
    if (claim) {
      const currentPaid = payments
        .filter(p => p.claimId === formData.claimId)
        .reduce((sum, p) => sum + p.amount, 0);
      const newTotal = currentPaid + parseFloat(formData.amount);

      // The payment row is already written; this is the claim's running total.
      // Unchecked, a claim shows as unpaid after the money has been posted.
      const { error } = await supabase
        .from('claims')
        .update({ 
          total_paid: newTotal,
          status: newTotal >= claim.totalBilled ? 'paid' : 'pending'
        })
        .eq('id', formData.claimId);
      if (error) {
        toast({
          title: "Payment posted, but the claim total did not update",
          description: `${error.message}. The payment is recorded; this claim still reads as unpaid.`,
          variant: "destructive",
        });
      }
    }

    toast({ title: 'Payment Posted', description: 'Payment has been recorded' });
    setDialogOpen(false);
    fetchPayments();
    fetchClaims();
  };

  const getPaymentTypeColor = (type: string) => {
    switch (type) {
      case 'insurance': return 'bg-info/10 text-info border-info/30';
      case 'patient': return 'bg-success/10 text-success border-success/30';
      case 'adjustment': return 'bg-warning/10 text-warning border-warning/30';
      case 'write_off': return 'bg-destructive/10 text-destructive border-destructive/30';
      default: return 'bg-muted text-muted-foreground';
    }
  };

  const filteredPayments = payments.filter(p =>
    p.patientName?.toLowerCase().includes(searchTerm.toLowerCase()) ||
    p.checkNumber?.includes(searchTerm) ||
    p.eftNumber?.includes(searchTerm)
  );

  const stats = {
    totalPayments: payments.length,
    insurancePayments: payments.filter(p => p.paymentType === 'insurance').reduce((sum, p) => sum + p.amount, 0),
    patientPayments: payments.filter(p => p.paymentType === 'patient').reduce((sum, p) => sum + p.amount, 0),
    adjustments: payments.filter(p => p.paymentType === 'adjustment' || p.paymentType === 'write_off').reduce((sum, p) => sum + p.amount, 0),
  };

  return (
    <div className="flex flex-col h-full animate-fade-in">
      <div className="flex items-center justify-between p-6 border-b border-border">
        <div>
          <h1 className="text-xl font-semibold text-foreground">Payment Posting</h1>
          <p className="text-sm text-muted-foreground">Record insurance and patient payments</p>
        </div>
        <Button onClick={openNewDialog}>
          <Plus className="w-4 h-4 mr-2" />
          Post Payment
        </Button>
      </div>

      {/* Stats Cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4 p-6 border-b border-border">
        <Card>
          <CardContent className="pt-4">
            <div className="flex items-center gap-2">
              <Receipt className="w-4 h-4 text-muted-foreground" />
              <div className="text-2xl font-bold">{stats.totalPayments}</div>
            </div>
            <div className="text-sm text-muted-foreground">Total Payments</div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-4">
            <div className="flex items-center gap-2">
              <CreditCard className="w-4 h-4 text-info" />
              <div className="text-2xl font-bold text-info">${stats.insurancePayments.toFixed(2)}</div>
            </div>
            <div className="text-sm text-muted-foreground">Insurance</div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-4">
            <div className="flex items-center gap-2">
              <DollarSign className="w-4 h-4 text-success" />
              <div className="text-2xl font-bold text-success">${stats.patientPayments.toFixed(2)}</div>
            </div>
            <div className="text-sm text-muted-foreground">Patient</div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-4">
            <div className="flex items-center gap-2">
              <TrendingUp className="w-4 h-4 text-warning" />
              <div className="text-2xl font-bold text-warning">${stats.adjustments.toFixed(2)}</div>
            </div>
            <div className="text-sm text-muted-foreground">Adjustments</div>
          </CardContent>
        </Card>
      </div>

      {/* Search */}
      <div className="p-6 border-b border-border">
        <div className="relative max-w-md">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
          <Input
            placeholder="Search payments..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="pl-10"
          />
        </div>
      </div>

      {/* Payments Table */}
      <div className="flex-1 overflow-y-auto p-6">
        {loading ? (
          <div className="flex items-center justify-center h-48">
            <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary"></div>
          </div>
        ) : filteredPayments.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-48 text-center">
            <DollarSign className="w-12 h-12 text-muted-foreground mb-4" />
            <h3 className="font-medium text-muted-foreground">No Payments Found</h3>
            <p className="text-sm text-muted-foreground mt-1">Post payments to track revenue</p>
            <Button onClick={openNewDialog} className="mt-4">
              <Plus className="w-4 h-4 mr-2" />
              Post First Payment
            </Button>
          </div>
        ) : (
          <Card>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Date</TableHead>
                  <TableHead>Patient</TableHead>
                  <TableHead>Type</TableHead>
                  <TableHead>Reference</TableHead>
                  <TableHead className="text-right">Amount</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredPayments.map((payment) => (
                  <TableRow key={payment.id}>
                    <TableCell>{format(payment.paymentDate, 'MM/dd/yyyy')}</TableCell>
                    <TableCell className="font-medium">{payment.patientName || '-'}</TableCell>
                    <TableCell>
                      <Badge variant="outline" className={getPaymentTypeColor(payment.paymentType)}>
                        {payment.paymentType.charAt(0).toUpperCase() + payment.paymentType.slice(1).replace('_', ' ')}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      {payment.checkNumber && `Check #${payment.checkNumber}`}
                      {payment.eftNumber && `EFT #${payment.eftNumber}`}
                      {!payment.checkNumber && !payment.eftNumber && '-'}
                    </TableCell>
                    <TableCell className="text-right font-medium">
                      ${payment.amount.toFixed(2)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Card>
        )}
      </div>

      {/* Post Payment Dialog */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Post Payment</DialogTitle>
          </DialogHeader>

          <div className="grid gap-4 py-4">
            <div className="space-y-2">
              <Label htmlFor="claimId">Claim *</Label>
              <Select value={formData.claimId} onValueChange={(v) => setFormData({ ...formData, claimId: v })}>
                <SelectTrigger>
                  <SelectValue placeholder="Select claim" />
                </SelectTrigger>
                <SelectContent>
                  {claims.map(c => (
                    <SelectItem key={c.id} value={c.id}>
                      {c.patientName} - {format(c.serviceDate, 'MM/dd/yyyy')} (${c.totalBilled.toFixed(2)})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="paymentType">Payment Type</Label>
                <Select value={formData.paymentType} onValueChange={(v) => setFormData({ ...formData, paymentType: v })}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="insurance">Insurance</SelectItem>
                    <SelectItem value="patient">Patient</SelectItem>
                    <SelectItem value="adjustment">Adjustment</SelectItem>
                    <SelectItem value="write_off">Write-off</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="paymentDate">Payment Date</Label>
                <Input
                  id="paymentDate"
                  type="date"
                  value={formData.paymentDate}
                  onChange={(e) => setFormData({ ...formData, paymentDate: e.target.value })}
                />
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="amount">Amount ($) *</Label>
              <Input
                id="amount"
                type="number"
                step="0.01"
                value={formData.amount}
                onChange={(e) => setFormData({ ...formData, amount: e.target.value })}
                placeholder="0.00"
              />
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="checkNumber">Check Number</Label>
                <Input
                  id="checkNumber"
                  value={formData.checkNumber}
                  onChange={(e) => setFormData({ ...formData, checkNumber: e.target.value })}
                  placeholder="12345"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="eftNumber">EFT Number</Label>
                <Input
                  id="eftNumber"
                  value={formData.eftNumber}
                  onChange={(e) => setFormData({ ...formData, eftNumber: e.target.value })}
                  placeholder="ACH123"
                />
              </div>
            </div>

            {(formData.paymentType === 'adjustment' || formData.paymentType === 'write_off') && (
              <div className="space-y-2">
                <Label htmlFor="adjustmentReason">Adjustment Reason</Label>
                <Input
                  id="adjustmentReason"
                  value={formData.adjustmentReason}
                  onChange={(e) => setFormData({ ...formData, adjustmentReason: e.target.value })}
                  placeholder="Contractual adjustment"
                />
              </div>
            )}

            <div className="space-y-2">
              <Label htmlFor="notes">Notes</Label>
              <Textarea
                id="notes"
                value={formData.notes}
                onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
                placeholder="Additional notes..."
                rows={2}
              />
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setDialogOpen(false)}>Cancel</Button>
            <Button onClick={handleSave}>Post Payment</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
