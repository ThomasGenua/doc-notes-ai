import { useState, useEffect } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { TableSkeleton } from "@/components/TableSkeleton";
import { 
  FlaskConical, 
  Plus, 
  Search, 
  Clock,
  CheckCircle2,
  AlertCircle,
  Send,
  Printer
} from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { api } from "@/lib/api/client";
import { format } from "date-fns";
import { toast } from "sonner";
import { useUiTranslation } from "@/hooks/useUiTranslation";
import { newRequisitionNumber, ordersForRequisition, type RequisitionOrder } from "@/lib/requisition";
import { RequisitionDialog } from "./RequisitionDialog";

interface LabOrder {
  id: string;
  patientName: string;
  patientId?: string;
  testName: string;
  testCode?: string;
  priority: 'routine' | 'urgent' | 'stat';
  status: 'pending' | 'sent' | 'collected' | 'resulted' | 'cancelled';
  orderDate: Date;
  requisitionNumber?: string;
  orderingDiagnosis?: string;
  notes?: string;
  resultId?: string;
  requisitionLetterId?: string;
}

const asRequisitionOrder = (o: LabOrder): RequisitionOrder => ({
  id: o.id, patientId: o.patientId ?? null, testName: o.testName, testCode: o.testCode ?? null, priority: o.priority,
  orderingDiagnosis: o.orderingDiagnosis ?? null, notes: o.notes ?? null, requisitionNumber: o.requisitionNumber ?? null, status: o.status,
});

interface Patient {
  id: string;
  firstName: string;
  lastName: string;
}

const commonLabTests = [
  { name: 'Complete Blood Count (CBC)', code: '85025' },
  { name: 'Basic Metabolic Panel (BMP)', code: '80048' },
  { name: 'Comprehensive Metabolic Panel (CMP)', code: '80053' },
  { name: 'Lipid Panel', code: '80061' },
  { name: 'Hemoglobin A1c', code: '83036' },
  { name: 'Thyroid Stimulating Hormone (TSH)', code: '84443' },
  { name: 'Urinalysis', code: '81003' },
  { name: 'Liver Function Tests (LFTs)', code: '80076' },
  { name: 'Prothrombin Time (PT/INR)', code: '85610' },
  { name: 'Vitamin D, 25-Hydroxy', code: '82306' },
  { name: 'Ferritin', code: '82728' },
  { name: 'B12 Level', code: '82607' },
  { name: 'PSA (Prostate Specific Antigen)', code: '84153' },
];

