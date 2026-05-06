import { useState, useEffect } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { TableSkeleton } from "@/components/TableSkeleton";
import { 
  Shield, 
  AlertTriangle, 
  CheckCircle2, 
  Clock, 
  Plus, 
  Calendar,
  FileText,
  Award,
  Upload
} from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { toast } from "sonner";
import { format, differenceInDays, addDays, isBefore } from "date-fns";

interface ComplianceRecord {
  id: string;
  recordType: string;
  title: string;
  description?: string;
  completedAt?: Date;
  expiresAt?: Date;
  status: string;
  certificateUrl?: string;
}

const RECORD_TYPES = [
  { value: 'hipaa_training', label: 'HIPAA Training', recurrence: 365 },
  { value: 'osha_training', label: 'OSHA Training', recurrence: 365 },
  { value: 'cpr_certification', label: 'CPR Certification', recurrence: 730 },
  { value: 'license_renewal', label: 'License Renewal', recurrence: 365 },
  { value: 'dea_registration', label: 'DEA Registration', recurrence: 1095 },
  { value: 'malpractice_insurance', label: 'Malpractice Insurance', recurrence: 365 },
  { value: 'continuing_education', label: 'Continuing Education', recurrence: 365 },
  { value: 'background_check', label: 'Background Check', recurrence: 365 },
];

