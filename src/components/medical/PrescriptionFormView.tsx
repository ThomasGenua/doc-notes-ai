import { useState, useEffect, useCallback, useRef } from 'react';
import { ArrowLeft, Save, Pill, AlertTriangle, ShieldAlert, Send, Zap } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Checkbox } from '@/components/ui/checkbox';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Prescription, Patient } from '@/types/medical';
import { useToast } from '@/hooks/use-toast';
import { api } from '@/lib/api/client';
import { useAuth } from '@/hooks/useAuth';
import { useAuditLog } from '@/hooks/useAuditLog';
import { PatientSafetyPanel } from './PatientSafetyPanel';
import { DrugInteractionScanPanel } from './DrugInteractionScanPanel';
import { PgxAlertPanel, type PgxCheckState } from './PgxAlertPanel';
import type { SafetyFinding } from '@/utils/doseSafety';
import type { PGxRule } from '@/utils/pgxRules';
import { prescribingBlocker, type PrescribingBlocker } from '@/utils/prescribingGate';
import { prescribeIt, PRESCRIBEIT_EXPLANATION } from '@/lib/prescribeit';
import { FaxSendDialog } from './FaxSendDialog';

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
  const [safetyFindings, setSafetyFindings] = useState<SafetyFinding[]>([]);
  const [safetyAck, setSafetyAck] = useState(false);
  const [pgxFlags, setPgxFlags] = useState<PGxRule[]>([]);
  const [pgxAck, setPgxAck] = useState(false);
  // Tracked separately from pgxFlags because "screened, nothing found" and
  // "never screened" are different facts and only one of them is reassuring.
  const [pgxUnavailable, setPgxUnavailable] = useState(false);
  const [pgxUnavailableAck, setPgxUnavailableAck] = useState(false);
  // One prescription per filled-in form. The idempotency key used to be minted
  // per click, so a double tap (or a retry after a slow response) wrote the
  // same prescription twice. It now changes only when what is prescribed does.
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const [idempotencyKey, setIdempotencyKey] = useState(() => crypto.randomUUID());
  useEffect(() => { setIdempotencyKey(crypto.randomUUID()); }, [formData]);
  const [faxRx, setFaxRx] = useState<{ subject: string; content: string; patientId: string | null } | null>(null);
  const selectedPatient = patients.find(p => p.id === formData.patientId) || null;
  const criticalFindings = safetyFindings.filter(f => f.severity === 'critical');
  const highPgxFlags = pgxFlags.filter(f => f.severity === 'high');

  // Stable identity: PgxAlertPanel calls this from an effect, so an inline
  // arrow would re-fire it on every render and loop through setState.
  const handlePgxCheck = useCallback((state: PgxCheckState) => {
    setPgxFlags(state.flags);
    setPgxUnavailable(state.unavailable);
  }, []);

  // Acknowledgments are about one drug for one patient, so they cannot outlive
  // either. Previously setPgxAck and setSafetyAck were written only by their
  // own checkboxes and never reset: a prescriber could tick "I acknowledge 2
  // high-severity pharmacogenomic alerts" for one medication, change the
  // medication field, and submit the new one with the box still ticked and its
  // alerts never displayed. allergyAcknowledged already reset this way, so the
  // other two were inconsistent rather than deliberate.
  useEffect(() => {
    setPgxAck(false);
    setSafetyAck(false);
    setPgxUnavailableAck(false);
  }, [formData.medicationName, formData.patientId]);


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

  const handleSave = async (thenFax = false) => {
    if (!user || savingRef.current) return;
    if (!formData.patientName.trim() || !formData.medicationName.trim() || !formData.dosage.trim() || !formData.frequency.trim()) {
      toast({
        title: 'Missing Information',
        description: 'Please fill in all required fields.',
        variant: 'destructive',
      });
      return;
    }

    // Outstanding acknowledgments, most serious first. The rule itself lives in
    // prescribingGate.ts so it can be tested; this maps it to wording.
    const blocker = prescribingBlocker({
      allergyWarning: Boolean(allergyWarning),
      allergyAcknowledged,
      criticalFindingCount: criticalFindings.length,
      safetyAck,
      highPgxFlagCount: highPgxFlags.length,
      pgxAck,
      pgxUnavailable,
      pgxUnavailableAck,
    });

    if (blocker) {
      const message: Record<PrescribingBlocker['kind'], { title: string; description: string }> = {
        allergy: {
          title: 'Allergy Acknowledgment Required',
          description: 'Please acknowledge the allergy warning before proceeding.',
        },
        critical_safety: {
          title: 'Safety Acknowledgment Required',
          description: `${criticalFindings.length} critical safety alert(s) must be acknowledged.`,
        },
        high_pgx: {
          title: 'PGx Acknowledgment Required',
          description: `${highPgxFlags.length} high-severity pharmacogenomic alert(s) must be acknowledged.`,
        },
        pgx_unavailable: {
          title: 'Pharmacogenomic Check Unavailable',
          description: 'No gene-drug screening was performed. Acknowledge to proceed.',
        },
      };
      toast({ ...message[blocker.kind], variant: 'destructive' });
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

    const allergyAlert = allergyWarning && formData.patientId
      ? {
          alert_type: 'drug-allergy',
          severity: 'critical',
          title: 'Drug-Allergy Interaction Acknowledged',
          description: `${formData.medicationName} prescribed despite allergy. Physician acknowledged risk.`,
        }
      : null;

    const fires = (safetyFindings.length > 0 && formData.patientId)
      ? safetyFindings.map(f => ({
          rule_id: f.ruleId,
          rule_title: f.title,
          severity: f.severity,
          status: f.severity === 'critical' ? 'overridden' : 'fired',
          dismissed_reason: f.severity === 'critical'
            ? `Prescriber acknowledged ${f.category} risk for ${formData.medicationName}`
            : null,
          dismissed_by: f.severity === 'critical' ? user.id : null,
          dismissed_at: f.severity === 'critical' ? new Date().toISOString() : null,
        }))
      : null;

    savingRef.current = true;
    setSaving(true);
    const { data, error } = await api.rpc('create_prescription_with_override', {
      p_prescription: {
        patient_id: formData.patientId || null,
        patient_name: formData.patientName.trim(),
        medication_name: formData.medicationName.trim(),
        dosage: formData.dosage.trim(),
        frequency: formData.frequency.trim(),
        duration: formData.duration || null,
        quantity: formData.quantity ? parseInt(formData.quantity) : null,
        refills: parseInt(formData.refills) || 0,
        instructions: formData.instructions || null,
        warnings,
      },
      p_allergy_alert: allergyAlert,
      p_fires: fires,
      p_idempotency_key: idempotencyKey,
    });
    savingRef.current = false;
    setSaving(false);

    if (error) {
      toast({ title: 'Error', description: error.message || 'Failed to create prescription.', variant: 'destructive' });
      return;
    }

    const result = data as { prescription_id?: string } | null;
    await logAction({
      action: 'create',
      tableName: 'prescriptions',
      recordId: result?.prescription_id,
      patientId: formData.patientId || undefined,
      patientName: formData.patientName.trim(),
      newValues: prescriptionData,
    });

    toast({ title: 'Prescription Created', description: `${formData.medicationName} prescribed for ${formData.patientName}.` });
    if (thenFax) {
      setFaxRx({
        subject: `Prescription: ${formData.patientName.trim()}`,
        content: [
          `PRESCRIPTION`,
          ``,
          `Patient: ${formData.patientName.trim()}`,
          `Medication: ${formData.medicationName.trim()} ${formData.dosage.trim()}`,
          `Frequency: ${formData.frequency.trim()}`,
          formData.duration ? `Duration: ${formData.duration}` : null,
          formData.quantity ? `Quantity: ${formData.quantity}` : null,
          `Refills: ${formData.refills || '0'}`,
          formData.instructions ? `Instructions: ${formData.instructions}` : null,
          ``,
          `Authorized electronically by the prescriber. Pharmacy to confirm by callback if required.`,
        ]
          .filter((line): line is string => line !== null)
          .join('\n'),
        patientId: formData.patientId || null,
      });
      return;
    }
    onBack();
  };

  return (
    <div className="flex flex-col h-full animate-fade-in">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 p-4 sm:p-6 border-b border-border">
        <div className="flex items-center gap-4">
          <Button variant="ghost" size="icon" onClick={onBack} aria-label="Back">
            <ArrowLeft className="w-5 h-5" />
          </Button>
          <h1 className="text-xl font-semibold text-foreground">New Prescription</h1>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" disabled={saving} onClick={() => void handleSave(true)}>
            <Send className="w-4 h-4" />
            Create &amp; Fax to Pharmacy
          </Button>
          <Button variant="medical" disabled={saving} onClick={() => void handleSave()}>
            <Save className="w-4 h-4" />
            Create Prescription
          </Button>
        </div>
      </div>

      {/* Form */}
      <div className="flex-1 overflow-y-auto p-4 sm:p-6 scrollbar-thin">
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
                  <SelectTrigger id="refills" aria-label="Refills"><SelectValue /></SelectTrigger>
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

              {/* A "Send to Pharmacy" picker stood here. Nothing was sent and
                  nothing was kept: `prescriptions` has no pharmacy column, so
                  the selection lived in component state until the form closed,
                  and there is no e-prescribing transmission anywhere in this
                  codebase — no NCPDP, no SureScripts, no PrescribeIT. The
                  directory it opened was ten hardcoded US chains at "123 Main
                  St, Springfield, IL", which no Canadian patient could fill a
                  prescription at even if it had transmitted. */}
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
            onCheckChange={handlePgxCheck}
          />

          {pgxUnavailable && (
            <div className="bg-warning/10 border border-warning rounded-xl p-4 flex items-center gap-3">
              <Checkbox
                id="pgx-unavailable-ack"
                checked={pgxUnavailableAck}
                onCheckedChange={(c) => setPgxUnavailableAck(c as boolean)}
              />
              <label htmlFor="pgx-unavailable-ack" className="text-sm text-foreground cursor-pointer">
                I understand no pharmacogenomic screening was performed for this prescription, and
                wish to proceed.
              </label>
            </div>
          )}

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

          {/* How this reaches the pharmacy. PrescribeIT status is stated, not
              mocked; the working paths are print and the clinic's fax line. */}
          <div className="bg-card border border-border rounded-xl p-6 space-y-2">
            <div className="flex items-center gap-3">
              <Zap className="w-5 h-5 text-muted-foreground" />
              <h2 className="font-medium text-foreground">Sending to the pharmacy</h2>
            </div>
            {prescribeIt.status === 'not_onboarded' && (
              <p className="text-sm text-muted-foreground">{PRESCRIBEIT_EXPLANATION}</p>
            )}
            <p className="text-sm text-muted-foreground">
              <span className="font-medium text-foreground">Available now:</span> Create &amp; Fax to
              Pharmacy uses the clinic&apos;s configured fax provider and records the disclosure in
              the audit trail before the document leaves.
            </p>
          </div>
        </div>
      </div>

      {faxRx && (
        <FaxSendDialog
          open={true}
          onOpenChange={(open) => {
            if (!open) {
              setFaxRx(null);
              onBack();
            }
          }}
          subject={faxRx.subject}
          contentText={faxRx.content}
          patientId={faxRx.patientId}
          documentKind="prescription"
        />
      )}
    </div>
  );
}
