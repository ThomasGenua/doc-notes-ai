import { useUiTranslation } from '@/hooks/useUiTranslation';
import { useState, useEffect, useMemo } from 'react';
import { Search, Plus, User, Phone, Calendar, Filter, X, Download, Star, Archive, Upload, Merge, RotateCcw } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Checkbox } from '@/components/ui/checkbox';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Patient } from '@/types/medical';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/hooks/useAuth';
import { useDemoMode } from '@/hooks/useDemoMode';
import { exportPatientsToCSV } from '@/utils/exportUtils';
import { toast } from 'sonner';
import { PatientImportDialog } from './PatientImportDialog';
import { PatientMergeDialog } from './PatientMergeDialog';
import { TableSkeleton } from '@/components/TableSkeleton';
import { EmptyState } from '@/components/EmptyState';

interface PatientsListViewProps {
  onSelectPatient: (patient: Patient) => void;
  onNewPatient: () => void;
}

// Demo patients for demo mode
const DEMO_PATIENTS: Patient[] = [
  {
    id: 'demo-patient-1',
    firstName: 'Emily',
    lastName: 'Johnson',
    dateOfBirth: new Date('1985-03-15'),
    gender: 'female',
    phone: '(555) 123-4567',
    email: 'emily.johnson@example.com',
    allergies: ['Penicillin', 'Peanuts'],
    medicalHistory: ['Type 2 Diabetes', 'Hypertension'],
    currentMedications: ['Metformin 500mg', 'Lisinopril 10mg'],
    createdAt: new Date(),
    updatedAt: new Date(),
  },
  {
    id: 'demo-patient-2',
    firstName: 'Michael',
    lastName: 'Chen',
    dateOfBirth: new Date('1972-08-22'),
    gender: 'male',
    phone: '(555) 234-5678',
    email: 'michael.chen@example.com',
    allergies: [],
    medicalHistory: ['Hyperlipidemia'],
    currentMedications: ['Atorvastatin 20mg'],
    createdAt: new Date(),
    updatedAt: new Date(),
  },
  {
    id: 'demo-patient-3',
    firstName: 'Sarah',
    lastName: 'Williams',
    dateOfBirth: new Date('1990-11-08'),
    gender: 'female',
    phone: '(555) 345-6789',
    email: 'sarah.williams@example.com',
    allergies: ['Sulfa drugs'],
    medicalHistory: ['Asthma', 'Seasonal allergies'],
    currentMedications: ['Albuterol inhaler PRN', 'Cetirizine 10mg'],
    createdAt: new Date(),
    updatedAt: new Date(),
  },
];

