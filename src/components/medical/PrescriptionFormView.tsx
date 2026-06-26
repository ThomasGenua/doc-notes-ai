import { useState, useEffect } from 'react';
import { ArrowLeft, Save, Pill, AlertTriangle, ShieldAlert, Building2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Checkbox } from '@/components/ui/checkbox';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Prescription, Patient } from '@/types/medical';
import { useToast } from '@/hooks/use-toast';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/hooks/useAuth';
import { useAuditLog } from '@/hooks/useAuditLog';
import { PharmacySearch, PharmacyDisplay, Pharmacy } from './PharmacySearch';
import { PatientSafetyPanel } from './PatientSafetyPanel';
import { DrugInteractionScanPanel } from './DrugInteractionScanPanel';
import { PgxAlertPanel } from './PgxAlertPanel';
import type { SafetyFinding } from '@/utils/doseSafety';
import type { PGxRule } from '@/utils/pgxRules';

interface PrescriptionFormViewProps {
  onBack: () => void;
  patients: Patient[];
}

// Common medication database for autocomplete
const commonMedications = [
  { name: 'Metformin', dosages: ['500mg', '850mg', '1000mg'], frequencies: ['Once daily', 'Twice daily'] },
  { name: 'Lisinopril', dosages: ['5mg', '10mg', '20mg', '40mg'], frequencies: ['Once daily'] },
  { name: 'Amlodipine', dosages: ['2.5mg', '5mg', '10mg'], frequencies: ['Once daily'] },
  { name: 'Atorvastatin', dosages: ['10mg', '20mg', '40mg', '80mg'], frequencies: ['Once daily at bedtime'] },
  { name: 'Omeprazole', dosages: ['20mg', '40mg'], frequencies: ['Once daily before breakfast'] },
  { name: 'Levothyroxine', dosages: ['25mcg', '50mcg', '75mcg', '100mcg', '125mcg'], frequencies: ['Once daily on empty stomach'] },
  { name: 'Metoprolol', dosages: ['25mg', '50mg', '100mg'], frequencies: ['Once daily', 'Twice daily'] },
  { name: 'Losartan', dosages: ['25mg', '50mg', '100mg'], frequencies: ['Once daily'] },
  { name: 'Gabapentin', dosages: ['100mg', '300mg', '400mg', '600mg'], frequencies: ['Three times daily'] },
  { name: 'Hydrocodone/APAP', dosages: ['5/325mg', '7.5/325mg', '10/325mg'], frequencies: ['Every 4-6 hours as needed'] },
];

const drugWarnings: Record<string, string[]> = {
  'Metformin': ['Hold before contrast procedures', 'Check renal function'],
  'Lisinopril': ['Monitor potassium', 'Avoid in pregnancy', 'Check for ACE cough'],
  'Atorvastatin': ['Monitor liver function', 'Report muscle pain'],
  'Omeprazole': ['Long-term use: risk of B12 deficiency, fractures'],
  'Levothyroxine': ['Take on empty stomach', 'Separate from calcium/iron by 4 hours'],
  'Hydrocodone/APAP': ['Risk of respiratory depression', 'Do not exceed 3000mg APAP/day', 'Controlled substance'],
};

// Drug-allergy mapping for common drug classes
const drugAllergyMapping: Record<string, string[]> = {
  'Penicillin': ['Amoxicillin', 'Ampicillin', 'Augmentin', 'Penicillin'],
  'Sulfa': ['Sulfamethoxazole', 'Bactrim', 'Septra', 'Sulfasalazine'],
  'NSAIDs': ['Ibuprofen', 'Naproxen', 'Aspirin', 'Meloxicam', 'Celecoxib'],
  'ACE Inhibitors': ['Lisinopril', 'Enalapril', 'Captopril', 'Ramipril'],
  'Statins': ['Atorvastatin', 'Simvastatin', 'Rosuvastatin', 'Pravastatin'],
  'Opioids': ['Hydrocodone/APAP', 'Oxycodone', 'Morphine', 'Codeine'],
};

