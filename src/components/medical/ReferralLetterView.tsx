import { useState, useEffect } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { FileSignature, Download, Loader2, Sparkles, Send } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { Patient } from "@/types/medical";
import { toast } from "sonner";
import { format } from "date-fns";
import { formatDocumentCalendarDate } from "@/lib/clinicTime";
import { FaxSendDialog } from "./FaxSendDialog";

const SPECIALTIES = [
  "Cardiology",
  "Dermatology",
  "Endocrinology",
  "Gastroenterology",
  "Neurology",
  "Oncology",
  "Ophthalmology",
  "Orthopedics",
  "Pulmonology",
  "Psychiatry",
  "Rheumatology",
  "Urology",
  "General Surgery",
  "Other",
];

export function ReferralLetterView() {
  const { user } = useAuth();
  const [patients, setPatients] = useState<Patient[]>([]);
  const [isGenerating, setIsGenerating] = useState(false);
  const [profile, setProfile] = useState({ fullName: "", specialty: "", licenseNumber: "" });
  
  const [formData, setFormData] = useState({
    patientId: "",
    patientName: "",
    patientDOB: "",
    referToSpecialty: "",
    referToDoctor: "",
    reasonForReferral: "",
    clinicalHistory: "",
    currentMedications: "",
    relevantTests: "",
    urgency: "routine",
  });

  const [generatedLetter, setGeneratedLetter] = useState("");
  const [faxOpen, setFaxOpen] = useState(false);

  useEffect(() => {
    if (user) {
      fetchPatients();
      fetchProfile();
    }
  }, [user]);

  const fetchPatients = async () => {
    if (!user) return;
    const { data } = await supabase
      .from('patients')
      .select('*')
      .eq('physician_id', user.id)
      .order('last_name');

    if (data) {
      setPatients(data.map(p => ({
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
      })));
    }
  };

  const fetchProfile = async () => {
    if (!user) return;
    const { data } = await supabase
      .from('profiles')
      .select('*')
      .eq('user_id', user.id)
      .single();

    if (data) {
      setProfile({
        fullName: data.full_name || "",
        specialty: data.specialty || "",
        licenseNumber: data.license_number || "",
      });
    }
  };

  const handlePatientSelect = (patientId: string) => {
    const patient = patients.find(p => p.id === patientId);
    if (patient) {
      setFormData(prev => ({
        ...prev,
        patientId,
        patientName: `${patient.firstName} ${patient.lastName}`,
        patientDOB: patient.dateOfBirth ? formatDocumentCalendarDate(patient.dateOfBirth) : '',
        currentMedications: patient.currentMedications.join(', '),
        clinicalHistory: patient.medicalHistory.join('. '),
      }));
    }
  };

  const generateLetter = async () => {
    if (!formData.patientName || !formData.referToSpecialty || !formData.reasonForReferral) {
      toast.error("Please fill in patient name, specialty, and reason for referral");
      return;
    }

    setIsGenerating(true);
    
    // Generate letter locally (can be enhanced with AI)
    const today = format(new Date(), 'MMMM dd, yyyy');
    const letter = `
REFERRAL LETTER

Date: ${today}

From:
Dr. ${profile.fullName || 'Physician'}
${profile.specialty || 'Medicine'}
${profile.licenseNumber ? `License: ${profile.licenseNumber}` : ''}

To:
${formData.referToDoctor || `${formData.referToSpecialty} Specialist`}
Department of ${formData.referToSpecialty}

RE: ${formData.patientName}
DOB: ${formData.patientDOB || 'Not specified'}

Dear Colleague,

I am writing to refer the above-named patient for ${formData.referToSpecialty} evaluation and management.

REASON FOR REFERRAL:
${formData.reasonForReferral}

CLINICAL HISTORY:
${formData.clinicalHistory || 'Please see attached records.'}

CURRENT MEDICATIONS:
${formData.currentMedications || 'None documented'}

RELEVANT INVESTIGATIONS:
${formData.relevantTests || 'Results attached'}

URGENCY: ${formData.urgency.toUpperCase()}

I would appreciate your expert opinion and recommendations for this patient's care. Please do not hesitate to contact me if you require any additional information.

Thank you for your assistance with this referral.

Sincerely,

Dr. ${profile.fullName || 'Physician'}
${profile.specialty || ''}
    `.trim();

    setGeneratedLetter(letter);
    setIsGenerating(false);
    toast.success("Referral letter generated");
  };

  const downloadLetter = () => {
    const blob = new Blob([generatedLetter], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `referral-${formData.patientName.replace(/\s+/g, '-')}-${format(new Date(), 'yyyy-MM-dd')}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="flex-1 flex flex-col p-6 overflow-hidden">
      {/* Header */}
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-foreground">Referral Letter Generator</h1>
        <p className="text-muted-foreground">Create professional referral letters for specialists</p>
      </div>

      <div className="flex gap-6 flex-1 overflow-hidden">
        {/* Left Panel - Form */}
        <div className="w-1/2 overflow-y-auto space-y-4">
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-lg">Patient Information</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label>Select Patient</Label>
                  <Select onValueChange={handlePatientSelect}>
                    <SelectTrigger>
                      <SelectValue placeholder="Choose patient..." />
                    </SelectTrigger>
                    <SelectContent>
                      {patients.map((patient) => (
                        <SelectItem key={patient.id} value={patient.id}>
                          {patient.firstName} {patient.lastName}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-2">
                  <Label>Or Enter Name</Label>
                  <Input
                    placeholder="Patient name"
                    value={formData.patientName}
                    onChange={(e) => setFormData(prev => ({ ...prev, patientName: e.target.value }))}
                  />
                </div>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-lg">Referral Details</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label>Refer to Specialty *</Label>
                  <Select 
                    value={formData.referToSpecialty}
                    onValueChange={(value) => setFormData(prev => ({ ...prev, referToSpecialty: value }))}
                  >
                    <SelectTrigger>
                      <SelectValue placeholder="Select specialty" />
                    </SelectTrigger>
                    <SelectContent>
                      {SPECIALTIES.map((specialty) => (
                        <SelectItem key={specialty} value={specialty}>
                          {specialty}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-2">
                  <Label>Specific Doctor (Optional)</Label>
                  <Input
                    placeholder="Dr. Smith"
                    value={formData.referToDoctor}
                    onChange={(e) => setFormData(prev => ({ ...prev, referToDoctor: e.target.value }))}
                  />
                </div>
              </div>

              <div className="space-y-2">
                <Label>Urgency</Label>
                <Select 
                  value={formData.urgency}
                  onValueChange={(value) => setFormData(prev => ({ ...prev, urgency: value }))}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="routine">Routine</SelectItem>
                    <SelectItem value="soon">Soon (within 2 weeks)</SelectItem>
                    <SelectItem value="urgent">Urgent (within 48 hours)</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-2">
                <Label>Reason for Referral *</Label>
                <Textarea
                  placeholder="Describe the primary reason for this referral..."
                  value={formData.reasonForReferral}
                  onChange={(e) => setFormData(prev => ({ ...prev, reasonForReferral: e.target.value }))}
                  rows={3}
                />
              </div>

              <div className="space-y-2">
                <Label>Clinical History</Label>
                <Textarea
                  placeholder="Relevant clinical history..."
                  value={formData.clinicalHistory}
                  onChange={(e) => setFormData(prev => ({ ...prev, clinicalHistory: e.target.value }))}
                  rows={3}
                />
              </div>

              <div className="space-y-2">
                <Label>Relevant Tests/Results</Label>
                <Textarea
                  placeholder="Any relevant test results or investigations..."
                  value={formData.relevantTests}
                  onChange={(e) => setFormData(prev => ({ ...prev, relevantTests: e.target.value }))}
                  rows={2}
                />
              </div>

              <Button variant="medical" onClick={generateLetter} disabled={isGenerating} className="w-full">
                {isGenerating ? (
                  <>
                    <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                    Generating...
                  </>
                ) : (
                  <>
                    <Sparkles className="w-4 h-4 mr-2" />
                    Generate Letter
                  </>
                )}
              </Button>
            </CardContent>
          </Card>
        </div>

        {/* Right Panel - Preview */}
        <div className="w-1/2 flex flex-col">
          <Card className="flex-1 flex flex-col">
            <CardHeader className="pb-3 flex-row items-center justify-between">
              <CardTitle className="text-lg flex items-center gap-2">
                <FileSignature className="w-5 h-5 text-primary" />
                Letter Preview
              </CardTitle>
              {generatedLetter && (
                <div className="flex gap-2">
                  <Button variant="outline" size="sm" onClick={downloadLetter}>
                    <Download className="w-4 h-4 mr-2" />
                    Download
                  </Button>
                  <Button variant="outline" size="sm" onClick={() => setFaxOpen(true)}>
                    <Send className="w-4 h-4 mr-2" />
                    Fax
                  </Button>
                </div>
              )}
            </CardHeader>
            <CardContent className="flex-1 overflow-y-auto">
              {generatedLetter ? (
                <pre className="whitespace-pre-wrap text-sm font-sans text-foreground bg-muted/30 p-4 rounded-lg">
                  {generatedLetter}
                </pre>
              ) : (
                <div className="h-full flex flex-col items-center justify-center text-muted-foreground">
                  <FileSignature className="w-16 h-16 mb-4 opacity-30" />
                  <p className="text-lg font-medium">No Letter Generated</p>
                  <p className="text-sm">Fill in the form and click "Generate Letter"</p>
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      </div>

      <FaxSendDialog
        open={faxOpen}
        onOpenChange={setFaxOpen}
        subject={`Referral: ${formData.patientName} → ${formData.referToSpecialty}`}
        contentText={generatedLetter}
        patientId={formData.patientId || null}
        documentKind="referral"
      />
    </div>
  );
}