export function PatientsListView({ onSelectPatient, onNewPatient }: PatientsListViewProps) {
  const ui = useUiTranslation();
  const { user } = useAuth();
  const { isDemoMode } = useDemoMode();
  const [searchQuery, setSearchQuery] = useState('');
  const [patients, setPatients] = useState<Patient[]>([]);
  const [loading, setLoading] = useState(true);
  const [genderFilter, setGenderFilter] = useState<string>('all');
  const [allergyFilter, setAllergyFilter] = useState<string>('');
  const [showFilters, setShowFilters] = useState(false);
  const [pinnedPatientIds, setPinnedPatientIds] = useState<Set<string>>(new Set());
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [showDeleteDialog, setShowDeleteDialog] = useState(false);
  const [showImportDialog, setShowImportDialog] = useState(false);
  const [showMergeDialog, setShowMergeDialog] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const [archiveReason, setArchiveReason] = useState('Chart no longer active');

  useEffect(() => {
    if (isDemoMode) {
      setPatients(DEMO_PATIENTS);
      setLoading(false);
      return;
    }
    if (user) {
      fetchPatients();
      fetchPinnedPatients();
    }
  }, [user, isDemoMode, showArchived]);

  const fetchPinnedPatients = async () => {
    if (!user) return;
    const { data } = await supabase
      .from('pinned_patients')
      .select('patient_id')
      .eq('physician_id', user.id);
    if (data) {
      setPinnedPatientIds(new Set(data.map(p => p.patient_id)));
    }
  };

  const togglePin = async (patientId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if (!user) return;
    
    // Both branches update local state and report success. Unchecked, a failed
    // write left the pin showing as changed until the next reload, so a
    // clinician curating their patient list watched it silently revert.
    if (pinnedPatientIds.has(patientId)) {
      const { error } = await supabase.from('pinned_patients').delete()
        .eq('physician_id', user.id)
        .eq('patient_id', patientId);
      if (error) {
        toast.error(ui("Could not unpin this patient"));
        return;
      }
      setPinnedPatientIds(prev => {
        const next = new Set(prev);
        next.delete(patientId);
        return next;
      });
      toast.success(ui("Patient unpinned"));
    } else {
      const { error } = await supabase.from('pinned_patients').insert({
        physician_id: user.id,
        patient_id: patientId,
      });
      if (error) {
        toast.error(ui("Could not pin this patient"));
        return;
      }
      setPinnedPatientIds(prev => new Set(prev).add(patientId));
      toast.success(ui("Patient pinned"));
    }
  };

  const handleExport = () => {
    const toExport = selectedIds.size > 0 
      ? filteredPatients.filter(p => selectedIds.has(p.id))
      : filteredPatients;
    
    if (toExport.length === 0) {
      toast.error(ui("No patients to export"));
      return;
    }
    exportPatientsToCSV(toExport);
    toast.success(ui('{count} patient(s) exported to CSV', { count: toExport.length }));
  };

  const toggleSelection = (patientId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(patientId)) {
        next.delete(patientId);
      } else {
        next.add(patientId);
      }
      return next;
    });
  };

  const toggleSelectAll = () => {
    if (selectedIds.size === filteredPatients.length) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(filteredPatients.map(p => p.id)));
    }
  };

  const handleBatchArchive = async () => {
    if (archiveReason.trim().length < 3) {
      toast.error(ui("Give a reason of at least three characters"));
      return;
    }
    const { data, error } = await supabase.rpc('archive_patients', {
      p_ids: Array.from(selectedIds),
      p_reason: archiveReason.trim(),
      p_idempotency_key: crypto.randomUUID(),
    });
    if (error) {
      toast.error(ui("Could not archive these patients"), { description: error.message });
      return;
    }
    const result = data as { archived?: string[]; legal_hold?: string[] } | null;
    const held = result?.legal_hold?.length ?? 0;
    const archived = result?.archived?.length ?? selectedIds.size;
    toast.success(
      held > 0
        ? ui('Archived {count} patient(s). {held} on legal hold were left active.', { count: archived, held })
        : ui('{count} patient(s) archived. Charts are inactive, not deleted.', { count: archived }),
    );
    setSelectedIds(new Set());
    setShowDeleteDialog(false);
    fetchPatients();
  };

  const handleReactivate = async (patientId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    const { error } = await supabase.rpc('reactivate_patient', { p_id: patientId });
    if (error) {
      toast.error(ui("Could not reactivate this patient"), { description: error.message });
      return;
    }
    toast.success(ui("Patient reactivated"));
    fetchPatients();
  };

  const fetchPatients = async () => {
    if (!user) return;
    
    let q = supabase
      .from('patients')
      .select('*')
      .eq('physician_id', user.id)
      .order('last_name', { ascending: true });
    if (!showArchived) q = q.is('archived_at', null);

    const { data, error } = await q;

    if (error) {
      console.error('Error fetching patients:', error);
    } else {
      setPatients(data?.map(p => ({
        id: p.id,
        firstName: p.first_name,
        lastName: p.last_name,
        dateOfBirth: p.date_of_birth ? new Date(p.date_of_birth) : undefined,
        gender: p.gender || undefined,
        phone: p.phone || undefined,
        email: p.email || undefined,
        address: p.address || undefined,
        allergies: p.allergies || [],
        medicalHistory: p.medical_history || [],
        currentMedications: p.current_medications || [],
        emergencyContactName: p.emergency_contact_name || undefined,
        emergencyContactPhone: p.emergency_contact_phone || undefined,
        createdAt: new Date(p.created_at),
        updatedAt: new Date(p.updated_at),
        archivedAt: p.archived_at ? new Date(p.archived_at) : undefined,
        archiveReason: p.archive_reason || undefined,
        legalHold: Boolean(p.legal_hold),
        retentionUntil: p.retention_until ? new Date(p.retention_until) : undefined,
      })) || []);
    }
    setLoading(false);
  };

  // Get unique allergies for filter suggestions
  const uniqueAllergies = useMemo(() => {
    const allAllergies = new Set<string>();
    patients.forEach(p => p.allergies.forEach(a => allAllergies.add(a)));
    return Array.from(allAllergies).sort();
  }, [patients]);

  const filteredPatients = patients
    .filter((patient) => {
      const matchesSearch = patient.firstName.toLowerCase().includes(searchQuery.toLowerCase()) ||
        patient.lastName.toLowerCase().includes(searchQuery.toLowerCase()) ||
        patient.phone?.includes(searchQuery) ||
        patient.allergies.some(a => a.toLowerCase().includes(searchQuery.toLowerCase())) ||
        patient.currentMedications.some(m => m.toLowerCase().includes(searchQuery.toLowerCase())) ||
        patient.medicalHistory.some(h => h.toLowerCase().includes(searchQuery.toLowerCase()));
      
      const matchesGender = genderFilter === 'all' || patient.gender?.toLowerCase() === genderFilter.toLowerCase();
      const matchesAllergy = !allergyFilter || patient.allergies.some(a => 
        a.toLowerCase().includes(allergyFilter.toLowerCase())
      );
      
      return matchesSearch && matchesGender && matchesAllergy;
    })
    .sort((a, b) => {
      const aPinned = pinnedPatientIds.has(a.id);
      const bPinned = pinnedPatientIds.has(b.id);
      if (aPinned && !bPinned) return -1;
      if (!aPinned && bPinned) return 1;
      return 0;
    });

  const calculateAge = (dob?: Date) => {
    if (!dob) return null;
    const today = new Date();
    const birthDate = new Date(dob);
    let age = today.getFullYear() - birthDate.getFullYear();
    const monthDiff = today.getMonth() - birthDate.getMonth();
    if (monthDiff < 0 || (monthDiff === 0 && today.getDate() < birthDate.getDate())) {
      age--;
    }
    return age;
  };

  return (
    <div className="flex flex-col h-full animate-fade-in">
      {/* Header */}
      <div className="p-4 md:p-6 border-b border-border">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-4">
          <h1 className="text-xl font-semibold text-foreground">{ui("Patient Database")}</h1>
          <div className="flex flex-wrap gap-2">
            {selectedIds.size > 0 && (
              <Button variant="destructive" size="sm" onClick={() => setShowDeleteDialog(true)}>
                <Archive className="w-4 h-4 mr-2" />
                {ui('Archive ({count})', { count: selectedIds.size })}
              </Button>
            )}
            <Button
              variant={showArchived ? 'secondary' : 'outline'}
              size="sm"
              onClick={() => setShowArchived((v) => !v)}
            >
              {showArchived ? ui("Showing archived") : ui("Show archived")}
            </Button>
            <Button variant="outline" size="sm" onClick={() => setShowMergeDialog(true)}>
              <Merge className="w-4 h-4 mr-2" />{ui("Merge")}</Button>
            <Button variant="outline" size="sm" onClick={() => setShowImportDialog(true)}>
              <Upload className="w-4 h-4 mr-2" />{ui("Import")}</Button>
            <Button variant="outline" size="sm" onClick={handleExport}>
              <Download className="w-4 h-4 mr-2" />
              {selectedIds.size > 0 ? ui('Export ({count})', { count: selectedIds.size }) : ui('Export')}
            </Button>
            <Button variant="medical" size="sm" onClick={onNewPatient} className="min-h-11">
              <Plus className="w-4 h-4" />{ui("Add Patient")}</Button>
          </div>
        </div>
        <div className="flex flex-col sm:flex-row gap-3">
          <div className="relative flex-1">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
            <Input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={ui("Search by name, phone, allergy, medication, or condition...")}
              className="pl-10"
            />
          </div>
          <Button
            variant={showFilters ? "secondary" : "outline"}
            onClick={() => setShowFilters(!showFilters)}
          >
            <Filter className="w-4 h-4 mr-2" />{ui("Filters")}{(genderFilter !== 'all' || allergyFilter) && (
              <Badge variant="secondary" className="ml-2">{(genderFilter !== 'all' ? 1 : 0) + (allergyFilter ? 1 : 0)}</Badge>
            )}
          </Button>
        </div>

        {/* Advanced Filters */}
        {showFilters && (
          <div className="mt-4 p-4 bg-muted/50 rounded-lg">
            <div className="flex items-center gap-4 flex-wrap">
              <div className="space-y-1">
                <label className="text-xs text-muted-foreground">{ui("Gender")}</label>
                <Select value={genderFilter} onValueChange={setGenderFilter}>
                  <SelectTrigger className="w-[140px]">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">{ui("All")}</SelectItem>
                    <SelectItem value="male">{ui("Male")}</SelectItem>
                    <SelectItem value="female">{ui("Female")}</SelectItem>
                    <SelectItem value="other">{ui("Other")}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1 flex-1 max-w-[200px]">
                <label className="text-xs text-muted-foreground">{ui("Has Allergy")}</label>
                <Input
                  placeholder={ui("e.g., Penicillin")}
                  value={allergyFilter}
                  onChange={(e) => setAllergyFilter(e.target.value)}
                  list="allergy-suggestions"
                />
                <datalist id="allergy-suggestions">
                  {uniqueAllergies.map(a => <option key={a} value={a} />)}
                </datalist>
              </div>
              {(genderFilter !== 'all' || allergyFilter) && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setGenderFilter('all');
                    setAllergyFilter('');
                  }}
                  className="self-end"
                >
                  <X className="w-4 h-4 mr-1" />{ui("Clear")}</Button>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Patient List */}
      <div className="flex-1 overflow-y-auto p-4 md:p-6 scrollbar-thin">
        {loading ? (
          <TableSkeleton rows={6} />
        ) : filteredPatients.length === 0 ? (
          <EmptyState
            icon={User}
            title={patients.length === 0 ? ui("No patients yet") : ui("No matches")}
            description={patients.length === 0
              ? ui("Add your first patient to start building your panel.")
              : ui("Try a different search or clear filters.")}
            action={patients.length === 0 ? (
              <Button variant="medical" onClick={onNewPatient}>
                <Plus className="w-4 h-4 mr-2" /> {ui("Add Patient")}</Button>
            ) : undefined}
          />
        ) : (
          <div className="space-y-3">
            {/* Select All */}
            <div className="flex items-center gap-2 px-1">
              <Checkbox
                aria-label={ui("Select all")}
                checked={selectedIds.size === filteredPatients.length && filteredPatients.length > 0}
                onCheckedChange={toggleSelectAll}
              />
              <span className="text-sm text-muted-foreground">{ui("Select all")}</span>
            </div>

            <div className="grid gap-3">
            {filteredPatients.map((patient) => (
              <div
                key={patient.id}
                onClick={() => onSelectPatient(patient)}
                className={`relative flex items-center gap-4 p-4 bg-card border rounded-xl hover:border-primary/30 hover:shadow-card transition-all text-left cursor-pointer ${
                  pinnedPatientIds.has(patient.id) ? 'border-primary/50 bg-primary/5' : 'border-border'
                } ${selectedIds.has(patient.id) ? 'ring-2 ring-primary' : ''}`}
              >
                <Checkbox
                  aria-label={ui("Select {name}", { name: `${patient.lastName}, ${patient.firstName}` })}
                  checked={selectedIds.has(patient.id)}
                  onCheckedChange={() => {}}
                  onClick={(e) => toggleSelection(patient.id, e)}
                />
                <button
                  onClick={(e) => togglePin(patient.id, e)}
                  className="absolute top-2 right-2 p-1 hover:bg-muted rounded-lg transition-colors"
                  title={pinnedPatientIds.has(patient.id) ? ui("Unpin patient") : ui("Pin patient")}
                >
                  <Star className={`w-4 h-4 ${pinnedPatientIds.has(patient.id) ? 'fill-primary text-primary' : 'text-muted-foreground'}`} />
                </button>
                {patient.archivedAt && (
                  <Button
                    variant="outline"
                    size="sm"
                    className="absolute top-2 right-10"
                    onClick={(e) => handleReactivate(patient.id, e)}
                  >
                    <RotateCcw className="w-3 h-3 mr-1" />{ui("Reactivate")}</Button>
                )}
                <div className="w-12 h-12 rounded-xl bg-accent flex items-center justify-center flex-shrink-0">
                  <User className="w-6 h-6 text-accent-foreground" />
                </div>
                <div className="flex-1 min-w-0">
                  <h3 className="font-medium text-foreground truncate">
                    {pinnedPatientIds.has(patient.id) && <Star className="w-3 h-3 inline mr-1 fill-primary text-primary" />}
                    {patient.lastName}, {patient.firstName}
                    {patient.archivedAt && (
                      <Badge variant="outline" className="ml-2">{ui("Archived")}</Badge>
                    )}
                    {patient.legalHold && (
                      <Badge variant="destructive" className="ml-2">{ui("Legal hold")}</Badge>
                    )}
                  </h3>
                  <div className="flex items-center gap-4 mt-1 text-sm text-muted-foreground">
                    {patient.dateOfBirth && (
                      <span className="flex items-center gap-1">
                        <Calendar className="w-3 h-3" />
                        {ui('{age} years old', { age: calculateAge(patient.dateOfBirth) ?? '' })}
                      </span>
                    )}
                    {patient.gender && <span>{patient.gender}</span>}
                    {patient.phone && (
                      <span className="flex items-center gap-1">
                        <Phone className="w-3 h-3" />
                        {patient.phone}
                      </span>
                    )}
                  </div>
                  {patient.allergies.length > 0 && (
                    <div className="flex gap-1 mt-2">
                      {patient.allergies.slice(0, 3).map((allergy, i) => (
                        <span key={i} className="px-2 py-0.5 text-xs bg-destructive/10 text-destructive rounded-full">
                          {allergy}
                        </span>
                      ))}
                      {patient.allergies.length > 3 && (
                        <span className="px-2 py-0.5 text-xs bg-muted text-muted-foreground rounded-full">
                          +{patient.allergies.length - 3}
                        </span>
                      )}
                    </div>
                  )}
                </div>
              </div>
            ))}
            </div>
          </div>
        )}
      </div>

      {/* Delete Confirmation Dialog */}
      <AlertDialog open={showDeleteDialog} onOpenChange={setShowDeleteDialog}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{ui('Archive {count} patient(s)?', { count: selectedIds.size })}</AlertDialogTitle>
            <AlertDialogDescription>{ui("Charts become inactive. Notes, prescriptions, and visits stay on the record. Patients on legal hold are skipped. This is not a deletion.")}</AlertDialogDescription>
          </AlertDialogHeader>
          <div className="space-y-2 px-6">
            <label className="text-sm text-muted-foreground" htmlFor="archive-reason">{ui("Reason")}</label>
            <Input
              id="archive-reason"
              value={archiveReason}
              onChange={(e) => setArchiveReason(e.target.value)}
              placeholder={ui("Why these charts are inactive")}
            />
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel>{ui("Cancel")}</AlertDialogCancel>
            <AlertDialogAction onClick={handleBatchArchive}>{ui("Archive")}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Import Dialog */}
      <PatientImportDialog 
        open={showImportDialog} 
        onOpenChange={setShowImportDialog}
        onImportComplete={fetchPatients}
      />

      {/* Merge Dialog */}
      <PatientMergeDialog
        open={showMergeDialog}
        onOpenChange={setShowMergeDialog}
        onMergeComplete={fetchPatients}
      />
    </div>
  );
}
