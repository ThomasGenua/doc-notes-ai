import { useState, useEffect } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Plus, Search, Syringe, Calendar, User, FileDown, AlertCircle } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { Immunization } from "@/types/medical";
import { format, isPast, addDays } from "date-fns";
import { toast } from "sonner";
import { generateImmunizationRecordPdf } from "@/utils/pdfGenerator";
import { TableSkeleton } from "@/components/TableSkeleton";
import { EmptyState } from "@/components/EmptyState";

interface ImmunizationsViewProps {
  onNewImmunization: () => void;
  onSelectImmunization: (immunization: Immunization) => void;
}

export function ImmunizationsView({ onNewImmunization, onSelectImmunization }: ImmunizationsViewProps) {
  const { user } = useAuth();
  const [immunizations, setImmunizations] = useState<Immunization[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState("");
  const [patientFilter, setPatientFilter] = useState<string>("all");
  const [patientNames, setPatientNames] = useState<string[]>([]);

  useEffect(() => {
    if (user) fetchImmunizations();
  }, [user]);

  const fetchImmunizations = async () => {
    if (!user) return;
    setLoading(true);
    const { data, error } = await supabase
      .from('immunizations')
      .select('*')
      .eq('physician_id', user.id)
      .order('administered_date', { ascending: false });

    if (error) {
      console.error('Error fetching immunizations:', error);
    } else if (data) {
      const mapped = data.map(i => ({
        id: i.id,
        patientId: i.patient_id || undefined,
        patientName: i.patient_name,
        vaccineName: i.vaccine_name,
        vaccineCode: i.vaccine_code || undefined,
        doseNumber: i.dose_number || 1,
        administeredDate: new Date(i.administered_date),
        expirationDate: i.expiration_date ? new Date(i.expiration_date) : undefined,
        lotNumber: i.lot_number || undefined,
        manufacturer: i.manufacturer || undefined,
        site: i.site as Immunization['site'],
        route: i.route as Immunization['route'],
        administeringProvider: i.administering_provider || undefined,
        notes: i.notes || undefined,
        nextDoseDue: i.next_dose_due ? new Date(i.next_dose_due) : undefined,
        createdAt: new Date(i.created_at),
        updatedAt: new Date(i.updated_at),
      }));
      setImmunizations(mapped);
      
      // Extract unique patient names
      const names = [...new Set(mapped.map(i => i.patientName))];
      setPatientNames(names);
    }
    setLoading(false);
  };

  const handleExportPatientRecord = async (patientName: string) => {
    const patientImmunizations = immunizations.filter(i => i.patientName === patientName);
    if (patientImmunizations.length === 0) {
      toast.error("No immunizations found for this patient");
      return;
    }

    // Get physician name
    const { data: profile } = await supabase
      .from('profiles')
      .select('full_name')
      .eq('user_id', user?.id)
      .single();

    generateImmunizationRecordPdf({
      patientName,
      immunizations: patientImmunizations,
      physicianName: profile?.full_name || 'Healthcare Provider',
    });
    toast.success("Immunization record exported");
  };

  const getSiteLabel = (site?: Immunization['site']) => {
    const labels: Record<NonNullable<Immunization['site']>, string> = {
      'left-arm': 'Left Arm',
      'right-arm': 'Right Arm',
      'left-thigh': 'Left Thigh',
      'right-thigh': 'Right Thigh',
      'other': 'Other',
    };
    return site ? labels[site] : '';
  };

  const filteredImmunizations = immunizations.filter(imm => {
    const matchesSearch = imm.vaccineName.toLowerCase().includes(searchQuery.toLowerCase()) ||
      imm.patientName.toLowerCase().includes(searchQuery.toLowerCase());
    const matchesPatient = patientFilter === 'all' || imm.patientName === patientFilter;
    return matchesSearch && matchesPatient;
  });

  const upcomingDoses = immunizations.filter(i => 
    i.nextDoseDue && !isPast(i.nextDoseDue)
  );
  const overdueDoses = immunizations.filter(i => 
    i.nextDoseDue && isPast(i.nextDoseDue)
  );

  return (
    <div className="flex-1 flex flex-col p-6 overflow-hidden">
      {/* Header */}
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-2xl font-bold text-foreground">Immunizations</h1>
          <p className="text-muted-foreground">
            {immunizations.length} records
            {overdueDoses.length > 0 && (
              <span className="text-destructive ml-2">• {overdueDoses.length} overdue</span>
            )}
          </p>
        </div>
        <Button variant="medical" onClick={onNewImmunization}>
          <Plus className="w-4 h-4 mr-2" />
          Add Immunization
        </Button>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-3 mb-4">
        <div className="relative flex-1 min-w-[200px] max-w-sm">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
          <Input
            placeholder="Search vaccines or patients..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="pl-9"
          />
        </div>
        <Select value={patientFilter} onValueChange={setPatientFilter}>
          <SelectTrigger className="w-[180px]">
            <SelectValue placeholder="Filter by patient" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Patients</SelectItem>
            {patientNames.map((name) => (
              <SelectItem key={name} value={name}>{name}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        {patientFilter !== 'all' && (
          <Button variant="outline" onClick={() => handleExportPatientRecord(patientFilter)}>
            <FileDown className="w-4 h-4 mr-2" />
            Export Record
          </Button>
        )}
      </div>

      {/* Immunization List */}
      <div className="flex-1 overflow-y-auto space-y-2">
        {loading ? (
          <div className="text-center py-12 text-muted-foreground">Loading immunizations...</div>
        ) : filteredImmunizations.length === 0 ? (
          <div className="text-center py-12">
            <Syringe className="w-12 h-12 mx-auto text-muted-foreground mb-4" />
            <p className="text-muted-foreground mb-4">No immunizations found</p>
            <Button variant="outline" onClick={onNewImmunization}>
              <Plus className="w-4 h-4 mr-2" />
              Add first immunization
            </Button>
          </div>
        ) : (
          filteredImmunizations.map((imm) => {
            const isNextDoseOverdue = imm.nextDoseDue && isPast(imm.nextDoseDue);
            const isNextDoseSoon = imm.nextDoseDue && !isPast(imm.nextDoseDue) && 
              isPast(addDays(new Date(), -30));
            
            return (
              <Card
                key={imm.id}
                onClick={() => onSelectImmunization(imm)}
                className={`p-4 cursor-pointer hover:bg-accent/50 transition-colors ${
                  isNextDoseOverdue ? 'border-destructive/50' : ''
                }`}
              >
                <div className="flex items-start gap-4">
                  <div className="w-10 h-10 rounded-lg bg-primary/10 flex items-center justify-center">
                    <Syringe className="w-5 h-5 text-primary" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 mb-1">
                      <h3 className="font-medium text-foreground">{imm.vaccineName}</h3>
                      {imm.doseNumber > 1 && (
                        <Badge variant="outline" className="text-xs">
                          Dose {imm.doseNumber}
                        </Badge>
                      )}
                      {isNextDoseOverdue && (
                        <Badge variant="destructive" className="text-xs">
                          <AlertCircle className="w-3 h-3 mr-1" />
                          Next dose overdue
                        </Badge>
                      )}
                    </div>
                    <div className="flex items-center gap-4 text-xs text-muted-foreground">
                      <span className="flex items-center gap-1">
                        <User className="w-3 h-3" />
                        {imm.patientName}
                      </span>
                      <span className="flex items-center gap-1">
                        <Calendar className="w-3 h-3" />
                        {format(imm.administeredDate, 'MMM d, yyyy')}
                      </span>
                      {imm.site && <span>{getSiteLabel(imm.site)}</span>}
                      {imm.lotNumber && <span>Lot: {imm.lotNumber}</span>}
                    </div>
                    {imm.nextDoseDue && (
                      <p className={`text-xs mt-1 ${isNextDoseOverdue ? 'text-destructive' : 'text-muted-foreground'}`}>
                        Next dose: {format(imm.nextDoseDue, 'MMM d, yyyy')}
                      </p>
                    )}
                  </div>
                </div>
              </Card>
            );
          })
        )}
      </div>
    </div>
  );
}
