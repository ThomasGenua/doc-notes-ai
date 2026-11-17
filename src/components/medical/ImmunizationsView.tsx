import { useState, useEffect } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Plus, Search, Syringe, Calendar, User, FileDown, AlertCircle } from "lucide-react";
import { api } from "@/lib/api/client";
import { useAuth } from "@/hooks/useAuth";
import { Immunization } from "@/types/medical";
import { format } from "date-fns";
import { parseCalendarDate, toCalendarDate } from "@/lib/calendarDate";
import { clinicTodayDate } from "@/lib/followUpDates";
import { useSenderProfile } from "@/hooks/useSenderProfile";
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
  const [loadError, setLoadError] = useState<string | null>(null);
  const { profile: sender } = useSenderProfile();
  const today = clinicTodayDate();
  // Due today is not overdue. isPast() on the day's midnight said it was.
  const isOverdue = (due?: Date) => Boolean(due && toCalendarDate(due) < today);

  useEffect(() => {
    if (user) fetchImmunizations();
  }, [user]);

  const fetchImmunizations = async () => {
    if (!user) return;
    setLoading(true);
    const { data, error } = await api
      .from('immunizations')
      .select('*')
      .eq('physician_id', user.id)
      .order('administered_date', { ascending: false });

    if (error) {
      // Not an empty record: "No immunizations" for a patient whose
      // vaccinations simply did not load would be read as unvaccinated.
      setLoadError(error.message || 'Immunizations could not be loaded.');
    } else if (data) {
      setLoadError(null);
      const mapped = data.map(i => ({
        id: i.id,
        patientId: i.patient_id || undefined,
        patientName: i.patient_name,
        vaccineName: i.vaccine_name,
        vaccineCode: i.vaccine_code || undefined,
        doseNumber: i.dose_number || 1,
        // `date` columns. `new Date('2026-09-10')` is UTC midnight, the
        // evening of the 9th in Canada: every dose was listed a day early, and
        // opening one and pressing Update saved it back a day earlier still.
        administeredDate: parseCalendarDate(i.administered_date) ?? new Date(NaN),
        expirationDate: parseCalendarDate(i.expiration_date) ?? undefined,
        lotNumber: i.lot_number || undefined,
        manufacturer: i.manufacturer || undefined,
        site: i.site as Immunization['site'],
        route: i.route as Immunization['route'],
        administeringProvider: i.administering_provider || undefined,
        notes: i.notes || undefined,
        nextDoseDue: parseCalendarDate(i.next_dose_due) ?? undefined,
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

    // A record a patient carries to school or work names who signed it. It
    // used to fall back to "Healthcare Provider" when the profile had no name.
    const physicianName = sender?.fullName.trim();
    if (!physicianName) {
      toast.error("Record not exported", { description: "Add your full name in Settings first; the record must name who signed it." });
      return;
    }

    generateImmunizationRecordPdf({
      patientName,
      immunizations: patientImmunizations,
      physicianName,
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

  const overdueDoses = immunizations.filter(i => isOverdue(i.nextDoseDue));

  return (
    <div className="flex-1 flex flex-col p-4 sm:p-6 overflow-hidden">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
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
        <div className="relative flex-1 min-w-[12rem] sm:max-w-sm">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
          <Input
            placeholder="Search vaccines or patients..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="pl-9"
          />
        </div>
        <Select value={patientFilter} onValueChange={setPatientFilter}>
          <SelectTrigger className="w-[180px]" aria-label="Filter by patient">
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
        {loading && immunizations.length === 0 ? (
          <TableSkeleton rows={5} />
        ) : loadError && immunizations.length === 0 ? (
          <div role="alert" className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive">
            <AlertCircle className="w-4 h-4 mt-0.5 flex-shrink-0" />
            <div className="space-y-2">
              <p className="font-medium">Immunizations could not be loaded.</p>
              <p className="text-xs">This is not an empty record. Nothing here shows what has been given until it loads.</p>
              <Button variant="outline" size="sm" onClick={() => void fetchImmunizations()}>Try again</Button>
            </div>
          </div>
        ) : filteredImmunizations.length === 0 ? (
          <EmptyState
            icon={Syringe}
            title="No immunizations"
            description="Track patient vaccines, lot numbers, and next-dose due dates here."
            action={
              <Button variant="outline" onClick={onNewImmunization}>
                <Plus className="w-4 h-4 mr-2" /> Add immunization
              </Button>
            }
          />
        ) : (
          filteredImmunizations.map((imm) => {
            const isNextDoseOverdue = isOverdue(imm.nextDoseDue);
            
            return (
              <Card
                key={imm.id}
                onClick={() => onSelectImmunization(imm)}
                className={`p-4 cursor-pointer hover:bg-accent/50 transition-colors ${
                  isNextDoseOverdue ? 'border-destructive/50' : ''
                }`}
              >
                <div className="flex items-start gap-4">
                  <div className="w-10 h-10 rounded-lg bg-primary/10 flex items-center justify-center flex-shrink-0">
                    <Syringe className="w-5 h-5 text-primary" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2 mb-1">
                      <h3 className="font-medium text-foreground break-words">{imm.vaccineName}</h3>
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
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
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
