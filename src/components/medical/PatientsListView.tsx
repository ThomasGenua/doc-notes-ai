import { useState, useEffect, useMemo } from 'react';
import { Search, Plus, User, Phone, Calendar, Filter, X, Download, Star } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Patient } from '@/types/medical';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/hooks/useAuth';
import { exportPatientsToCSV } from '@/utils/exportUtils';
import { toast } from 'sonner';

interface PatientsListViewProps {
  onSelectPatient: (patient: Patient) => void;
  onNewPatient: () => void;
}

export function PatientsListView({ onSelectPatient, onNewPatient }: PatientsListViewProps) {
  const { user } = useAuth();
  const [searchQuery, setSearchQuery] = useState('');
  const [patients, setPatients] = useState<Patient[]>([]);
  const [loading, setLoading] = useState(true);
  const [genderFilter, setGenderFilter] = useState<string>('all');
  const [allergyFilter, setAllergyFilter] = useState<string>('');
  const [showFilters, setShowFilters] = useState(false);
  const [pinnedPatientIds, setPinnedPatientIds] = useState<Set<string>>(new Set());

  useEffect(() => {
    if (user) {
      fetchPatients();
      fetchPinnedPatients();
    }
  }, [user]);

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
    
    if (pinnedPatientIds.has(patientId)) {
      await supabase.from('pinned_patients').delete()
        .eq('physician_id', user.id)
        .eq('patient_id', patientId);
      setPinnedPatientIds(prev => {
        const next = new Set(prev);
        next.delete(patientId);
        return next;
      });
      toast.success('Patient unpinned');
    } else {
      await supabase.from('pinned_patients').insert({
        physician_id: user.id,
        patient_id: patientId,
      });
      setPinnedPatientIds(prev => new Set(prev).add(patientId));
      toast.success('Patient pinned');
    }
  };

  const handleExport = () => {
    if (filteredPatients.length === 0) {
      toast.error('No patients to export');
      return;
    }
    exportPatientsToCSV(filteredPatients);
    toast.success('Patients exported to CSV');
  };

  const fetchPatients = async () => {
    if (!user) return;
    
    const { data, error } = await supabase
      .from('patients')
      .select('*')
      .eq('physician_id', user.id)
      .order('last_name', { ascending: true });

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
      <div className="p-6 border-b border-border">
        <div className="flex items-center justify-between mb-4">
          <h1 className="text-xl font-semibold text-foreground">Patient Database</h1>
          <div className="flex gap-2">
            <Button variant="outline" onClick={handleExport}>
              <Download className="w-4 h-4 mr-2" />
              Export CSV
            </Button>
            <Button variant="medical" onClick={onNewPatient}>
              <Plus className="w-4 h-4" />
              Add Patient
            </Button>
          </div>
        </div>
        <div className="flex gap-3">
          <div className="relative flex-1">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
            <Input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search by name, phone, allergy, medication, or condition..."
              className="pl-10"
            />
          </div>
          <Button
            variant={showFilters ? "secondary" : "outline"}
            onClick={() => setShowFilters(!showFilters)}
          >
            <Filter className="w-4 h-4 mr-2" />
            Filters
            {(genderFilter !== 'all' || allergyFilter) && (
              <Badge variant="secondary" className="ml-2">{(genderFilter !== 'all' ? 1 : 0) + (allergyFilter ? 1 : 0)}</Badge>
            )}
          </Button>
        </div>

        {/* Advanced Filters */}
        {showFilters && (
          <div className="mt-4 p-4 bg-muted/50 rounded-lg">
            <div className="flex items-center gap-4 flex-wrap">
              <div className="space-y-1">
                <label className="text-xs text-muted-foreground">Gender</label>
                <Select value={genderFilter} onValueChange={setGenderFilter}>
                  <SelectTrigger className="w-[140px]">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All</SelectItem>
                    <SelectItem value="male">Male</SelectItem>
                    <SelectItem value="female">Female</SelectItem>
                    <SelectItem value="other">Other</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1 flex-1 max-w-[200px]">
                <label className="text-xs text-muted-foreground">Has Allergy</label>
                <Input
                  placeholder="e.g., Penicillin"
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
                  <X className="w-4 h-4 mr-1" />
                  Clear
                </Button>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Patient List */}
      <div className="flex-1 overflow-y-auto p-6 scrollbar-thin">
        {loading ? (
          <div className="flex items-center justify-center h-full">
            <div className="text-muted-foreground">Loading patients...</div>
          </div>
        ) : filteredPatients.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-full text-center">
            <div className="w-16 h-16 rounded-2xl bg-accent flex items-center justify-center mb-4">
              <User className="w-8 h-8 text-muted-foreground" />
            </div>
            <p className="text-muted-foreground">
              {patients.length === 0
                ? 'No patients yet. Add your first patient.'
                : 'No patients match your search.'}
            </p>
          </div>
        ) : (
          <div className="grid gap-3">
            {filteredPatients.map((patient) => (
              <button
                key={patient.id}
                onClick={() => onSelectPatient(patient)}
                className={`flex items-center gap-4 p-4 bg-card border rounded-xl hover:border-primary/30 hover:shadow-card transition-all text-left ${
                  pinnedPatientIds.has(patient.id) ? 'border-primary/50 bg-primary/5' : 'border-border'
                }`}
              >
                <button
                  onClick={(e) => togglePin(patient.id, e)}
                  className="absolute top-2 right-2 p-1 hover:bg-muted rounded-lg transition-colors"
                  title={pinnedPatientIds.has(patient.id) ? 'Unpin patient' : 'Pin patient'}
                >
                  <Star className={`w-4 h-4 ${pinnedPatientIds.has(patient.id) ? 'fill-primary text-primary' : 'text-muted-foreground'}`} />
                </button>
                <div className="w-12 h-12 rounded-xl bg-accent flex items-center justify-center flex-shrink-0">
                  <User className="w-6 h-6 text-accent-foreground" />
                </div>
                <div className="flex-1 min-w-0">
                  <h3 className="font-medium text-foreground truncate">
                    {pinnedPatientIds.has(patient.id) && <Star className="w-3 h-3 inline mr-1 fill-primary text-primary" />}
                    {patient.lastName}, {patient.firstName}
                  </h3>
                  <div className="flex items-center gap-4 mt-1 text-sm text-muted-foreground">
                    {patient.dateOfBirth && (
                      <span className="flex items-center gap-1">
                        <Calendar className="w-3 h-3" />
                        {calculateAge(patient.dateOfBirth)} y/o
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
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
