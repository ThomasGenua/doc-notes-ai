import { useState, useEffect } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { TableSkeleton } from "@/components/TableSkeleton";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { 
  Receipt, 
  Plus, 
  Trash2,
  Calendar as CalendarIcon,
  Printer,
  Download,
  Search,
  FileText
} from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { api } from "@/lib/api/client";
import { useToast } from "@/hooks/use-toast";
import { format } from "date-fns";
import { Patient } from "@/types/medical";
import { generateCMS1500Pdf, CMS1500Data } from "@/utils/cms1500Generator";
import { escapeHtml } from "@/lib/htmlEscape";
import { usePracticeJurisdiction } from "@/hooks/usePracticeJurisdiction";
import { hasModule } from "@/lib/jurisdiction";
import { BillingViewNotAvailable } from "@/components/medical/BillingViewNotAvailable";

interface DiagnosisCode {
  code: string;
  description: string;
}

interface ProcedureCode {
  code: string;
  description: string;
  fee: number;
}

interface Superbill {
  id: string;
  patientId?: string;
  patientName: string;
  serviceDate: Date;
  diagnosisCodes: DiagnosisCode[];
  procedureCodes: ProcedureCode[];
  totalCharges: number;
  status: 'draft' | 'finalized' | 'submitted';
  notes?: string;
  createdAt: Date;
}

interface SuperbillViewProps {
  patients: Patient[];
}

const COMMON_DIAGNOSIS_CODES: DiagnosisCode[] = [
  { code: 'J06.9', description: 'Acute upper respiratory infection' },
  { code: 'I10', description: 'Essential hypertension' },
  { code: 'E11.9', description: 'Type 2 diabetes mellitus' },
  { code: 'J18.9', description: 'Pneumonia, unspecified' },
  { code: 'M54.5', description: 'Low back pain' },
  { code: 'R05.9', description: 'Cough, unspecified' },
  { code: 'K21.0', description: 'GERD with esophagitis' },
  { code: 'F32.9', description: 'Major depressive disorder' },
];

const COMMON_PROCEDURE_CODES: ProcedureCode[] = [
  { code: '99213', description: 'Office visit, est. patient, low complexity', fee: 95 },
  { code: '99214', description: 'Office visit, est. patient, mod complexity', fee: 145 },
  { code: '99215', description: 'Office visit, est. patient, high complexity', fee: 200 },
  { code: '99203', description: 'Office visit, new patient, low complexity', fee: 130 },
  { code: '99204', description: 'Office visit, new patient, mod complexity', fee: 195 },
  { code: '99395', description: 'Preventive visit, 18-39 years', fee: 175 },
  { code: '99396', description: 'Preventive visit, 40-64 years', fee: 185 },
  { code: '99397', description: 'Preventive visit, 65+ years', fee: 195 },
];

