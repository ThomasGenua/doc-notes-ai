import { useState } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Progress } from "@/components/ui/progress";
import { Tablet, ChevronRight, ChevronLeft, Check, CreditCard, Lock } from "lucide-react";
import { toast } from "sonner";

type Step = "welcome" | "verify" | "demographics" | "insurance" | "consents" | "copay" | "done";

const STEPS: Step[] = ["welcome", "verify", "demographics", "insurance", "consents", "copay", "done"];
const CONSENT_DOCS = [
  { id: "tos", title: "Notice of Privacy Practices (HIPAA)", required: true },
  { id: "treat", title: "Consent to Treat", required: true },
  { id: "billing", title: "Assignment of Benefits", required: true },
  { id: "tele", title: "Telehealth Consent", required: false },
  { id: "comms", title: "SMS/Email Communications", required: false },
];

interface FormState {
  dob: string;
  lastName: string;
  appointmentCode: string;
  firstName: string;
  phone: string;
  email: string;
  address: string;
  insurer: string;
  memberId: string;
  groupNumber: string;
  consents: Record<string, boolean>;
  signature: string;
  copay: string;
  cardLast4: string;
}

const initial: FormState = {
  dob: "", lastName: "", appointmentCode: "",
  firstName: "", phone: "", email: "", address: "",
  insurer: "", memberId: "", groupNumber: "",
  consents: {}, signature: "",
  copay: "25.00", cardLast4: "",
};

