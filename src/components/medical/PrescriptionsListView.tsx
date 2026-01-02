import { useState, useEffect } from 'react';
import { Search, Plus, Pill, Calendar, User, FileDown, AlertCircle, RefreshCw, XCircle, CheckCircle } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Prescription } from '@/types/medical';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/hooks/useAuth';
import { useAuditLog } from '@/hooks/useAuditLog';
import { generatePrescriptionPdf } from '@/utils/pdfGenerator';
import { useToast } from '@/hooks/use-toast';
import { format, addDays, isBefore } from 'date-fns';
import { cn } from '@/lib/utils';

interface PrescriptionsListViewProps {
  onNewPrescription: () => void;
}

export function PrescriptionsListView({ onNewPrescription }: PrescriptionsListViewProps) {
  const { user } = useAuth();
  const { toast } = useToast();
  const { logAction } = useAuditLog();
  const [searchQuery, setSearchQuery] = useState('');
  const [prescriptions, setPrescriptions] = useState<Prescription[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState<string>('all');

  const handleExportPDF = (rx: Prescription) => {
    generatePrescriptionPdf({
      prescription: rx,
      physicianName: 'Dr. Physician',
    });
    toast({
      title: 'PDF Generated',
      description: `Prescription for ${rx.patientName} opened for printing.`,
    });
  };

  useEffect(() => {
    if (user) {
      fetchPrescriptions();
    }
  }, [user]);

  const fetchPrescriptions = async () => {
    if (!user) return;
    
    const { data, error } = await supabase
      .from('prescriptions')
      .select('*')
      .eq('physician_id', user.id)
      .order('created_at', { ascending: false });

    if (error) {
      console.error('Error fetching prescriptions:', error);
    } else {
      setPrescriptions(data?.map(p => ({
        id: p.id,
        patientId: p.patient_id || undefined,
        patientName: p.patient_name,
        medicationName: p.medication_name,
        dosage: p.dosage,
        frequency: p.frequency,
        duration: p.duration || undefined,
        quantity: p.quantity || undefined,
        refills: p.refills || 0,
        refillsRemaining: (p as any).refills_remaining ?? p.refills ?? 0,
        instructions: p.instructions || undefined,
        warnings: p.warnings || [],
        expirationDate: (p as any).expiration_date ? new Date((p as any).expiration_date) : undefined,
        lastRefillDate: (p as any).last_refill_date ? new Date((p as any).last_refill_date) : undefined,
        status: (p as any).status || 'active',
        createdAt: new Date(p.created_at),
      })) || []);
    }
    setLoading(false);
  };

  const handleRefill = async (rx: Prescription) => {
    if ((rx.refillsRemaining || 0) <= 0) {
      toast({ title: 'No Refills Remaining', description: 'This prescription has no refills left.', variant: 'destructive' });
      return;
    }

    const newRefillsRemaining = (rx.refillsRemaining || 0) - 1;
    const newStatus = newRefillsRemaining <= 0 ? 'needs-refill' : 'active';

    await supabase.from('prescriptions').update({
      refills_remaining: newRefillsRemaining,
      last_refill_date: new Date().toISOString(),
      status: newStatus,
    }).eq('id', rx.id);

    await logAction({
      action: 'update',
      tableName: 'prescriptions',
      recordId: rx.id,
      patientId: rx.patientId,
      patientName: rx.patientName,
      oldValues: { refillsRemaining: rx.refillsRemaining },
      newValues: { refillsRemaining: newRefillsRemaining },
    });

    toast({ title: 'Refill Processed', description: `${newRefillsRemaining} refills remaining.` });
    fetchPrescriptions();
  };

  const getStatus = (rx: Prescription): { label: string; color: string; icon: typeof CheckCircle } => {
    if (rx.expirationDate && isBefore(rx.expirationDate, new Date())) {
      return { label: 'Expired', color: 'bg-destructive/10 text-destructive', icon: XCircle };
    }
    if ((rx.refillsRemaining || 0) <= 0 && rx.status !== 'discontinued') {
      return { label: 'Needs Refill', color: 'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400', icon: AlertCircle };
    }
    if (rx.status === 'discontinued') {
      return { label: 'Discontinued', color: 'bg-muted text-muted-foreground', icon: XCircle };
    }
    return { label: 'Active', color: 'bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400', icon: CheckCircle };
  };

  const isExpiringSoon = (rx: Prescription) => {
    if (!rx.expirationDate) return false;
    const thirtyDaysFromNow = addDays(new Date(), 30);
    return isBefore(rx.expirationDate, thirtyDaysFromNow) && !isBefore(rx.expirationDate, new Date());
  };

  const filteredPrescriptions = prescriptions.filter((rx) => {
    const matchesSearch = rx.patientName.toLowerCase().includes(searchQuery.toLowerCase()) ||
      rx.medicationName.toLowerCase().includes(searchQuery.toLowerCase());
    const matchesStatus = statusFilter === 'all' || getStatus(rx).label.toLowerCase().replace(' ', '-') === statusFilter;
    return matchesSearch && matchesStatus;
  });

  const needsAttentionCount = prescriptions.filter(rx => 
    getStatus(rx).label === 'Needs Refill' || getStatus(rx).label === 'Expired' || isExpiringSoon(rx)
  ).length;

  return (
    <div className="flex flex-col h-full animate-fade-in">
      {/* Header */}
      <div className="p-6 border-b border-border">
        <div className="flex items-center justify-between mb-4">
          <div>
            <h1 className="text-xl font-semibold text-foreground">Prescriptions</h1>
            {needsAttentionCount > 0 && (
              <p className="text-sm text-amber-600">{needsAttentionCount} prescription(s) need attention</p>
            )}
          </div>
          <Button variant="medical" onClick={onNewPrescription}>
            <Plus className="w-4 h-4" />
            New Prescription
          </Button>
        </div>
        <div className="flex gap-4">
          <div className="relative flex-1">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
            <Input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search by patient or medication..."
              className="pl-10"
            />
          </div>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="px-3 py-2 border border-border rounded-lg bg-background text-foreground text-sm"
          >
            <option value="all">All Status</option>
            <option value="active">Active</option>
            <option value="needs-refill">Needs Refill</option>
            <option value="expired">Expired</option>
            <option value="discontinued">Discontinued</option>
          </select>
        </div>
      </div>

      {/* Prescriptions List */}
      <div className="flex-1 overflow-y-auto p-6 scrollbar-thin">
        {loading ? (
          <div className="flex items-center justify-center h-full">
            <div className="text-muted-foreground">Loading prescriptions...</div>
          </div>
        ) : filteredPrescriptions.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-full text-center">
            <div className="w-16 h-16 rounded-2xl bg-accent flex items-center justify-center mb-4">
              <Pill className="w-8 h-8 text-muted-foreground" />
            </div>
            <p className="text-muted-foreground">
              {prescriptions.length === 0
                ? 'No prescriptions yet. Create your first prescription.'
                : 'No prescriptions match your search.'}
            </p>
          </div>
        ) : (
          <div className="grid gap-3">
            {filteredPrescriptions.map((rx) => {
              const status = getStatus(rx);
              const StatusIcon = status.icon;
              const expiringSoon = isExpiringSoon(rx);

              return (
                <div
                  key={rx.id}
                  className={cn(
                    "flex items-start gap-4 p-4 bg-card border rounded-xl shadow-sm",
                    expiringSoon ? "border-amber-300 dark:border-amber-700" : "border-border"
                  )}
                >
                  <div className="w-12 h-12 rounded-xl bg-primary/10 flex items-center justify-center flex-shrink-0">
                    <Pill className="w-6 h-6 text-primary" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 mb-1">
                      <h3 className="font-medium text-foreground">
                        {rx.medicationName} {rx.dosage}
                      </h3>
                      <span className={cn("inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium", status.color)}>
                        <StatusIcon className="w-3 h-3" />
                        {status.label}
                      </span>
                      {expiringSoon && (
                        <Badge variant="outline" className="text-amber-600 border-amber-300">
                          Expires {rx.expirationDate && format(rx.expirationDate, 'MMM d')}
                        </Badge>
                      )}
                    </div>
                    <p className="text-sm text-muted-foreground">{rx.frequency}</p>
                    <div className="flex flex-wrap items-center gap-3 mt-2 text-sm text-muted-foreground">
                      <span className="flex items-center gap-1">
                        <User className="w-3 h-3" />
                        {rx.patientName}
                      </span>
                      <span className="flex items-center gap-1">
                        <Calendar className="w-3 h-3" />
                        {format(rx.createdAt, 'MMM d, yyyy')}
                      </span>
                      <span className={cn(
                        "px-2 py-0.5 rounded-full text-xs",
                        (rx.refillsRemaining || 0) <= 1 ? "bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400" : "bg-accent text-accent-foreground"
                      )}>
                        {rx.refillsRemaining ?? rx.refills} refill{(rx.refillsRemaining ?? rx.refills) !== 1 ? 's' : ''} left
                      </span>
                      {rx.lastRefillDate && (
                        <span className="text-xs">Last refill: {format(rx.lastRefillDate, 'MMM d')}</span>
                      )}
                    </div>
                    {rx.warnings.length > 0 && (
                      <div className="flex gap-1 mt-2">
                        {rx.warnings.slice(0, 2).map((warning, i) => (
                          <span key={i} className="px-2 py-0.5 text-xs bg-destructive/10 text-destructive rounded-full truncate max-w-[200px]">
                            {warning}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                  <div className="flex gap-2">
                    {status.label === 'Active' && (rx.refillsRemaining || 0) > 0 && (
                      <Button 
                        variant="outline" 
                        size="sm" 
                        onClick={() => handleRefill(rx)}
                        title="Process Refill"
                      >
                        <RefreshCw className="w-4 h-4 mr-1" />
                        Refill
                      </Button>
                    )}
                    <Button 
                      variant="ghost" 
                      size="icon" 
                      onClick={() => handleExportPDF(rx)}
                      title="Export PDF"
                    >
                      <FileDown className="w-5 h-5 text-muted-foreground hover:text-foreground" />
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