export function SuperbillView({ patients }: SuperbillViewProps) {
  const { user } = useAuth();
  const { toast } = useToast();
  // A superbill is a US CPT/HCPCS artefact. Refs #10: this gate is the
  // component's own refusal, not just a hidden sidebar link — a deep link or
  // the legacy-views flag must not present CPT as a Canadian practice's
  // procedure system.
  const { code: jurisdictionCode, jurisdiction } = usePracticeJurisdiction();
  const billsCpt = hasModule(jurisdictionCode, "cpt_procedure_coding");
  const [superbills, setSuperbills] = useState<Superbill[]>([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [selectedPatient, setSelectedPatient] = useState<string>("");
  const [serviceDate, setServiceDate] = useState<Date>(new Date());
  const [selectedDiagnoses, setSelectedDiagnoses] = useState<DiagnosisCode[]>([]);
  const [selectedProcedures, setSelectedProcedures] = useState<ProcedureCode[]>([]);
  const [notes, setNotes] = useState("");
  const [diagnosisSearch, setDiagnosisSearch] = useState("");
  const [procedureSearch, setProcedureSearch] = useState("");

  useEffect(() => {
    if (user) {
      fetchSuperbills();
    }
  }, [user]);

  if (!billsCpt) {
    return (
      <BillingViewNotAvailable
        label="Superbills"
        why={`Superbills use US CPT/HCPCS procedure codes and a CMS-1500 claim. This practice is in ${jurisdiction.label}, which has no CPT procedure coding, so there is nothing to bill here.`}
      />
    );
  }

  const fetchSuperbills = async () => {
    if (!user) return;
    setLoading(true);

    try {
      const { data, error } = await api
        .from('superbills')
        .select('*')
        .eq('physician_id', user.id)
        .order('service_date', { ascending: false });

      if (error) throw error;

      if (data) {
        setSuperbills(data.map(s => ({
          id: s.id,
          patientId: s.patient_id || undefined,
          patientName: s.patient_name,
          serviceDate: new Date(s.service_date),
          diagnosisCodes: (s.diagnosis_codes as unknown as DiagnosisCode[]) || [],
          procedureCodes: (s.procedure_codes as unknown as ProcedureCode[]) || [],
          totalCharges: s.total_charges || 0,
          status: s.status as any,
          notes: s.notes || undefined,
          createdAt: new Date(s.created_at),
        })));
      }
    } catch (error) {
      console.error('Error fetching superbills:', error);
    } finally {
      setLoading(false);
    }
  };

  const handleSave = async () => {
    if (!user || !selectedPatient) {
      toast({
        title: "Missing patient",
        description: "Please select a patient",
        variant: "destructive",
      });
      return;
    }

    const patient = patients.find(p => p.id === selectedPatient);
    if (!patient) return;

    const totalCharges = selectedProcedures.reduce((sum, p) => sum + p.fee, 0);

    try {
      const { error } = await api
        .from('superbills')
        .insert([{
          physician_id: user.id,
          patient_id: selectedPatient,
          patient_name: `${patient.firstName} ${patient.lastName}`,
          service_date: format(serviceDate, 'yyyy-MM-dd'),
          diagnosis_codes: selectedDiagnoses as unknown as any,
          procedure_codes: selectedProcedures as unknown as any,
          total_charges: totalCharges,
          status: 'draft',
          notes,
        }]);

      if (error) throw error;

      toast({ title: "Superbill created" });
      resetForm();
      fetchSuperbills();
    } catch (error) {
      console.error('Error saving superbill:', error);
      toast({
        title: "Error",
        description: "Failed to save superbill",
        variant: "destructive",
      });
    }
  };

  const resetForm = () => {
    setShowForm(false);
    setSelectedPatient("");
    setServiceDate(new Date());
    setSelectedDiagnoses([]);
    setSelectedProcedures([]);
    setNotes("");
  };

  const addDiagnosis = (diagnosis: DiagnosisCode) => {
    if (!selectedDiagnoses.find(d => d.code === diagnosis.code)) {
      setSelectedDiagnoses([...selectedDiagnoses, diagnosis]);
    }
    setDiagnosisSearch("");
  };

  const removeDiagnosis = (code: string) => {
    setSelectedDiagnoses(selectedDiagnoses.filter(d => d.code !== code));
  };

  const addProcedure = (procedure: ProcedureCode) => {
    if (!selectedProcedures.find(p => p.code === procedure.code)) {
      setSelectedProcedures([...selectedProcedures, procedure]);
    }
    setProcedureSearch("");
  };

  const removeProcedure = (code: string) => {
    setSelectedProcedures(selectedProcedures.filter(p => p.code !== code));
  };

  const filteredDiagnoses = COMMON_DIAGNOSIS_CODES.filter(
    d => d.code.toLowerCase().includes(diagnosisSearch.toLowerCase()) ||
         d.description.toLowerCase().includes(diagnosisSearch.toLowerCase())
  );

  const filteredProcedures = COMMON_PROCEDURE_CODES.filter(
    p => p.code.toLowerCase().includes(procedureSearch.toLowerCase()) ||
         p.description.toLowerCase().includes(procedureSearch.toLowerCase())
  );

  const totalCharges = selectedProcedures.reduce((sum, p) => sum + p.fee, 0);

  const handlePrint = (superbill: Superbill) => {
    // Every value below round-trips through the DB (diagnosis/procedure codes
    // are a JSONB column, not re-validated against the in-file code lists at
    // render time) before reaching this same-origin document.write popup —
    // see src/lib/htmlEscape.ts for why that means escaping them.
    const content = `
      <h1>Superbill</h1>
      <p>Patient: ${escapeHtml(superbill.patientName)}</p>
      <p>Date of Service: ${format(superbill.serviceDate, 'MMMM d, yyyy')}</p>
      <h2>Diagnosis Codes</h2>
      <ul>${superbill.diagnosisCodes.map(d => `<li>${escapeHtml(d.code)} - ${escapeHtml(d.description)}</li>`).join('')}</ul>
      <h2>Procedure Codes</h2>
      <ul>${superbill.procedureCodes.map(p => `<li>${escapeHtml(p.code)} - ${escapeHtml(p.description)} - $${p.fee}</li>`).join('')}</ul>
      <p><strong>Total Charges: $${superbill.totalCharges.toFixed(2)}</strong></p>
    `;
    const printWindow = window.open('', '_blank');
    if (printWindow) {
      printWindow.document.write(`<html><head><title>Superbill</title></head><body>${content}</body></html>`);
      printWindow.document.close();
      printWindow.print();
    }
  };

  const handleGenerateCMS1500 = async (superbill: Superbill) => {
    // Get patient details if available
    let patientData: CMS1500Data['patient'] = undefined;
    let insuranceData: CMS1500Data['insurance'] = undefined;

    if (superbill.patientId) {
      const patient = patients.find(p => p.id === superbill.patientId);
      if (patient) {
        patientData = {
          firstName: patient.firstName,
          lastName: patient.lastName,
          dateOfBirth: patient.dateOfBirth,
          gender: patient.gender,
          address: patient.address,
          phone: patient.phone,
        };
      }

      // Fetch patient's primary insurance
      const { data: insuranceRecords } = await api
        .from('patient_insurance')
        .select('*')
        .eq('patient_id', superbill.patientId)
        .eq('is_primary', true)
        .limit(1);

      if (insuranceRecords && insuranceRecords.length > 0) {
        const ins = insuranceRecords[0];
        insuranceData = {
          payerName: ins.payer_name,
          memberId: ins.member_id,
          groupNumber: ins.group_number || undefined,
          subscriberName: ins.subscriber_name || undefined,
          subscriberDob: ins.subscriber_dob ? new Date(ins.subscriber_dob) : undefined,
          relationshipToPatient: ins.relationship_to_patient || undefined,
          planType: ins.plan_type || undefined,
        };
      }
    }

    const cms1500Data: CMS1500Data = {
      superbillId: superbill.id,
      patientName: superbill.patientName,
      patient: patientData,
      insurance: insuranceData,
      serviceDate: superbill.serviceDate,
      diagnosisCodes: superbill.diagnosisCodes,
      procedureCodes: superbill.procedureCodes,
      totalCharges: superbill.totalCharges,
      notes: superbill.notes,
    };

    generateCMS1500Pdf(cms1500Data);
    toast({ title: "CMS-1500 Generated", description: "Printable claim form opened in new window" });
  };

  if (showForm) {
    return (
      <div className="flex-1 p-6 space-y-6 overflow-auto">
        <div className="flex items-center justify-between">
          <h1 className="text-2xl font-bold text-foreground">New Superbill</h1>
          <Button variant="outline" onClick={resetForm}>Cancel</Button>
        </div>

        <div className="grid grid-cols-2 gap-6">
          <Card>
            <CardHeader>
              <CardTitle className="text-lg">Visit Information</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-2">
                <Label>Patient</Label>
                <Select value={selectedPatient} onValueChange={setSelectedPatient}>
                  <SelectTrigger>
                    <SelectValue placeholder="Select patient" />
                  </SelectTrigger>
                  <SelectContent>
                    {patients.map(p => (
                      <SelectItem key={p.id} value={p.id}>
                        {p.firstName} {p.lastName}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-2">
                <Label>Date of Service</Label>
                <Popover>
                  <PopoverTrigger asChild>
                    <Button variant="outline" className="w-full justify-start">
                      <CalendarIcon className="w-4 h-4 mr-2" />
                      {format(serviceDate, 'MMMM d, yyyy')}
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent className="w-auto p-0">
                    <Calendar
                      mode="single"
                      selected={serviceDate}
                      onSelect={(date) => date && setServiceDate(date)}
                    />
                  </PopoverContent>
                </Popover>
              </div>

              <div className="space-y-2">
                <Label>Notes</Label>
                <Textarea
                  placeholder="Additional notes..."
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                />
              </div>
            </CardContent>
          </Card>

          <div className="space-y-6">
            <Card>
              <CardHeader>
                <CardTitle className="text-lg">Diagnosis Codes ({jurisdiction.diagnosisSystem})</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="relative">
                  <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 text-muted-foreground w-4 h-4" />
                  <Input
                    placeholder="Search diagnosis codes..."
                    value={diagnosisSearch}
                    onChange={(e) => setDiagnosisSearch(e.target.value)}
                    className="pl-10"
                  />
                </div>
                
                {diagnosisSearch && (
                  <div className="border rounded-lg max-h-32 overflow-auto">
                    {filteredDiagnoses.map(d => (
                      <button
                        key={d.code}
                        className="w-full text-left px-3 py-2 hover:bg-accent text-sm"
                        onClick={() => addDiagnosis(d)}
                      >
                        <span className="font-medium">{d.code}</span> - {d.description}
                      </button>
                    ))}
                  </div>
                )}

                <div className="flex flex-wrap gap-2">
                  {selectedDiagnoses.map(d => (
                    <Badge key={d.code} variant="secondary" className="gap-1">
                      {d.code}
                      <button onClick={() => removeDiagnosis(d.code)}>
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </Badge>
                  ))}
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="text-lg">Procedure Codes (CPT)</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="relative">
                  <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 text-muted-foreground w-4 h-4" />
                  <Input
                    placeholder="Search procedure codes..."
                    value={procedureSearch}
                    onChange={(e) => setProcedureSearch(e.target.value)}
                    className="pl-10"
                  />
                </div>
                
                {procedureSearch && (
                  <div className="border rounded-lg max-h-32 overflow-auto">
                    {filteredProcedures.map(p => (
                      <button
                        key={p.code}
                        className="w-full text-left px-3 py-2 hover:bg-accent text-sm flex justify-between"
                        onClick={() => addProcedure(p)}
                      >
                        <span><span className="font-medium">{p.code}</span> - {p.description}</span>
                        <span className="text-muted-foreground">${p.fee}</span>
                      </button>
                    ))}
                  </div>
                )}

                <div className="space-y-2">
                  {selectedProcedures.map(p => (
                    <div key={p.code} className="flex items-center justify-between p-2 bg-muted rounded-lg">
                      <span className="text-sm">
                        <span className="font-medium">{p.code}</span> - {p.description}
                      </span>
                      <div className="flex items-center gap-2">
                        <span className="font-medium">${p.fee}</span>
                        <button onClick={() => removeProcedure(p.code)}>
                          <Trash2 className="w-4 h-4 text-destructive" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>

                <div className="pt-4 border-t flex justify-between items-center">
                  <span className="font-semibold">Total Charges:</span>
                  <span className="text-xl font-bold">${totalCharges.toFixed(2)}</span>
                </div>
              </CardContent>
            </Card>
          </div>
        </div>

        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={resetForm}>Cancel</Button>
          <Button onClick={handleSave}>Save Superbill</Button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 p-6 space-y-6 overflow-auto">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-foreground flex items-center gap-2">
            <Receipt className="w-6 h-6 text-primary" />
            Superbills
          </h1>
          <p className="text-muted-foreground mt-1">
            Generate and manage billing superbills
          </p>
        </div>
        <Button onClick={() => setShowForm(true)}>
          <Plus className="w-4 h-4 mr-2" />
          New Superbill
        </Button>
      </div>

      {loading ? (
        <TableSkeleton rows={4} />
      ) : superbills.length === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-center justify-center py-12">
            <Receipt className="w-12 h-12 text-muted-foreground mb-4" />
            <h3 className="font-semibold text-lg">No superbills yet</h3>
            <p className="text-muted-foreground">Create your first superbill</p>
            <Button className="mt-4" onClick={() => setShowForm(true)}>
              <Plus className="w-4 h-4 mr-2" />
              Create Superbill
            </Button>
          </CardContent>
        </Card>
      ) : (
        <ScrollArea className="h-[calc(100vh-200px)]">
          <div className="space-y-4">
            {superbills.map((bill) => (
              <Card key={bill.id}>
                <CardContent className="p-4">
                  <div className="flex items-start justify-between">
                    <div className="flex-1">
                      <div className="flex items-center gap-2 mb-1">
                        <h3 className="font-semibold">{bill.patientName}</h3>
                        <Badge variant={bill.status === 'finalized' ? 'default' : 'secondary'}>
                          {bill.status}
                        </Badge>
                      </div>
                      <p className="text-sm text-muted-foreground mb-2">
                        Service Date: {format(bill.serviceDate, 'MMMM d, yyyy')}
                      </p>
                      <div className="flex flex-wrap gap-1 mb-2">
                        {bill.diagnosisCodes.map(d => (
                          <Badge key={d.code} variant="outline" className="text-xs">
                            {d.code}
                          </Badge>
                        ))}
                        {bill.procedureCodes.map(p => (
                          <Badge key={p.code} variant="secondary" className="text-xs">
                            {p.code}
                          </Badge>
                        ))}
                      </div>
                      <p className="text-lg font-semibold">
                        Total: ${bill.totalCharges.toFixed(2)}
                      </p>
                    </div>
                    <div className="flex items-center gap-1">
                      <Button 
                        variant="ghost" 
                        size="icon" 
                        onClick={() => handleGenerateCMS1500(bill)}
                        title="Generate CMS-1500"
                      >
                        <FileText className="w-4 h-4" />
                      </Button>
                      <Button variant="ghost" size="icon" onClick={() => handlePrint(bill)} title="Print Superbill">
                        <Printer className="w-4 h-4" />
                      </Button>
                    </div>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        </ScrollArea>
      )}
    </div>
  );
}
