import { WorkspaceTitle } from "./WorkspaceTitle";
import { useEffect, useState } from "react";
import { format } from "date-fns";
import { Download, FileSignature, Loader2, Mail, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useAuth } from "@/hooks/useAuth";
import { api } from "@/lib/api/client";
import { formatDocumentCalendarDate } from "@/lib/clinicTime";
import type { Patient } from "@/types/medical";

const SPECIALTIES = [
  "Cardiology", "Dermatology", "Endocrinology", "Gastroenterology",
  "Neurology", "Oncology", "Ophthalmology", "Orthopedics", "Pulmonology",
  "Psychiatry", "Rheumatology", "Urology", "General Surgery", "Other",
];

export function ReferralLetterView() {
  const { user } = useAuth();
  const [patients, setPatients] = useState<Patient[]>([]);
  const [profile, setProfile] = useState({ fullName: "", specialty: "", licenseNumber: "" });
  const [isGenerating, setIsGenerating] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [generatedLetter, setGeneratedLetter] = useState("");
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

  useEffect(() => {
    if (!user) return;
    void (async () => {
      const [patientResult, profileResult] = await Promise.all([
        api.from("patients").select("*").eq("physician_id", user.id).order("last_name"),
        api.from("profiles").select("*").eq("user_id", user.id).single(),
      ]);

      if (patientResult.data) {
        setPatients(patientResult.data.map((patient) => ({
          id: patient.id,
          firstName: patient.first_name,
          lastName: patient.last_name,
          dateOfBirth: patient.date_of_birth ? new Date(patient.date_of_birth) : undefined,
          gender: patient.gender || undefined,
          phone: patient.phone || undefined,
          email: patient.email || undefined,
          address: patient.address || undefined,
          allergies: patient.allergies || [],
          medicalHistory: patient.medical_history || [],
          currentMedications: patient.current_medications || [],
          emergencyContactName: patient.emergency_contact_name || undefined,
          emergencyContactPhone: patient.emergency_contact_phone || undefined,
          createdAt: new Date(patient.created_at),
          updatedAt: new Date(patient.updated_at),
        })));
      }
      if (profileResult.data) {
        setProfile({
          fullName: profileResult.data.full_name || "",
          specialty: profileResult.data.specialty || "",
          licenseNumber: profileResult.data.license_number || "",
        });
      }
    })();
  }, [user]);

  const handlePatientSelect = (patientId: string) => {
    const patient = patients.find((candidate) => candidate.id === patientId);
    if (!patient) return;
    setFormData((current) => ({
      ...current,
      patientId,
      patientName: `${patient.firstName} ${patient.lastName}`.trim(),
      patientDOB: patient.dateOfBirth ? formatDocumentCalendarDate(patient.dateOfBirth) : "",
      currentMedications: patient.currentMedications.join(", "),
      clinicalHistory: patient.medicalHistory.join(". "),
    }));
  };

  const generateLetter = () => {
    if (!formData.patientName || !formData.referToSpecialty || !formData.reasonForReferral) {
      toast.error("Complete the patient name, specialty, and reason for referral");
      return;
    }
    setIsGenerating(true);
    const letter = `REFERRAL LETTER

Date: ${format(new Date(), "MMMM dd, yyyy")}

From:
Dr. ${profile.fullName || "Physician"}
${profile.specialty || "Medicine"}
${profile.licenseNumber ? `Licence: ${profile.licenseNumber}` : ""}

To:
${formData.referToDoctor || `${formData.referToSpecialty} Specialist`}
Department of ${formData.referToSpecialty}

RE: ${formData.patientName}
DOB: ${formData.patientDOB || "Not specified"}

Dear Colleague,

I am writing to refer the above-named patient for ${formData.referToSpecialty} evaluation and management.

REASON FOR REFERRAL:
${formData.reasonForReferral}

CLINICAL HISTORY:
${formData.clinicalHistory || "Please see attached records."}

CURRENT MEDICATIONS:
${formData.currentMedications || "None documented"}

RELEVANT INVESTIGATIONS:
${formData.relevantTests || "Results attached"}

URGENCY: ${formData.urgency.toUpperCase()}

I would appreciate your expert opinion and recommendations for this patient's care. Please contact me if you require additional information.

Sincerely,

Dr. ${profile.fullName || "Physician"}
${profile.specialty || ""}`.trim();
    setGeneratedLetter(letter);
    setIsGenerating(false);
    setPreviewOpen(true);
  };

  const downloadLetter = () => {
    const blob = new Blob([generatedLetter], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `referral-${format(new Date(), "yyyy-MM-dd")}.txt`;
    anchor.click();
    URL.revokeObjectURL(url);
  };

  const emailLetter = async () => {
    if (!generatedLetter.trim()) return;
    setIsSending(true);
    const { data, error } = await api.functions.invoke("send-referral-letter", {
      body: { letter: generatedLetter },
    });
    setIsSending(false);
    if (error) {
      toast.error(error.message || "Could not send the referral letter");
      return;
    }
    toast.success(`Referral letter sent to ${data?.sentTo || user?.email || "your account email"}`);
  };

  return (
    <div className="flex-1 overflow-y-auto p-4 md:p-6">
      <div className="mb-6">
        <WorkspaceTitle icon={FileSignature} tone="tone-mint" title="Referral Letter" description="Complete the referral details, then review and edit the letter before sending." />
      </div>

      <div className="mx-auto w-full max-w-5xl space-y-4">
        <Card>
          <CardHeader><CardTitle className="text-lg">Patient Information</CardTitle></CardHeader>
          <CardContent className="grid gap-4 md:grid-cols-2">
            <div className="space-y-2">
              <Label>Select patient</Label>
              <Select value={formData.patientId} onValueChange={handlePatientSelect}>
                <SelectTrigger><SelectValue placeholder="Choose patient…" /></SelectTrigger>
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
              <Label htmlFor="referral-patient-name">Or enter patient name</Label>
              <Input
                id="referral-patient-name"
                value={formData.patientName}
                onChange={(event) => setFormData((current) => ({ ...current, patientName: event.target.value }))}
              />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle className="text-lg">Referral Details</CardTitle></CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-4 md:grid-cols-2">
              <div className="space-y-2">
                <Label>Refer to specialty *</Label>
                <Select value={formData.referToSpecialty} onValueChange={(value) => setFormData((current) => ({ ...current, referToSpecialty: value }))}>
                  <SelectTrigger><SelectValue placeholder="Select specialty" /></SelectTrigger>
                  <SelectContent>{SPECIALTIES.map((specialty) => <SelectItem key={specialty} value={specialty}>{specialty}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="referral-doctor">Specific doctor (optional)</Label>
                <Input id="referral-doctor" placeholder="Dr. Smith" value={formData.referToDoctor} onChange={(event) => setFormData((current) => ({ ...current, referToDoctor: event.target.value }))} />
              </div>
            </div>
            <div className="space-y-2">
              <Label>Urgency</Label>
              <Select value={formData.urgency} onValueChange={(value) => setFormData((current) => ({ ...current, urgency: value }))}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="routine">Routine</SelectItem>
                  <SelectItem value="soon">Soon (within 2 weeks)</SelectItem>
                  <SelectItem value="urgent">Urgent (within 48 hours)</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="referral-reason">Reason for referral *</Label>
              <Textarea id="referral-reason" rows={3} value={formData.reasonForReferral} onChange={(event) => setFormData((current) => ({ ...current, reasonForReferral: event.target.value }))} />
            </div>
            <div className="grid gap-4 md:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="referral-history">Clinical history</Label>
                <Textarea id="referral-history" rows={4} value={formData.clinicalHistory} onChange={(event) => setFormData((current) => ({ ...current, clinicalHistory: event.target.value }))} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="referral-medications">Current medications</Label>
                <Textarea id="referral-medications" rows={4} value={formData.currentMedications} onChange={(event) => setFormData((current) => ({ ...current, currentMedications: event.target.value }))} />
              </div>
            </div>
            <div className="space-y-2">
              <Label htmlFor="referral-tests">Relevant tests and results</Label>
              <Textarea id="referral-tests" rows={3} value={formData.relevantTests} onChange={(event) => setFormData((current) => ({ ...current, relevantTests: event.target.value }))} />
            </div>
            <Button variant="medical" size="lg" className="w-full" onClick={generateLetter} disabled={isGenerating}>
              {isGenerating ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Sparkles className="mr-2 h-4 w-4" />}
              Review referral letter
            </Button>
          </CardContent>
        </Card>
      </div>

      <Dialog open={previewOpen} onOpenChange={setPreviewOpen}>
        <DialogContent className="flex max-h-[92vh] w-[min(96vw,64rem)] max-w-none flex-col">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2"><FileSignature className="h-5 w-5 text-primary" />Review Referral Letter</DialogTitle>
            <DialogDescription>Edit the letter below before downloading it or emailing it to your GPTDoc account address.</DialogDescription>
          </DialogHeader>
          <Textarea
            aria-label="Editable referral letter"
            value={generatedLetter}
            onChange={(event) => setGeneratedLetter(event.target.value)}
            className="min-h-[55vh] resize-y font-mono text-sm leading-relaxed"
          />
          <DialogFooter className="gap-2 sm:justify-between">
            <Button type="button" variant="outline" onClick={() => setPreviewOpen(false)}>Back to form</Button>
            <div className="flex flex-col-reverse gap-2 sm:flex-row">
              <Button type="button" variant="outline" onClick={downloadLetter} disabled={!generatedLetter.trim()}>
                <Download className="mr-2 h-4 w-4" />Download
              </Button>
              <Button type="button" variant="medical" onClick={() => void emailLetter()} disabled={isSending || !generatedLetter.trim()}>
                {isSending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Mail className="mr-2 h-4 w-4" />}
                Email to {user?.email || "my account"}
              </Button>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