export function PrescriptionFormView({ onBack, patients }: PrescriptionFormViewProps) {
  const { user } = useAuth();
  const { toast } = useToast();
  const { logAction } = useAuditLog();
  const [formData, setFormData] = useState({
    patientId: '',
    patientName: '',
    medicationName: '',
    dosage: '',
    frequency: '',
    duration: '',
    quantity: '',
    refills: '0',
    instructions: '',
  });
  const [warnings, setWarnings] = useState<string[]>([]);
  const [suggestions, setSuggestions] = useState<typeof commonMedications>([]);
  const [allergyWarning, setAllergyWarning] = useState<string | null>(null);
  const [allergyAcknowledged, setAllergyAcknowledged] = useState(false);
  const [selectedPatientAllergies, setSelectedPatientAllergies] = useState<string[]>([]);
  const [selectedPharmacy, setSelectedPharmacy] = useState<Pharmacy | null>(null);
  const [showPharmacySearch, setShowPharmacySearch] = useState(false);
  const [safetyFindings, setSafetyFindings] = useState<SafetyFinding[]>([]);
  const [safetyAck, setSafetyAck] = useState(false);
  const [pgxFlags, setPgxFlags] = useState<PGxRule[]>([]);
  const [pgxAck, setPgxAck] = useState(false);
  const selectedPatient = patients.find(p => p.id === formData.patientId) || null;
  const criticalFindings = safetyFindings.filter(f => f.severity === 'critical');
  const highPgxFlags = pgxFlags.filter(f => f.severity === 'high');


  // Check for drug-allergy interactions
  const checkDrugAllergyInteraction = (medication: string, allergies: string[]): string | null => {
    const medicationLower = medication.toLowerCase();
    for (const allergy of allergies) {
      const allergyLower = allergy.toLowerCase();
      // Direct match
      if (medicationLower.includes(allergyLower) || allergyLower.includes(medicationLower)) {
        return `ALLERGY ALERT: Patient is allergic to "${allergy}" - "${medication}" may cause an allergic reaction!`;
      }
      // Check drug class mappings
      for (const [allergyClass, drugs] of Object.entries(drugAllergyMapping)) {
        if (allergyLower.includes(allergyClass.toLowerCase())) {
          const matchingDrug = drugs.find(d => d.toLowerCase() === medicationLower);
          if (matchingDrug) {
            return `ALLERGY ALERT: Patient is allergic to "${allergyClass}" class - "${medication}" is in this drug class!`;
          }
        }
        if (drugs.some(d => d.toLowerCase() === allergyLower)) {
          const matchingDrug = drugs.find(d => d.toLowerCase() === medicationLower);
          if (matchingDrug) {
            return `ALLERGY ALERT: Patient has allergy to "${allergy}" - "${medication}" is in the same drug class!`;
          }
        }
      }
    }
    return null;
  };

  useEffect(() => {
    setWarnings(drugWarnings[formData.medicationName] || []);
    
    if (formData.medicationName.length > 0) {
      setSuggestions(commonMedications.filter(m => 
        m.name.toLowerCase().includes(formData.medicationName.toLowerCase())
      ));
      // Check for allergy interactions
      if (selectedPatientAllergies.length > 0) {
        const interaction = checkDrugAllergyInteraction(formData.medicationName, selectedPatientAllergies);
        setAllergyWarning(interaction);
        if (interaction) {
          setAllergyAcknowledged(false);
        }
      }
    } else {
      setSuggestions([]);
      setAllergyWarning(null);
    }
  }, [formData.medicationName, selectedPatientAllergies]);

  const handlePatientChange = (patientId: string) => {
    const patient = patients.find(p => p.id === patientId);
    if (patient) {
      setFormData({
        ...formData,
        patientId,
        patientName: `${patient.firstName} ${patient.lastName}`,
      });
      setSelectedPatientAllergies(patient.allergies || []);
      setAllergyWarning(null);
      setAllergyAcknowledged(false);
    }
  };

  const handleMedicationSelect = (name: string) => {
    const med = commonMedications.find(m => m.name === name);
    setFormData({
      ...formData,
      medicationName: name,
      dosage: med?.dosages[0] || '',
      frequency: med?.frequencies[0] || '',
    });
    setSuggestions([]);
  };

  const handleSave = async () => {
    if (!user) return;
    if (!formData.patientName.trim() || !formData.medicationName.trim() || !formData.dosage.trim() || !formData.frequency.trim()) {
      toast({
        title: 'Missing Information',
        description: 'Please fill in all required fields.',
        variant: 'destructive',
      });
      return;
    }

    // Require acknowledgment if there's an allergy warning
    if (allergyWarning && !allergyAcknowledged) {
      toast({
        title: 'Allergy Acknowledgment Required',
        description: 'Please acknowledge the allergy warning before proceeding.',
        variant: 'destructive',
      });
      return;
    }

    // Require acknowledgment for any critical safety findings
    if (criticalFindings.length > 0 && !safetyAck) {
      toast({
        title: 'Safety Acknowledgment Required',
        description: `${criticalFindings.length} critical safety alert(s) must be acknowledged.`,
        variant: 'destructive',
      });
      return;
    }

    // Require acknowledgment for high-severity pharmacogenomic flags
    if (highPgxFlags.length > 0 && !pgxAck) {
      toast({
        title: 'PGx Acknowledgment Required',
        description: `${highPgxFlags.length} high-severity pharmacogenomic alert(s) must be acknowledged.`,
        variant: 'destructive',
      });
      return;
    }


    const prescriptionData = {
      physician_id: user.id,
      patient_id: formData.patientId || null,
      patient_name: formData.patientName.trim(),
      medication_name: formData.medicationName.trim(),
      dosage: formData.dosage.trim(),
      frequency: formData.frequency.trim(),
      duration: formData.duration || null,
      quantity: formData.quantity ? parseInt(formData.quantity) : null,
      refills: parseInt(formData.refills) || 0,
      instructions: formData.instructions || null,
      warnings: warnings,
    };

    const { data, error } = await supabase.from('prescriptions').insert(prescriptionData).select().single();

    if (error) {
      toast({ title: 'Error', description: 'Failed to create prescription.', variant: 'destructive' });
      return;
    }

    // Log the prescription creation
    await logAction({
      action: 'create',
      tableName: 'prescriptions',
      recordId: data?.id,
      patientId: formData.patientId || undefined,
      patientName: formData.patientName.trim(),
      newValues: prescriptionData,
    });

    // If there was an allergy warning, create a clinical alert
    if (allergyWarning && formData.patientId) {
      await supabase.from('clinical_alerts').insert({
        physician_id: user.id,
        patient_id: formData.patientId,
        patient_name: formData.patientName.trim(),
        alert_type: 'drug-allergy',
        severity: 'critical',
        title: 'Drug-Allergy Interaction Acknowledged',
        description: `${formData.medicationName} prescribed despite allergy. Physician acknowledged risk.`,
      });
    }

    // Log each safety finding to cds_rule_fires (override audit trail)
    if (safetyFindings.length > 0 && formData.patientId) {
      const fires = safetyFindings.map(f => ({
        physician_id: user.id,
        patient_id: formData.patientId,
        rule_id: f.ruleId,
        rule_title: f.title,
        severity: f.severity,
        status: f.severity === 'critical' ? 'overridden' : 'fired',
        dismissed_reason: f.severity === 'critical'
          ? `Prescriber acknowledged ${f.category} risk for ${formData.medicationName}`
          : null,
        dismissed_by: f.severity === 'critical' ? user.id : null,
        dismissed_at: f.severity === 'critical' ? new Date().toISOString() : null,
      }));
      await supabase.from('cds_rule_fires').insert(fires);
    }


    toast({ title: 'Prescription Created', description: `${formData.medicationName} prescribed for ${formData.patientName}.` });
    onBack();
  };

  return (
    <div className="flex flex-col h-full animate-fade-in">
      {/* Header */}
      <div className="flex items-center justify-between p-6 border-b border-border">
        <div className="flex items-center gap-4">
          <Button variant="ghost" size="icon" onClick={onBack}>
            <ArrowLeft className="w-5 h-5" />
          </Button>
          <h1 className="text-xl font-semibold text-foreground">New Prescription</h1>
        </div>
        <Button variant="medical" onClick={handleSave}>
          <Save className="w-4 h-4" />
          Create Prescription
        </Button>
      </div>

      {/* Form */}
      <div className="flex-1 overflow-y-auto p-6 scrollbar-thin">
        <div className="max-w-2xl mx-auto space-y-6">
          {/* Patient Selection */}
          <div className="bg-card border border-border rounded-xl p-6 space-y-4 shadow-card">
            <h2 className="font-medium text-foreground">Patient</h2>
            {patients.length > 0 ? (
              <div className="space-y-2">
                <Label>Select Patient</Label>
                <Select value={formData.patientId} onValueChange={handlePatientChange}>
                  <SelectTrigger><SelectValue placeholder="Choose a patient..." /></SelectTrigger>
                  <SelectContent>
                    {patients.map(p => (
                      <SelectItem key={p.id} value={p.id}>{p.lastName}, {p.firstName}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            ) : (
              <div className="space-y-2">
                <Label htmlFor="patientName">Patient Name *</Label>
                <Input id="patientName" value={formData.patientName} onChange={(e) => setFormData({ ...formData, patientName: e.target.value })} />
              </div>
            )}
          </div>

          {/* Medication */}
          <div className="bg-card border border-border rounded-xl p-6 space-y-4 shadow-card">
            <div className="flex items-center gap-3 mb-2">
              <div className="w-10 h-10 rounded-lg bg-primary/10 flex items-center justify-center">
                <Pill className="w-5 h-5 text-primary" />
              </div>
              <h2 className="font-medium text-foreground">Medication Details</h2>
            </div>

            <div className="space-y-4">
              <div className="space-y-2 relative">
                <Label htmlFor="medication">Medication Name *</Label>
                <Input 
                  id="medication" 
                  value={formData.medicationName} 
                  onChange={(e) => setFormData({ ...formData, medicationName: e.target.value })}
                  placeholder="Start typing to search..."
                />
                {suggestions.length > 0 && (
                  <div className="absolute z-10 w-full mt-1 bg-card border border-border rounded-lg shadow-lg max-h-48 overflow-y-auto">
                    {suggestions.map(med => (
                      <button
                        key={med.name}
                        onClick={() => handleMedicationSelect(med.name)}
                        className="w-full px-4 py-2 text-left hover:bg-accent transition-colors"
                      >
                        {med.name}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label htmlFor="dosage">Dosage *</Label>
                  <Input id="dosage" value={formData.dosage} onChange={(e) => setFormData({ ...formData, dosage: e.target.value })} placeholder="e.g., 500mg" />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="frequency">Frequency *</Label>
                  <Input id="frequency" value={formData.frequency} onChange={(e) => setFormData({ ...formData, frequency: e.target.value })} placeholder="e.g., Twice daily" />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="duration">Duration</Label>
                  <Input id="duration" value={formData.duration} onChange={(e) => setFormData({ ...formData, duration: e.target.value })} placeholder="e.g., 30 days" />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="quantity">Quantity</Label>
                  <Input id="quantity" type="number" value={formData.quantity} onChange={(e) => setFormData({ ...formData, quantity: e.target.value })} />
                </div>
              </div>

              <div className="space-y-2">
                <Label htmlFor="refills">Refills</Label>
                <Select value={formData.refills} onValueChange={(v) => setFormData({ ...formData, refills: v })}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {[0, 1, 2, 3, 4, 5].map(n => (
                      <SelectItem key={n} value={n.toString()}>{n}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-2">
                <Label htmlFor="instructions">Special Instructions</Label>
                <Textarea 
                  id="instructions" 
                  value={formData.instructions} 
                  onChange={(e) => setFormData({ ...formData, instructions: e.target.value })}
                  placeholder="Take with food, avoid grapefruit, etc."
                />
              </div>

              {/* Pharmacy Selection */}
              <div className="space-y-2 md:col-span-2">
                <Label>Send to Pharmacy</Label>
                {selectedPharmacy ? (
                  <div className="space-y-2">
                    <PharmacyDisplay pharmacy={selectedPharmacy} />
                    <Button 
                      type="button" 
                      variant="outline" 
                      size="sm"
                      onClick={() => setShowPharmacySearch(true)}
                    >
                      <Building2 className="w-4 h-4 mr-2" />
                      Change Pharmacy
                    </Button>
                  </div>
                ) : (
                  <Button 
                    type="button" 
                    variant="outline" 
                    onClick={() => setShowPharmacySearch(true)}
                    className="w-full justify-start"
                  >
                    <Building2 className="w-4 h-4 mr-2" />
                    Select Pharmacy
                  </Button>
                )}
              </div>
            </div>
          </div>

          {/* Patient Safety Checks (dose, age, pregnancy, renal, duplicate therapy) */}
          <PatientSafetyPanel
            patient={selectedPatient}
            medicationName={formData.medicationName}
            dosage={formData.dosage}
            frequency={formData.frequency}
            onFindingsChange={setSafetyFindings}
          />

          {/* AI-powered drug-drug interaction scan against patient's current med list */}
          <DrugInteractionScanPanel
            existingMedications={selectedPatient?.currentMedications ?? []}
            proposedMedication={formData.medicationName}
          />

          {/* Pharmacogenomics decision support: matches patient's PGx panel
              against the prescribed medication and surfaces CPIC recommendations. */}
          <PgxAlertPanel
            patient={selectedPatient}
            medicationName={formData.medicationName}
            onFlagsChange={setPgxFlags}
          />

          {highPgxFlags.length > 0 && (
            <div className="bg-destructive/10 border border-destructive rounded-xl p-4 flex items-center gap-3">
              <Checkbox
                id="pgx-ack"
                checked={pgxAck}
                onCheckedChange={(c) => setPgxAck(c as boolean)}
              />
              <label htmlFor="pgx-ack" className="text-sm text-foreground cursor-pointer">
                I acknowledge {highPgxFlags.length} high-severity pharmacogenomic alert{highPgxFlags.length === 1 ? '' : 's'} and wish to proceed.
              </label>
            </div>
          )}


          {criticalFindings.length > 0 && (
            <div className="bg-destructive/10 border border-destructive rounded-xl p-4 flex items-center gap-3">
              <Checkbox
                id="safety-ack"
                checked={safetyAck}
                onCheckedChange={(c) => setSafetyAck(c as boolean)}
              />
              <label htmlFor="safety-ack" className="text-sm text-foreground cursor-pointer">
                I acknowledge {criticalFindings.length} critical safety alert{criticalFindings.length === 1 ? '' : 's'} and wish to proceed.
              </label>
            </div>
          )}

          {/* Allergy Warning */}

          {allergyWarning && (
            <div className="bg-destructive border border-destructive rounded-xl p-6 space-y-3">
              <div className="flex items-center gap-3">
                <ShieldAlert className="w-6 h-6 text-destructive-foreground" />
                <h2 className="font-bold text-destructive-foreground text-lg">CRITICAL: Drug-Allergy Interaction</h2>
              </div>
              <p className="text-destructive-foreground font-medium">{allergyWarning}</p>
              <div className="flex items-center gap-3 pt-2 border-t border-destructive-foreground/20">
                <Checkbox
                  id="allergy-ack"
                  checked={allergyAcknowledged}
                  onCheckedChange={(checked) => setAllergyAcknowledged(checked as boolean)}
                />
                <label htmlFor="allergy-ack" className="text-sm text-destructive-foreground cursor-pointer">
                  I acknowledge this potential drug-allergy interaction and wish to proceed with prescribing.
                </label>
              </div>
            </div>
          )}

          {/* Drug Warnings */}
          {warnings.length > 0 && (
            <div className="bg-destructive/5 border border-destructive/20 rounded-xl p-6 space-y-3">
              <div className="flex items-center gap-3">
                <AlertTriangle className="w-5 h-5 text-destructive" />
                <h2 className="font-medium text-destructive">Drug Warnings</h2>
              </div>
              <ul className="space-y-1">
                {warnings.map((warning, i) => (
                  <li key={i} className="text-sm text-destructive/80">• {warning}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </div>

      {/* Pharmacy Search Dialog */}
      <PharmacySearch
        open={showPharmacySearch}
        onOpenChange={setShowPharmacySearch}
        onSelect={setSelectedPharmacy}
        selectedPharmacy={selectedPharmacy}
      />
    </div>
  );
}
