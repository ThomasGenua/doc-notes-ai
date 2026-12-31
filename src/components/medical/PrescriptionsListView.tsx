import { useState, useEffect } from 'react';
import { Search, Plus, Pill, Calendar, User, FileDown, AlertCircle, XCircle, CheckCircle, Download } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Checkbox } from '@/components/ui/checkbox';
import { Prescription } from '@/types/medical';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/hooks/useAuth';
import { generatePrescriptionPdf } from '@/utils/pdfGenerator';
import { exportPrescriptionsToCSV } from '@/utils/exportUtils';
import { useSenderProfile } from '@/hooks/useSenderProfile';
import { parseCalendarDate } from '@/lib/calendarDate';
import { useToast } from '@/hooks/use-toast';
import { format, addDays, isBefore } from 'date-fns';
import { cn } from '@/lib/utils';
import { toast as sonnerToast } from 'sonner';
import { TableSkeleton } from '@/components/TableSkeleton';
import { EmptyState } from '@/components/EmptyState';
import { RegimenChangeDialog } from './RegimenChangeDialog';
import { RecordRefillDialog } from './RecordRefillDialog';

interface PrescriptionsListViewProps {
  onNewPrescription: () => void;
}

export function PrescriptionsListView({ onNewPrescription }: PrescriptionsListViewProps) {
  const { user } = useAuth();
  const { toast } = useToast();
  const [searchQuery, setSearchQuery] = useState('');
  const [prescriptions, setPrescriptions] = useState<Prescription[]>([]);
  const [regimen, setRegimen] = useState<{ rx: Prescription; owner: string } | null>(null);
  const [refill, setRefill] = useState<{ rx: Prescription; owner: string } | null>(null);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  // A failed read is not an empty list: "No prescriptions yet" to a clinician
  // whose prescriptions simply did not load is the wrong answer.
  const [loadError, setLoadError] = useState<string | null>(null);
  const { profile: sender, error: senderError } = useSenderProfile();

  const handleExportPDF = (rx: Prescription) => {
    // The PDF is a prescription a pharmacy reads. It used to be signed
    // "Dr. Physician" for every clinician.
    const physicianName = sender?.fullName.trim();
    if (!physicianName) {
      toast({
        title: 'Prescription not printed',
        description: senderError
          ? 'Your profile could not be loaded, so the prescriber cannot be named. Please try again.'
          : 'Add your full name in Settings first; a prescription must name its prescriber.',
        variant: 'destructive',
      });
      return;
    }
    generatePrescriptionPdf({
      prescription: rx,
      physicianName,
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
    setLoading(true);
    const { data, error } = await supabase
      .from('prescriptions')
      .select('*')
      .eq('physician_id', user.id)
      .order('created_at', { ascending: false });

    if (error) {
      setLoadError(error.message || 'Prescriptions could not be loaded.');
    } else {
      setLoadError(null);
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
        // refills_remaining defaults to 0 and nothing sets it when a
        // prescription is written, so a new prescription for three refills read
        // "0 refills left" and showed Needs Refill. Until a refill has been
        // recorded, every refill written is still authorized.
        refillsRemaining: p.last_refill_date ? (p.refills_remaining ?? 0) : (p.refills ?? 0),
        instructions: p.instructions || undefined,
        warnings: p.warnings || [],
        // A `date` column: `new Date('2026-12-01')` is UTC midnight, the
        // evening before in Canada, so a prescription read as expired a day early.
        expirationDate: parseCalendarDate(p.expiration_date) ?? undefined,
        lastRefillDate: p.last_refill_date ? new Date(p.last_refill_date) : undefined,
        status: (p.status || 'active') as Prescription['status'],
        createdAt: new Date(p.created_at),
      })) || []);
    }
    setLoading(false);
  };

  // Refill and Batch Refill stood here. They reported "Refill Processed" and
  // stored nothing: the database has no physician UPDATE policy on
  // prescriptions (left out on purpose in 20260916120000, because adding one
  // widens access), so every refill matched no row and the count never moved.
  // A recorded refill now goes through RecordRefillDialog and the narrow
  // private.record_refill writer (migration 0156); it decrements the count
  // and appends history, and never edits the issued order from the screen.

  const toggleSelection = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const toggleSelectAll = () => {
    if (selectedIds.size === filteredPrescriptions.length) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(filteredPrescriptions.map(rx => rx.id)));
    }
  };

  const handleExportSelected = () => {
    const toExport = filteredPrescriptions.filter(rx => selectedIds.has(rx.id));
    if (toExport.length === 0) return;

    exportPrescriptionsToCSV(toExport.map(rx => ({ ...rx, statusLabel: getStatus(rx).label })));

    sonnerToast.success(`${toExport.length} prescription(s) exported`);
  };

  const getStatus = (rx: Prescription): { label: string; color: string; icon: typeof CheckCircle } => {
    if (rx.expirationDate && isBefore(rx.expirationDate, new Date())) {
      return { label: 'Expired', color: 'bg-destructive/10 text-destructive', icon: XCircle };
    }
    if ((rx.refillsRemaining || 0) <= 0 && rx.status !== 'discontinued') {
      return { label: 'Needs Refill', color: 'bg-warning text-warning dark:bg-warning/10 dark:text-warning', icon: AlertCircle };
    }
    if (rx.status === 'discontinued') {
      return { label: 'Discontinued', color: 'bg-muted text-muted-foreground', icon: XCircle };
    }
    return { label: 'Active', color: 'bg-success text-success dark:bg-success/10 dark:text-success', icon: CheckCircle };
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
      {regimen?.rx.patientId && regimen.owner === user?.id && <RegimenChangeDialog key={regimen.rx.id}
        prescriptionId={regimen.rx.id} patientId={regimen.rx.patientId} patientName={regimen.rx.patientName} onClose={()=>setRegimen(null)}/>}
      {refill?.rx.patientId && refill.owner === user?.id && <RecordRefillDialog key={refill.rx.id}
        prescriptionId={refill.rx.id} patientId={refill.rx.patientId} patientName={refill.rx.patientName}
        onClose={()=>setRefill(null)} onRecorded={()=>{setRefill(null); void fetchPrescriptions();}}/>}
      {/* Header */}
      <div className="p-6 border-b border-border">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div>
            <h1 className="text-xl font-semibold text-foreground">Prescriptions</h1>
            {needsAttentionCount > 0 && (
              <p className="text-sm text-warning">{needsAttentionCount} prescription(s) need attention</p>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            {selectedIds.size > 0 && (
              <>
                <Button variant="outline" onClick={handleExportSelected}>
                  <Download className="w-4 h-4 mr-2" />
                  Export ({selectedIds.size})
                </Button>
              </>
            )}
            <Button variant="medical" onClick={onNewPrescription}>
              <Plus className="w-4 h-4" />
              New Prescription
            </Button>
          </div>
        </div>
        <div className="flex flex-wrap gap-3">
          <div className="relative flex-1 min-w-[12rem]">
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
            aria-label="Filter by status"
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
        {loading && prescriptions.length === 0 ? (
          <TableSkeleton rows={5} />
        ) : loadError && prescriptions.length === 0 ? (
          <div role="alert" className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive">
            <AlertCircle className="w-4 h-4 mt-0.5 flex-shrink-0" />
            <div className="space-y-2">
              <p className="font-medium">Prescriptions could not be loaded.</p>
              <p className="text-xs">This is not an empty list. Nothing here reflects what has been prescribed until it loads.</p>
              <Button variant="outline" size="sm" onClick={() => void fetchPrescriptions()}>Try again</Button>
            </div>
          </div>
        ) : filteredPrescriptions.length === 0 ? (
          <EmptyState
            icon={Pill}
            title={prescriptions.length === 0 ? 'No prescriptions yet' : 'No matches'}
            description={prescriptions.length === 0
              ? 'Create your first prescription to start tracking medications.'
              : 'Try a different search or status filter.'}
            action={prescriptions.length === 0 ? (
              <Button variant="medical" size="sm" onClick={onNewPrescription}>
                <Plus className="w-4 h-4 mr-2" /> New Prescription
              </Button>
            ) : undefined}
          />
        ) : (
          <div className="space-y-3">
            {loadError && (
              <p role="alert" className="text-sm text-destructive">Prescriptions could not be refreshed. The list below may be out of date.</p>
            )}
            {/* Select All */}
            <div className="flex items-center gap-2 px-1">
              <Checkbox
                checked={selectedIds.size === filteredPrescriptions.length && filteredPrescriptions.length > 0}
                onCheckedChange={toggleSelectAll}
              />
              <span className="text-sm text-muted-foreground">Select all</span>
            </div>

            <div className="grid gap-3">
              {filteredPrescriptions.map((rx) => {
                const status = getStatus(rx);
                const StatusIcon = status.icon;
                const expiringSoon = isExpiringSoon(rx);

                return (
                  <div
                    key={rx.id}
                    className={cn(
                      "flex flex-wrap sm:flex-nowrap items-start gap-3 sm:gap-4 p-4 bg-card border rounded-xl shadow-sm transition-all",
                      expiringSoon ? "border-warning dark:border-warning" : "border-border",
                      selectedIds.has(rx.id) ? "ring-2 ring-primary" : ""
                    )}
                  >
                    <Checkbox
                      aria-label={`Select ${rx.medicationName} for ${rx.patientName}`}
                      checked={selectedIds.has(rx.id)}
                      onCheckedChange={() => {}}
                      onClick={(e) => toggleSelection(rx.id, e)}
                    />
                    <div className="hidden sm:flex w-12 h-12 rounded-xl bg-primary/10 items-center justify-center flex-shrink-0">
                      <Pill className="w-6 h-6 text-primary" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2 mb-1">
                        <h3 className="font-medium text-foreground break-words">
                          {rx.medicationName} {rx.dosage}
                        </h3>
                        <span className={cn("inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium", status.color)}>
                          <StatusIcon className="w-3 h-3" />
                          {status.label}
                        </span>
                        {expiringSoon && (
                          <Badge variant="outline" className="text-warning border-warning">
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
                          (rx.refillsRemaining || 0) <= 1 ? "bg-warning text-warning dark:bg-warning/10 dark:text-warning" : "bg-accent text-accent-foreground"
                        )}>
                          {rx.refillsRemaining ?? rx.refills} refill{(rx.refillsRemaining ?? rx.refills) !== 1 ? 's' : ''} authorized
                        </span>
                        {rx.lastRefillDate && (
                          <span className="text-xs">Last refill: {format(rx.lastRefillDate, 'MMM d')}</span>
                        )}
                      </div>
                      {rx.warnings.length > 0 && (
                        <div className="flex flex-wrap gap-1 mt-2">
                          {rx.warnings.slice(0, 2).map((warning, i) => (
                            <span key={i} className="px-2 py-0.5 text-xs bg-destructive/10 text-destructive rounded-full truncate max-w-[200px]">
                              {warning}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                    <div className="flex gap-2 ml-auto">
                      {rx.patientId && rx.status === 'active' && user && <Button variant="outline" size="sm"
                        onClick={()=>setRegimen({rx,owner:user.id})}>Record chart change</Button>}
                      {rx.patientId && rx.status === 'active' && user && (rx.refillsRemaining ?? rx.refills) > 0 && <Button variant="outline" size="sm"
                        onClick={()=>setRefill({rx,owner:user.id})}>Record refill</Button>}
                      <Button 
                        variant="ghost" 
                        size="icon" 
                        onClick={() => handleExportPDF(rx)}
                        aria-label={`Print ${rx.medicationName} for ${rx.patientName} as PDF`}
                        title="Export PDF"
                      >
                        <FileDown className="w-5 h-5 text-muted-foreground hover:text-foreground" />
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
