import { useState, useEffect } from 'react';
import { Plus, Edit, Trash2, Send, FileText, DollarSign, Search, Filter, Download, AlertCircle, CheckCircle, Clock, XCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useToast } from '@/hooks/use-toast';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/hooks/useAuth';
import { format } from 'date-fns';
import { Patient } from '@/types/medical';

interface Claim {
  id: string;
  patientId?: string;
  patientName: string;
  insuranceId?: string;
  superbillId?: string;
  claimNumber?: string;
  status: string;
  submittedAt?: Date;
  serviceDate: Date;
  payerName?: string;
  totalBilled: number;
  totalAllowed?: number;
  totalPaid?: number;
  patientResponsibility?: number;
  denialReason?: string;
  appealNotes?: string;
  notes?: string;
  createdAt: Date;
}

interface ClaimFormViewProps {
  patients: Patient[];
}

export function ClaimFormView({ patients }: ClaimFormViewProps) {
  const { user } = useAuth();
  const { toast } = useToast();
  const [claims, setClaims] = useState<Claim[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingClaim, setEditingClaim] = useState<Claim | null>(null);
  const [formData, setFormData] = useState({
    patientId: '',
    patientName: '',
    payerName: '',
    serviceDate: format(new Date(), 'yyyy-MM-dd'),
    totalBilled: '',
    totalAllowed: '',
    totalPaid: '',
    patientResponsibility: '',
    status: 'draft',
    denialReason: '',
    notes: '',
  });

  useEffect(() => {
    fetchClaims();
  }, [user]);

  const fetchClaims = async () => {
    if (!user) return;
    setLoading(true);

    const { data, error } = await supabase
      .from('claims')
      .select('*')
      .eq('physician_id', user.id)
      .order('created_at', { ascending: false });

    if (error) {
      toast({ title: 'Error', description: 'Failed to load claims', variant: 'destructive' });
    } else {
      setClaims((data || []).map(c => ({
        id: c.id,
        patientId: c.patient_id || undefined,
        patientName: c.patient_name,
        insuranceId: c.insurance_id || undefined,
        superbillId: c.superbill_id || undefined,
        claimNumber: c.claim_number || undefined,
        status: c.status,
        submittedAt: c.submitted_at ? new Date(c.submitted_at) : undefined,
        serviceDate: new Date(c.service_date),
        payerName: c.payer_name || undefined,
        totalBilled: parseFloat(String(c.total_billed)),
        totalAllowed: c.total_allowed ? parseFloat(String(c.total_allowed)) : undefined,
        totalPaid: c.total_paid ? parseFloat(String(c.total_paid)) : undefined,
        patientResponsibility: c.patient_responsibility ? parseFloat(String(c.patient_responsibility)) : undefined,
        denialReason: c.denial_reason || undefined,
        appealNotes: c.appeal_notes || undefined,
        notes: c.notes || undefined,
        createdAt: new Date(c.created_at),
      })));
    }
    setLoading(false);
  };

  const openNewDialog = () => {
    setEditingClaim(null);
    setFormData({
      patientId: '',
      patientName: '',
      payerName: '',
      serviceDate: format(new Date(), 'yyyy-MM-dd'),
      totalBilled: '',
      totalAllowed: '',
      totalPaid: '',
      patientResponsibility: '',
      status: 'draft',
      denialReason: '',
      notes: '',
    });
    setDialogOpen(true);
  };

  const openEditDialog = (claim: Claim) => {
    setEditingClaim(claim);
    setFormData({
      patientId: claim.patientId || '',
      patientName: claim.patientName,
      payerName: claim.payerName || '',
      serviceDate: format(claim.serviceDate, 'yyyy-MM-dd'),
        totalBilled: String(claim.totalBilled),
        totalAllowed: claim.totalAllowed !== undefined ? String(claim.totalAllowed) : '',
        totalPaid: claim.totalPaid !== undefined ? String(claim.totalPaid) : '',
        patientResponsibility: claim.patientResponsibility !== undefined ? String(claim.patientResponsibility) : '',
        status: claim.status,
        denialReason: claim.denialReason || '',
        notes: claim.notes || '',
      });
    setDialogOpen(true);
  };

  const handleSave = async () => {
    if (!user || !formData.patientName || !formData.totalBilled) {
      toast({ title: 'Missing Information', description: 'Patient name and billed amount are required', variant: 'destructive' });
      return;
    }

    const claimData = {
      physician_id: user.id,
      patient_id: formData.patientId || null,
      patient_name: formData.patientName,
      payer_name: formData.payerName || null,
      service_date: formData.serviceDate,
      total_billed: parseFloat(formData.totalBilled),
      total_allowed: formData.totalAllowed ? parseFloat(formData.totalAllowed) : null,
      total_paid: formData.totalPaid ? parseFloat(formData.totalPaid) : null,
      patient_responsibility: formData.patientResponsibility ? parseFloat(formData.patientResponsibility) : null,
      status: formData.status,
      denial_reason: formData.denialReason || null,
      notes: formData.notes || null,
      submitted_at: formData.status === 'submitted' && !editingClaim?.submittedAt ? new Date().toISOString() : editingClaim?.submittedAt?.toISOString() || null,
    };

    if (editingClaim) {
      const { error } = await supabase
        .from('claims')
        .update(claimData)
        .eq('id', editingClaim.id);

      if (error) {
        toast({ title: 'Error', description: 'Failed to update claim', variant: 'destructive' });
        return;
      }
      toast({ title: 'Claim Updated', description: 'Claim has been saved' });
    } else {
      const { error } = await supabase
        .from('claims')
        .insert(claimData);

      if (error) {
        toast({ title: 'Error', description: 'Failed to create claim', variant: 'destructive' });
        return;
      }
      toast({ title: 'Claim Created', description: 'New claim has been created' });
    }

    setDialogOpen(false);
    fetchClaims();
  };

  const handleDelete = async (id: string) => {
    const { error } = await supabase
      .from('claims')
      .delete()
      .eq('id', id);

    if (error) {
      toast({ title: 'Error', description: 'Failed to delete claim', variant: 'destructive' });
      return;
    }

    toast({ title: 'Claim Deleted', description: 'Claim has been removed' });
    fetchClaims();
  };

  const handlePatientSelect = (patientId: string) => {
    const patient = patients.find(p => p.id === patientId);
    if (patient) {
      setFormData({
        ...formData,
        patientId,
        patientName: `${patient.firstName} ${patient.lastName}`,
      });
    }
  };

  const getStatusIcon = (status: string) => {
    switch (status) {
      case 'paid': return <CheckCircle className="w-4 h-4 text-green-500" />;
      case 'denied': return <XCircle className="w-4 h-4 text-red-500" />;
      case 'pending':
      case 'submitted': return <Clock className="w-4 h-4 text-yellow-500" />;
      case 'appealed': return <AlertCircle className="w-4 h-4 text-orange-500" />;
      default: return <FileText className="w-4 h-4 text-muted-foreground" />;
    }
  };

  const getStatusColor = (status: string) => {
    switch (status) {
      case 'paid': return 'bg-green-500/10 text-green-600 border-green-500/20';
      case 'denied': return 'bg-red-500/10 text-red-600 border-red-500/20';
      case 'pending':
      case 'submitted': return 'bg-yellow-500/10 text-yellow-600 border-yellow-500/20';
      case 'appealed': return 'bg-orange-500/10 text-orange-600 border-orange-500/20';
      default: return 'bg-muted text-muted-foreground';
    }
  };

  const filteredClaims = claims.filter(c => {
    const matchesSearch = c.patientName.toLowerCase().includes(searchTerm.toLowerCase()) ||
      c.claimNumber?.toLowerCase().includes(searchTerm.toLowerCase()) ||
      c.payerName?.toLowerCase().includes(searchTerm.toLowerCase());
    const matchesStatus = statusFilter === 'all' || c.status === statusFilter;
    return matchesSearch && matchesStatus;
  });

  const stats = {
    total: claims.length,
    draft: claims.filter(c => c.status === 'draft').length,
    submitted: claims.filter(c => c.status === 'submitted' || c.status === 'pending').length,
    paid: claims.filter(c => c.status === 'paid').length,
    denied: claims.filter(c => c.status === 'denied').length,
    totalBilled: claims.reduce((sum, c) => sum + c.totalBilled, 0),
    totalPaid: claims.reduce((sum, c) => sum + (c.totalPaid || 0), 0),
  };

  return (
    <div className="flex flex-col h-full animate-fade-in">
      <div className="flex items-center justify-between p-6 border-b border-border">
        <div>
          <h1 className="text-xl font-semibold text-foreground">Claims Management</h1>
          <p className="text-sm text-muted-foreground">Track and manage insurance claims</p>
        </div>
        <Button onClick={openNewDialog}>
          <Plus className="w-4 h-4 mr-2" />
          New Claim
        </Button>
      </div>

      {/* Stats Cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4 p-6 border-b border-border">
        <Card>
          <CardContent className="pt-4">
            <div className="text-2xl font-bold">{stats.total}</div>
            <div className="text-sm text-muted-foreground">Total Claims</div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-4">
            <div className="text-2xl font-bold text-yellow-600">{stats.submitted}</div>
            <div className="text-sm text-muted-foreground">Pending</div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-4">
            <div className="text-2xl font-bold text-green-600">${stats.totalPaid.toFixed(2)}</div>
            <div className="text-sm text-muted-foreground">Total Collected</div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-4">
            <div className="text-2xl font-bold text-red-600">{stats.denied}</div>
            <div className="text-sm text-muted-foreground">Denied</div>
          </CardContent>
        </Card>
      </div>

      {/* Filters */}
      <div className="p-6 border-b border-border flex flex-wrap gap-4">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
          <Input
            placeholder="Search claims..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="pl-10"
          />
        </div>
        <Select value={statusFilter} onValueChange={setStatusFilter}>
          <SelectTrigger className="w-[150px]">
            <SelectValue placeholder="Status" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Status</SelectItem>
            <SelectItem value="draft">Draft</SelectItem>
            <SelectItem value="submitted">Submitted</SelectItem>
            <SelectItem value="pending">Pending</SelectItem>
            <SelectItem value="paid">Paid</SelectItem>
            <SelectItem value="denied">Denied</SelectItem>
            <SelectItem value="appealed">Appealed</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {/* Claims Table */}
      <div className="flex-1 overflow-y-auto p-6">
        {loading ? (
          <div className="flex items-center justify-center h-48">
            <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary"></div>
          </div>
        ) : filteredClaims.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-48 text-center">
            <FileText className="w-12 h-12 text-muted-foreground mb-4" />
            <h3 className="font-medium text-muted-foreground">No Claims Found</h3>
            <p className="text-sm text-muted-foreground mt-1">Create claims to track insurance billing</p>
            <Button onClick={openNewDialog} className="mt-4">
              <Plus className="w-4 h-4 mr-2" />
              Create First Claim
            </Button>
          </div>
        ) : (
          <div className="space-y-4">
            {/* Mobile card stack */}
            <div className="md:hidden space-y-3">
              {filteredClaims.map((claim) => (
                <Card key={claim.id}>
                  <CardContent className="p-4 space-y-3">
                    <div className="flex items-center justify-between">
                      <p className="font-semibold truncate">{claim.patientName}</p>
                      <div className="flex items-center gap-1.5">
                        {getStatusIcon(claim.status)}
                        <Badge variant="outline" className={getStatusColor(claim.status)}>
                          {claim.status.charAt(0).toUpperCase() + claim.status.slice(1)}
                        </Badge>
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-y-2 gap-x-4 text-sm">
                      <div>
                        <span className="text-muted-foreground block text-xs">Payer</span>
                        <span className="truncate block">{claim.payerName || '-'}</span>
                      </div>
                      <div>
                        <span className="text-muted-foreground block text-xs">Service Date</span>
                        <span>{format(claim.serviceDate, 'MM/dd/yyyy')}</span>
                      </div>
                      <div>
                        <span className="text-muted-foreground block text-xs">Billed</span>
                        <span className="font-medium">${claim.totalBilled.toFixed(2)}</span>
                      </div>
                      <div>
                        <span className="text-muted-foreground block text-xs">Paid</span>
                        <span className="font-medium">
                          {claim.totalPaid !== undefined ? `$${claim.totalPaid.toFixed(2)}` : '-'}
                        </span>
                      </div>
                    </div>
                    <div className="flex items-center justify-end gap-2 pt-2 border-t border-border">
                      <Button variant="ghost" size="sm" onClick={() => openEditDialog(claim)}>
                        <Edit className="w-4 h-4 mr-1" /> Edit
                      </Button>
                      <Button variant="ghost" size="sm" onClick={() => handleDelete(claim.id)} className="text-destructive hover:text-destructive">
                        <Trash2 className="w-4 h-4 mr-1" /> Delete
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>

            {/* Desktop table */}
            <Card className="hidden md:block">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Patient</TableHead>
                    <TableHead>Payer</TableHead>
                    <TableHead>Service Date</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="text-right">Billed</TableHead>
                    <TableHead className="text-right">Paid</TableHead>
                    <TableHead className="text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filteredClaims.map((claim) => (
                    <TableRow key={claim.id}>
                      <TableCell className="font-medium">{claim.patientName}</TableCell>
                      <TableCell>{claim.payerName || '-'}</TableCell>
                      <TableCell>{format(claim.serviceDate, 'MM/dd/yyyy')}</TableCell>
                      <TableCell>
                        <div className="flex items-center gap-2">
                          {getStatusIcon(claim.status)}
                          <Badge variant="outline" className={getStatusColor(claim.status)}>
                            {claim.status.charAt(0).toUpperCase() + claim.status.slice(1)}
                          </Badge>
                        </div>
                      </TableCell>
                      <TableCell className="text-right">${claim.totalBilled.toFixed(2)}</TableCell>
                      <TableCell className="text-right">
                        {claim.totalPaid !== undefined ? `$${claim.totalPaid.toFixed(2)}` : '-'}
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="flex items-center justify-end gap-1">
                          <Button variant="ghost" size="icon" onClick={() => openEditDialog(claim)}>
                            <Edit className="w-4 h-4" />
                          </Button>
                          <Button variant="ghost" size="icon" onClick={() => handleDelete(claim.id)} className="text-destructive hover:text-destructive">
                            <Trash2 className="w-4 h-4" />
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Card>
          </div>
        )}
      </div>

      {/* Add/Edit Claim Dialog */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="max-w-xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {editingClaim ? 'Edit Claim' : 'New Claim'}
            </DialogTitle>
          </DialogHeader>

          <div className="grid gap-4 py-4">
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="patient">Patient *</Label>
                <Select value={formData.patientId} onValueChange={handlePatientSelect}>
                  <SelectTrigger>
                    <SelectValue placeholder="Select patient" />
                  </SelectTrigger>
                  <SelectContent>
                    {patients.map(p => (
                      <SelectItem key={p.id} value={p.id}>{p.firstName} {p.lastName}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="serviceDate">Service Date *</Label>
                <Input
                  id="serviceDate"
                  type="date"
                  value={formData.serviceDate}
                  onChange={(e) => setFormData({ ...formData, serviceDate: e.target.value })}
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="payerName">Payer Name</Label>
                <Input
                  id="payerName"
                  value={formData.payerName}
                  onChange={(e) => setFormData({ ...formData, payerName: e.target.value })}
                  placeholder="Insurance company"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="status">Status</Label>
                <Select value={formData.status} onValueChange={(v) => setFormData({ ...formData, status: v })}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="draft">Draft</SelectItem>
                    <SelectItem value="submitted">Submitted</SelectItem>
                    <SelectItem value="pending">Pending</SelectItem>
                    <SelectItem value="paid">Paid</SelectItem>
                    <SelectItem value="denied">Denied</SelectItem>
                    <SelectItem value="appealed">Appealed</SelectItem>
                    <SelectItem value="void">Void</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="border-t pt-4">
              <h4 className="font-medium mb-3">Financial Details</h4>
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label htmlFor="totalBilled">Total Billed ($) *</Label>
                  <Input
                    id="totalBilled"
                    type="number"
                    step="0.01"
                    value={formData.totalBilled}
                    onChange={(e) => setFormData({ ...formData, totalBilled: e.target.value })}
                    placeholder="150.00"
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="totalAllowed">Allowed Amount ($)</Label>
                  <Input
                    id="totalAllowed"
                    type="number"
                    step="0.01"
                    value={formData.totalAllowed}
                    onChange={(e) => setFormData({ ...formData, totalAllowed: e.target.value })}
                    placeholder="120.00"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-4 mt-4">
                <div className="space-y-2">
                  <Label htmlFor="totalPaid">Paid Amount ($)</Label>
                  <Input
                    id="totalPaid"
                    type="number"
                    step="0.01"
                    value={formData.totalPaid}
                    onChange={(e) => setFormData({ ...formData, totalPaid: e.target.value })}
                    placeholder="96.00"
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="patientResponsibility">Patient Responsibility ($)</Label>
                  <Input
                    id="patientResponsibility"
                    type="number"
                    step="0.01"
                    value={formData.patientResponsibility}
                    onChange={(e) => setFormData({ ...formData, patientResponsibility: e.target.value })}
                    placeholder="24.00"
                  />
                </div>
              </div>
            </div>

            {formData.status === 'denied' && (
              <div className="space-y-2">
                <Label htmlFor="denialReason">Denial Reason</Label>
                <Textarea
                  id="denialReason"
                  value={formData.denialReason}
                  onChange={(e) => setFormData({ ...formData, denialReason: e.target.value })}
                  placeholder="Reason for denial..."
                  rows={2}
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
            <Button onClick={handleSave}>
              {editingClaim ? 'Update' : 'Create'} Claim
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