export function LabOrdersView() {
  const { user } = useAuth();
  const ui = useUiTranslation();
  const [requisitionOrders, setRequisitionOrders] = useState<RequisitionOrder[] | null>(null);
  const [orders, setOrders] = useState<LabOrder[]>([]);
  const [patients, setPatients] = useState<Patient[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [showNewOrderDialog, setShowNewOrderDialog] = useState(false);
  
  // New order form
  const [newOrder, setNewOrder] = useState({
    patientId: '',
    testName: '',
    testCode: '',
    priority: 'routine' as const,
    orderingDiagnosis: '',
    notes: '',
    requisitionNumber: '',
  });

  useEffect(() => {
    if (user) {
      fetchOrders();
      fetchPatients();
    }
  }, [user]);

  const fetchOrders = async () => {
    if (!user) return;
    setLoading(true);

    try {
      const { data } = await api
        .from('lab_orders')
        .select('*')
        .eq('physician_id', user.id)
        .order('order_date', { ascending: false });

      if (data) {
        setOrders(data.map(o => ({
          id: o.id,
          patientName: o.patient_name,
          patientId: o.patient_id || undefined,
          testName: o.test_name,
          testCode: o.test_code || undefined,
          priority: o.priority as 'routine' | 'urgent' | 'stat',
          status: o.status as 'pending' | 'sent' | 'collected' | 'resulted' | 'cancelled',
          orderDate: new Date(o.order_date),
          requisitionNumber: o.requisition_number || undefined,
          orderingDiagnosis: o.ordering_diagnosis || undefined,
          notes: o.notes || undefined,
          resultId: o.result_id || undefined,
          requisitionLetterId: o.requisition_letter_id || undefined,
        })));
      }
    } catch (error) {
      console.error('Error fetching lab orders:', error);
    } finally {
      setLoading(false);
    }
  };

  const fetchPatients = async () => {
    if (!user) return;

    const { data } = await api
      .from('patients')
      .select('id, first_name, last_name')
      .eq('physician_id', user.id)
      .order('last_name');

    if (data) {
      setPatients(data.map(p => ({
        id: p.id,
        firstName: p.first_name,
        lastName: p.last_name,
      })));
    }
  };

  const handleCreateOrder = async () => {
    if (!user || !newOrder.patientId || !newOrder.testName) {
      toast.error('Please fill in required fields');
      return;
    }

    const patient = patients.find(p => p.id === newOrder.patientId);
    if (!patient) return;

    const requisitionNumber = newOrder.requisitionNumber || newRequisitionNumber();

    const { error } = await api
      .from('lab_orders')
      .insert({
        physician_id: user.id,
        patient_id: newOrder.patientId,
        patient_name: `${patient.firstName} ${patient.lastName}`,
        test_name: newOrder.testName,
        test_code: newOrder.testCode || null,
        priority: newOrder.priority,
        ordering_diagnosis: newOrder.orderingDiagnosis || null,
        notes: newOrder.notes || null,
        requisition_number: requisitionNumber,
        status: 'pending',
      });

    if (error) {
      toast.error('Failed to create lab order');
      console.error(error);
    } else {
      toast.success(`Lab order created: ${requisitionNumber}`);
      setShowNewOrderDialog(false);
      setNewOrder({
        patientId: '',
        testName: '',
        testCode: '',
        priority: 'routine',
        orderingDiagnosis: '',
        notes: '',
        requisitionNumber: '',
      });
      fetchOrders();
    }
  };

  const sendPendingOrder = async (orderId: string) => {
    const { data, error } = await api.sendLabOrder(orderId);
    if (error) {
      if (error.status === 503) {
        toast.error('Lab interface is not configured', {
          description: 'The order is queued, not sent.',
        });
      } else {
        toast.error('Could not send this order', { description: error.message });
      }
      fetchOrders();
      return;
    }
    const result = data as { status?: string; queued?: boolean } | null;
    toast.success(result?.status === 'sent' ? 'Order sent' : 'Order queued');
    fetchOrders();
  };

  const selectLabTest = (test: { name: string; code: string }) => {
    setNewOrder(prev => ({
      ...prev,
      testName: test.name,
      testCode: test.code,
    }));
  };

  const getStatusIcon = (status: string) => {
    switch (status) {
      case 'resulted': return CheckCircle2;
      case 'pending': return Clock;
      case 'cancelled': return AlertCircle;
      default: return Send;
    }
  };

  const getStatusColor = (status: string) => {
    switch (status) {
      case 'resulted': return 'bg-success';
      case 'pending': return 'bg-warning';
      case 'sent': return 'bg-info';
      case 'collected': return 'bg-info';
      case 'cancelled': return 'bg-muted';
      default: return 'bg-muted';
    }
  };

  const getPriorityColor = (priority: string) => {
    switch (priority) {
      case 'stat': return 'destructive';
      case 'urgent': return 'default';
      default: return 'secondary';
    }
  };

  // Pending tests for the chosen patient whose requisition is not saved yet: a new test can join one.
  const openRequisitions = Object.values(
    orders
      .filter(o => o.patientId === newOrder.patientId && o.status === 'pending' && o.requisitionNumber && !o.requisitionLetterId)
      .reduce<Record<string, { number: string; tests: string[] }>>((acc, o) => {
        const number = o.requisitionNumber!;
        (acc[number] ??= { number, tests: [] }).tests.push(o.testName);
        return acc;
      }, {}),
  );

  const filteredOrders = orders.filter(order => {
    const matchesSearch = 
      order.patientName.toLowerCase().includes(searchQuery.toLowerCase()) ||
      order.testName.toLowerCase().includes(searchQuery.toLowerCase()) ||
      order.requisitionNumber?.toLowerCase().includes(searchQuery.toLowerCase());
    
    const matchesStatus = statusFilter === 'all' || order.status === statusFilter;
    
    return matchesSearch && matchesStatus;
  });

  const stats = {
    total: orders.length,
    pending: orders.filter(o => o.status === 'pending').length,
    sent: orders.filter(o => o.status === 'sent').length,
    resulted: orders.filter(o => o.status === 'resulted').length,
  };

  return (
    <div className="flex-1 p-6 space-y-6 overflow-auto">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-foreground flex items-center gap-2">
            <FlaskConical className="w-6 h-6 text-primary" />
            Lab Orders
          </h1>
          <p className="text-muted-foreground mt-1">
            Order and track laboratory tests
          </p>
        </div>
        <Dialog open={showNewOrderDialog} onOpenChange={setShowNewOrderDialog}>
          <DialogTrigger asChild>
            <Button>
              <Plus className="w-4 h-4 mr-2" />
              New Lab Order
            </Button>
          </DialogTrigger>
          <DialogContent className="max-w-2xl">
            <DialogHeader>
              <DialogTitle>Create Lab Order</DialogTitle>
            </DialogHeader>
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label>Patient *</Label>
                  <Select 
                    value={newOrder.patientId} 
                    onValueChange={v => setNewOrder(prev => ({ ...prev, patientId: v, requisitionNumber: '' }))}
                  >
                    <SelectTrigger>
                      <SelectValue placeholder="Select patient" />
                    </SelectTrigger>
                    <SelectContent>
                      {patients.map(p => (
                        <SelectItem key={p.id} value={p.id}>
                          {p.lastName}, {p.firstName}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-2">
                  <Label>Priority</Label>
                  <Select 
                    value={newOrder.priority} 
                    onValueChange={v => setNewOrder(prev => ({ ...prev, priority: v as any }))}
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="routine">Routine</SelectItem>
                      <SelectItem value="urgent">Urgent</SelectItem>
                      <SelectItem value="stat">STAT</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>

              <div className="space-y-2">
                <Label>Quick Select Common Tests</Label>
                <div className="flex flex-wrap gap-2">
                  {commonLabTests.slice(0, 6).map(test => (
                    <Button
                      key={test.code}
                      variant={newOrder.testCode === test.code ? 'default' : 'outline'}
                      size="sm"
                      onClick={() => selectLabTest(test)}
                    >
                      {test.name}
                    </Button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label>Test Name *</Label>
                  <Input 
                    value={newOrder.testName}
                    onChange={e => setNewOrder(prev => ({ ...prev, testName: e.target.value }))}
                    placeholder="e.g., Complete Blood Count"
                  />
                </div>
                <div className="space-y-2">
                  <Label>CPT Code</Label>
                  <Input 
                    value={newOrder.testCode}
                    onChange={e => setNewOrder(prev => ({ ...prev, testCode: e.target.value }))}
                    placeholder="e.g., 85025"
                  />
                </div>
              </div>

              {openRequisitions.length > 0 && (
                <div className="space-y-2">
                  <Label htmlFor="lab-order-requisition">{ui('Requisition')}</Label>
                  <select
                    id="lab-order-requisition"
                    className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                    value={newOrder.requisitionNumber}
                    onChange={e => setNewOrder(prev => ({ ...prev, requisitionNumber: e.target.value }))}
                  >
                    <option value="">{ui('New requisition')}</option>
                    {openRequisitions.map(r => (
                      <option key={r.number} value={r.number}>{ui('Add to {number}', { number: r.number })} ({r.tests.join(', ')})</option>
                    ))}
                  </select>
                  <p className="text-xs text-muted-foreground">{ui('Tests on the same requisition print together.')}</p>
                </div>
              )}

              <div className="space-y-2">
                <Label>Ordering Diagnosis (ICD-10)</Label>
                <Input 
                  value={newOrder.orderingDiagnosis}
                  onChange={e => setNewOrder(prev => ({ ...prev, orderingDiagnosis: e.target.value }))}
                  placeholder="e.g., E11.9 - Type 2 diabetes mellitus"
                />
              </div>

              <div className="space-y-2">
                <Label>Notes</Label>
                <Textarea 
                  value={newOrder.notes}
                  onChange={e => setNewOrder(prev => ({ ...prev, notes: e.target.value }))}
                  placeholder="Special instructions for the lab..."
                  rows={3}
                />
              </div>

              <div className="flex justify-end gap-2">
                <Button variant="outline" onClick={() => setShowNewOrderDialog(false)}>
                  Cancel
                </Button>
                <Button onClick={handleCreateOrder}>
                  <Send className="w-4 h-4 mr-2" />
                  Create Order
                </Button>
              </div>
            </div>
          </DialogContent>
        </Dialog>
      </div>

      {/* Stats */}
      <div className="grid grid-cols-4 gap-4">
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-lg bg-primary/10 flex items-center justify-center">
                <FlaskConical className="w-5 h-5 text-primary" />
              </div>
              <div>
                <p className="text-2xl font-bold">{stats.total}</p>
                <p className="text-sm text-muted-foreground">Total Orders</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-lg bg-warning/10 flex items-center justify-center">
                <Clock className="w-5 h-5 text-warning" />
              </div>
              <div>
                <p className="text-2xl font-bold">{stats.pending}</p>
                <p className="text-sm text-muted-foreground">Pending</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-lg bg-info/10 flex items-center justify-center">
                <Send className="w-5 h-5 text-info" />
              </div>
              <div>
                <p className="text-2xl font-bold">{stats.sent}</p>
                <p className="text-sm text-muted-foreground">Sent to Lab</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-lg bg-success/10 flex items-center justify-center">
                <CheckCircle2 className="w-5 h-5 text-success" />
              </div>
              <div>
                <p className="text-2xl font-bold">{stats.resulted}</p>
                <p className="text-sm text-muted-foreground">Resulted</p>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Filters */}
      <div className="flex items-center gap-4">
        <div className="relative flex-1 max-w-md">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
          <Input 
            placeholder="Search by patient, test, or requisition number..."
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
            className="pl-10"
          />
        </div>
        <Select value={statusFilter} onValueChange={setStatusFilter}>
          <SelectTrigger className="w-40">
            <SelectValue placeholder="Status" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Status</SelectItem>
            <SelectItem value="pending">Pending</SelectItem>
            <SelectItem value="sent">Sent</SelectItem>
            <SelectItem value="collected">Collected</SelectItem>
            <SelectItem value="resulted">Resulted</SelectItem>
            <SelectItem value="cancelled">Cancelled</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {/* Orders List */}
      <Card>
        <CardContent className="p-0">
          {loading ? (
            <TableSkeleton rows={5} />
          ) : filteredOrders.length === 0 ? (
            <div className="text-center py-12">
              <FlaskConical className="w-12 h-12 text-muted-foreground mx-auto mb-4" />
              <p className="text-muted-foreground">No lab orders found</p>
            </div>
          ) : (
            <ScrollArea className="h-[500px]">
              <div className="divide-y divide-border">
                {filteredOrders.map(order => {
                  const StatusIcon = getStatusIcon(order.status);
                  return (
                    <div 
                      key={order.id}
                      className="flex items-center justify-between p-4 hover:bg-accent/50 transition-colors"
                    >
                      <div className="flex items-center gap-4">
                        <div className={`w-2 h-12 rounded-full ${getStatusColor(order.status)}`} />
                        <div>
                          <div className="flex items-center gap-2">
                            <p className="font-medium">{order.testName}</p>
                            <Badge variant={getPriorityColor(order.priority) as any}>
                              {order.priority.toUpperCase()}
                            </Badge>
                          </div>
                          <p className="text-sm text-muted-foreground">
                            {order.patientName} • {format(order.orderDate, 'MMM d, yyyy')}
                          </p>
                          {order.requisitionNumber && (
                            <p className="text-xs text-muted-foreground">
                              Req: {order.requisitionNumber}
                              {order.requisitionLetterId && <> · {ui('Requisition saved to chart')}</>}
                            </p>
                          )}
                        </div>
                      </div>
                      <div className="flex items-center gap-3">
                        <Badge variant="outline" className="flex items-center gap-1">
                          <StatusIcon className="w-3 h-3" />
                          {order.status}
                        </Badge>
                        {order.status === 'pending' && (
                          <Button 
                            size="sm" 
                            variant="outline"
                            onClick={() => sendPendingOrder(order.id)}
                          >
                            <Send className="w-4 h-4 mr-1" />
                            Send
                          </Button>
                        )}
                        <Button
                          size="sm"
                          variant="ghost"
                          aria-label={ui('Requisition for {test}', { test: order.testName })}
                          title={ui('Requisition')}
                          disabled={!order.patientId || order.status === 'cancelled'}
                          onClick={() => {
                            const all = orders.map(asRequisitionOrder);
                            setRequisitionOrders(ordersForRequisition(all, asRequisitionOrder(order)));
                          }}
                        >
                          <Printer className="w-4 h-4" />
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </ScrollArea>
          )}
        </CardContent>
      </Card>

      <RequisitionDialog
        open={!!requisitionOrders}
        onOpenChange={(open) => { if (!open) setRequisitionOrders(null); }}
        orders={requisitionOrders ?? []}
        onSaved={() => void fetchOrders()}
      />
    </div>
  );
}