export function ComplianceTrackerView() {
  const { user } = useAuth();
  const [records, setRecords] = useState<ComplianceRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [addDialogOpen, setAddDialogOpen] = useState(false);
  const [newRecord, setNewRecord] = useState({
    recordType: '',
    title: '',
    description: '',
    completedAt: '',
    expiresAt: '',
  });

  useEffect(() => {
    if (user) fetchRecords();
  }, [user]);

  const fetchRecords = async () => {
    if (!user) return;
    setLoading(true);

    const { data, error } = await supabase
      .from('compliance_records')
      .select('*')
      .eq('staff_id', user.id)
      .order('expires_at', { ascending: true });

    if (error) {
      console.error('Error fetching compliance records:', error);
    } else if (data) {
      setRecords(data.map(r => ({
        id: r.id,
        recordType: r.record_type,
        title: r.title,
        description: r.description || undefined,
        completedAt: r.completed_at ? new Date(r.completed_at) : undefined,
        expiresAt: r.expires_at ? new Date(r.expires_at) : undefined,
        status: r.status,
        certificateUrl: r.certificate_url || undefined,
      })));
    }
    setLoading(false);
  };

  const handleAddRecord = async () => {
    if (!user || !newRecord.recordType || !newRecord.title) return;

    const recordData = {
      staff_id: user.id,
      staff_name: user.user_metadata?.full_name || user.email?.split('@')[0] || 'Staff',
      record_type: newRecord.recordType,
      title: newRecord.title,
      description: newRecord.description || null,
      completed_at: newRecord.completedAt || null,
      expires_at: newRecord.expiresAt || null,
      status: newRecord.completedAt ? 'completed' : 'pending',
    };

    const { error } = await supabase.from('compliance_records').insert(recordData);

    if (error) {
      toast.error('Failed to add record');
      console.error(error);
    } else {
      toast.success('Compliance record added');
      setAddDialogOpen(false);
      setNewRecord({ recordType: '', title: '', description: '', completedAt: '', expiresAt: '' });
      fetchRecords();
    }
  };

  const markComplete = async (record: ComplianceRecord) => {
    const recurrenceDays = RECORD_TYPES.find(t => t.value === record.recordType)?.recurrence || 365;
    const now = new Date();
    const expiresAt = addDays(now, recurrenceDays);

    const { error } = await supabase
      .from('compliance_records')
      .update({
        status: 'completed',
        completed_at: now.toISOString(),
        expires_at: expiresAt.toISOString(),
      })
      .eq('id', record.id);

    if (error) {
      toast.error('Failed to update record');
    } else {
      toast.success('Marked as complete');
      fetchRecords();
    }
  };

  const getStatusInfo = (record: ComplianceRecord) => {
    if (record.status === 'pending') {
      return { color: 'bg-amber-500', label: 'Pending', icon: Clock };
    }
    if (!record.expiresAt) {
      return { color: 'bg-green-500', label: 'Complete', icon: CheckCircle2 };
    }
    const daysUntilExpiry = differenceInDays(record.expiresAt, new Date());
    if (daysUntilExpiry < 0) {
      return { color: 'bg-destructive', label: 'Expired', icon: AlertTriangle };
    }
    if (daysUntilExpiry <= 30) {
      return { color: 'bg-amber-500', label: `Expires in ${daysUntilExpiry} days`, icon: AlertTriangle };
    }
    return { color: 'bg-green-500', label: 'Current', icon: CheckCircle2 };
  };

  const completedCount = records.filter(r => r.status === 'completed' && 
    (!r.expiresAt || isBefore(new Date(), r.expiresAt))).length;
  const totalRequired = RECORD_TYPES.length;
  const compliancePercentage = Math.round((completedCount / totalRequired) * 100);

  const expiringSoon = records.filter(r => 
    r.expiresAt && differenceInDays(r.expiresAt, new Date()) <= 30 && differenceInDays(r.expiresAt, new Date()) > 0
  );

  const expired = records.filter(r => 
    r.expiresAt && isBefore(r.expiresAt, new Date())
  );

  return (
    <div className="flex-1 flex flex-col p-6 overflow-y-auto">
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-2xl font-bold text-foreground">Compliance Tracker</h1>
          <p className="text-muted-foreground">Track certifications, training, and compliance requirements</p>
        </div>
        <Button variant="medical" onClick={() => setAddDialogOpen(true)}>
          <Plus className="w-4 h-4 mr-2" />
          Add Record
        </Button>
      </div>

      {/* Summary Cards */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4 mb-6">
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center justify-between mb-2">
              <p className="text-sm text-muted-foreground">Overall Compliance</p>
              <Shield className="w-5 h-5 text-primary" />
            </div>
            <p className="text-2xl font-bold">{compliancePercentage}%</p>
            <Progress value={compliancePercentage} className="h-2 mt-2" />
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4">
            <div className="flex items-center justify-between mb-2">
              <p className="text-sm text-muted-foreground">Current</p>
              <CheckCircle2 className="w-5 h-5 text-green-500" />
            </div>
            <p className="text-2xl font-bold">{completedCount}</p>
            <p className="text-sm text-muted-foreground">of {totalRequired} requirements</p>
          </CardContent>
        </Card>

        <Card className={expiringSoon.length > 0 ? 'border-amber-500/50' : ''}>
          <CardContent className="p-4">
            <div className="flex items-center justify-between mb-2">
              <p className="text-sm text-muted-foreground">Expiring Soon</p>
              <Clock className="w-5 h-5 text-amber-500" />
            </div>
            <p className="text-2xl font-bold">{expiringSoon.length}</p>
            <p className="text-sm text-muted-foreground">within 30 days</p>
          </CardContent>
        </Card>

        <Card className={expired.length > 0 ? 'border-destructive/50' : ''}>
          <CardContent className="p-4">
            <div className="flex items-center justify-between mb-2">
              <p className="text-sm text-muted-foreground">Expired</p>
              <AlertTriangle className="w-5 h-5 text-destructive" />
            </div>
            <p className="text-2xl font-bold">{expired.length}</p>
            <p className="text-sm text-muted-foreground">needs attention</p>
          </CardContent>
        </Card>
      </div>

      {/* Records List */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Award className="w-5 h-5 text-primary" />
            Compliance Records
          </CardTitle>
        </CardHeader>
        <CardContent>
          {loading ? (
            <TableSkeleton rows={4} />
          ) : records.length === 0 ? (
            <div className="text-center py-8">
              <FileText className="w-12 h-12 mx-auto text-muted-foreground mb-4" />
              <p className="text-lg font-medium">No Records Yet</p>
              <p className="text-muted-foreground mb-4">Add your first compliance record</p>
              <Button variant="outline" onClick={() => setAddDialogOpen(true)}>
                <Plus className="w-4 h-4 mr-2" />
                Add Record
              </Button>
            </div>
          ) : (
            <div className="space-y-3">
              {records.map(record => {
                const status = getStatusInfo(record);
                const StatusIcon = status.icon;
                
                return (
                  <div 
                    key={record.id}
                    className="flex items-center justify-between p-4 border rounded-lg hover:bg-muted/50 transition-colors"
                  >
                    <div className="flex items-center gap-4">
                      <div className={`w-10 h-10 rounded-full ${status.color}/10 flex items-center justify-center`}>
                        <StatusIcon className={`w-5 h-5 ${status.color.replace('bg-', 'text-')}`} />
                      </div>
                      <div>
                        <p className="font-medium">{record.title}</p>
                        <div className="flex items-center gap-3 text-sm text-muted-foreground">
                          <span>{RECORD_TYPES.find(t => t.value === record.recordType)?.label}</span>
                          {record.completedAt && (
                            <span className="flex items-center gap-1">
                              <CheckCircle2 className="w-3 h-3" />
                              Completed {format(record.completedAt, 'MMM d, yyyy')}
                            </span>
                          )}
                          {record.expiresAt && (
                            <span className="flex items-center gap-1">
                              <Calendar className="w-3 h-3" />
                              Expires {format(record.expiresAt, 'MMM d, yyyy')}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-3">
                      <Badge 
                        variant={status.label === 'Expired' ? 'destructive' : 
                                status.label === 'Pending' ? 'secondary' : 'outline'}
                      >
                        {status.label}
                      </Badge>
                      {record.status === 'pending' && (
                        <Button size="sm" variant="outline" onClick={() => markComplete(record)}>
                          Mark Complete
                        </Button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Add Record Dialog */}
      <Dialog open={addDialogOpen} onOpenChange={setAddDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Add Compliance Record</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2">
              <Label>Record Type</Label>
              <Select value={newRecord.recordType} onValueChange={(v) => {
                const type = RECORD_TYPES.find(t => t.value === v);
                setNewRecord(prev => ({
                  ...prev,
                  recordType: v,
                  title: type?.label || '',
                }));
              }}>
                <SelectTrigger>
                  <SelectValue placeholder="Select type..." />
                </SelectTrigger>
                <SelectContent>
                  {RECORD_TYPES.map(type => (
                    <SelectItem key={type.value} value={type.value}>{type.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label>Title</Label>
              <Input
                value={newRecord.title}
                onChange={(e) => setNewRecord(prev => ({ ...prev, title: e.target.value }))}
                placeholder="e.g., HIPAA Privacy Training 2024"
              />
            </div>
            <div className="space-y-2">
              <Label>Description (optional)</Label>
              <Textarea
                value={newRecord.description}
                onChange={(e) => setNewRecord(prev => ({ ...prev, description: e.target.value }))}
                placeholder="Additional details..."
              />
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label>Completion Date</Label>
                <Input
                  type="date"
                  value={newRecord.completedAt}
                  onChange={(e) => setNewRecord(prev => ({ ...prev, completedAt: e.target.value }))}
                />
              </div>
              <div className="space-y-2">
                <Label>Expiration Date</Label>
                <Input
                  type="date"
                  value={newRecord.expiresAt}
                  onChange={(e) => setNewRecord(prev => ({ ...prev, expiresAt: e.target.value }))}
                />
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAddDialogOpen(false)}>Cancel</Button>
            <Button variant="medical" onClick={handleAddRecord}>Add Record</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