export function PatientKioskView() {
  const [stepIdx, setStepIdx] = useState(0);
  const [data, setData] = useState<FormState>(initial);
  const step = STEPS[stepIdx];
  const progress = ((stepIdx) / (STEPS.length - 1)) * 100;

  const next = () => {
    if (step === "verify" && (!data.dob || !data.lastName)) { toast.error("Date of birth and last name required"); return; }
    if (step === "demographics" && (!data.firstName || !data.phone)) { toast.error("Name and phone required"); return; }
    if (step === "consents") {
      const missing = CONSENT_DOCS.filter(c => c.required && !data.consents[c.id]);
      if (missing.length > 0) { toast.error("Please sign required consents"); return; }
      if (!data.signature) { toast.error("Signature required"); return; }
    }
    setStepIdx(i => Math.min(STEPS.length - 1, i + 1));
  };
  const back = () => setStepIdx(i => Math.max(0, i - 1));
  const reset = () => { setData(initial); setStepIdx(0); };

  return (
    <div className="flex-1 overflow-auto bg-gradient-to-br from-primary/5 via-background to-background">
      <div className="max-w-3xl mx-auto p-6 md:p-10 space-y-6">
        <div className="flex items-center gap-3">
          <div className="w-12 h-12 rounded-2xl bg-primary text-primary-foreground flex items-center justify-center"><Tablet className="w-6 h-6" /></div>
          <div className="flex-1">
            <h1 className="text-2xl font-bold">Patient Check-In</h1>
            <p className="text-sm text-muted-foreground">Step {stepIdx + 1} of {STEPS.length}</p>
          </div>
          {step !== "welcome" && step !== "done" && <Button variant="ghost" size="sm" onClick={reset}>Start Over</Button>}
        </div>
        <Progress value={progress} />

        <Card className="min-h-[440px]">
          <CardContent className="p-6 md:p-8">
            {step === "welcome" && (
              <div className="text-center space-y-6 py-12">
                <h2 className="text-3xl font-bold">Welcome 👋</h2>
                <p className="text-lg text-muted-foreground max-w-md mx-auto">Tap below to check in for your appointment. It takes about 2 minutes.</p>
                <Button size="lg" className="text-lg px-10 py-6" onClick={next}>Begin Check-In <ChevronRight className="w-5 h-5 ml-1" /></Button>
              </div>
            )}

            {step === "verify" && (
              <div className="space-y-4 max-w-md mx-auto py-6">
                <h2 className="text-xl font-semibold text-center">Verify your identity</h2>
                <div><Label>Last Name</Label><Input className="text-lg h-12" value={data.lastName} onChange={e => setData({ ...data, lastName: e.target.value })} /></div>
                <div><Label>Date of Birth</Label><Input type="date" className="text-lg h-12" value={data.dob} onChange={e => setData({ ...data, dob: e.target.value })} /></div>
                <div><Label>Appointment Code (optional)</Label><Input className="text-lg h-12" value={data.appointmentCode} onChange={e => setData({ ...data, appointmentCode: e.target.value })} placeholder="ABC123" /></div>
              </div>
            )}

            {step === "demographics" && (
              <div className="space-y-4 max-w-xl mx-auto py-4">
                <h2 className="text-xl font-semibold text-center">Confirm your information</h2>
                <div className="grid md:grid-cols-2 gap-3">
                  <div><Label>First Name</Label><Input className="h-11" value={data.firstName} onChange={e => setData({ ...data, firstName: e.target.value })} /></div>
                  <div><Label>Last Name</Label><Input className="h-11" value={data.lastName} onChange={e => setData({ ...data, lastName: e.target.value })} /></div>
                  <div><Label>Mobile Phone</Label><Input className="h-11" value={data.phone} onChange={e => setData({ ...data, phone: e.target.value })} /></div>
                  <div><Label>Email</Label><Input className="h-11" value={data.email} onChange={e => setData({ ...data, email: e.target.value })} /></div>
                  <div className="md:col-span-2"><Label>Address</Label><Input className="h-11" value={data.address} onChange={e => setData({ ...data, address: e.target.value })} /></div>
                </div>
              </div>
            )}

            {step === "insurance" && (
              <div className="space-y-4 max-w-xl mx-auto py-4">
                <h2 className="text-xl font-semibold text-center">Insurance information</h2>
                <p className="text-sm text-muted-foreground text-center">Or tap "Skip" if self-pay.</p>
                <div><Label>Insurer</Label><Input className="h-11" value={data.insurer} onChange={e => setData({ ...data, insurer: e.target.value })} placeholder="Blue Cross Blue Shield" /></div>
                <div className="grid md:grid-cols-2 gap-3">
                  <div><Label>Member ID</Label><Input className="h-11" value={data.memberId} onChange={e => setData({ ...data, memberId: e.target.value })} /></div>
                  <div><Label>Group Number</Label><Input className="h-11" value={data.groupNumber} onChange={e => setData({ ...data, groupNumber: e.target.value })} /></div>
                </div>
                <Button variant="ghost" className="w-full" onClick={next}>Skip — I'm self-pay</Button>
              </div>
            )}

            {step === "consents" && (
              <div className="space-y-4 max-w-xl mx-auto py-4">
                <h2 className="text-xl font-semibold text-center">Consent forms</h2>
                <div className="space-y-2">
                  {CONSENT_DOCS.map(c => (
                    <label key={c.id} className="flex items-start gap-3 p-3 border rounded-lg hover:bg-accent/30 cursor-pointer">
                      <Checkbox checked={!!data.consents[c.id]} onCheckedChange={(v) => setData({ ...data, consents: { ...data.consents, [c.id]: !!v } })} className="mt-1" />
                      <div className="flex-1">
                        <p className="font-medium text-sm">{c.title}{c.required && <span className="text-destructive ml-1">*</span>}</p>
                        <p className="text-xs text-muted-foreground">I have read and agree to the terms.</p>
                      </div>
                    </label>
                  ))}
                </div>
                <div><Label>Type your full name as signature</Label><Input className="h-12 text-lg font-serif italic" value={data.signature} onChange={e => setData({ ...data, signature: e.target.value })} placeholder="Jane Doe" /></div>
              </div>
            )}

            {step === "copay" && (
              <div className="space-y-4 max-w-md mx-auto py-6">
                <h2 className="text-xl font-semibold text-center">Copay collection</h2>
                <div className="text-center py-4">
                  <p className="text-sm text-muted-foreground">Amount Due Today</p>
                  <p className="text-5xl font-bold text-primary">${data.copay}</p>
                </div>
                <div className="border rounded-lg p-4 space-y-3 bg-accent/20">
                  <div className="flex items-center gap-2 text-sm"><Lock className="w-4 h-4 text-green-600" /> Secure encrypted payment</div>
                  <div><Label>Card Number (last 4 only for demo)</Label><Input className="h-11" maxLength={4} value={data.cardLast4} onChange={e => setData({ ...data, cardLast4: e.target.value.replace(/\D/g, "") })} placeholder="1234" /></div>
                  <Button className="w-full" disabled={data.cardLast4.length !== 4} onClick={() => { toast.success("Payment authorized"); next(); }}>
                    <CreditCard className="w-4 h-4 mr-2" /> Pay ${data.copay}
                  </Button>
                  <Button variant="ghost" className="w-full" onClick={next}>Pay at front desk</Button>
                </div>
              </div>
            )}

            {step === "done" && (
              <div className="text-center space-y-6 py-12">
                <div className="w-20 h-20 mx-auto rounded-full bg-green-500/20 flex items-center justify-center"><Check className="w-10 h-10 text-green-600" /></div>
                <h2 className="text-3xl font-bold">You're all set!</h2>
                <p className="text-lg text-muted-foreground max-w-md mx-auto">Please take a seat. We'll call you in shortly.</p>
                <p className="text-sm text-muted-foreground">Welcome, {data.firstName || data.lastName}.</p>
                <Button size="lg" variant="outline" onClick={reset}>Check in another patient</Button>
              </div>
            )}
          </CardContent>
        </Card>

        {step !== "welcome" && step !== "done" && (
          <div className="flex justify-between">
            <Button variant="outline" onClick={back}><ChevronLeft className="w-4 h-4 mr-1" /> Back</Button>
            {step !== "copay" && <Button onClick={next}>Continue <ChevronRight className="w-4 h-4 ml-1" /></Button>}
          </div>
        )}
      </div>
    </div>
  );
}
