import { useState, useEffect } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { BookOpen, Send, CheckCircle2, Clock } from "lucide-react";
import { toast } from "sonner";

interface Assignment {
  id: string;
  patientName: string;
  handoutTitle: string;
  language: string;
  diagnosis: string;
  assignedAt: string;
  acknowledgedAt?: string;
}

const HANDOUTS = [
  { id: "dm2", title: "Living with Type 2 Diabetes", dx: "E11.9" },
  { id: "htn", title: "Managing High Blood Pressure", dx: "I10" },
  { id: "asthma", title: "Asthma Action Plan", dx: "J45.909" },
  { id: "anxiety", title: "Understanding Anxiety", dx: "F41.9" },
  { id: "warfarin", title: "Warfarin Safety Guide", dx: "Z79.01" },
  { id: "lowback", title: "Low Back Pain Exercises", dx: "M54.5" },
  { id: "copd", title: "COPD Self-Management", dx: "J44.9" },
  { id: "chf", title: "Heart Failure Daily Care", dx: "I50.9" },
];

const LANGUAGES = ["English", "Spanish", "Mandarin", "Vietnamese", "Arabic", "French"];
const STORAGE_KEY = "education_assignments_v1";

export function EducationAssignmentsView() {
  const [assignments, setAssignments] = useState<Assignment[]>([]);
  const [patientName, setPatientName] = useState("");
  const [handoutId, setHandoutId] = useState(HANDOUTS[0].id);
  const [language, setLanguage] = useState("English");

  useEffect(() => {
    try {
      setAssignments(JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]"));
    } catch {}
  }, []);

  // Held in this browser only, like the rest of this screen.
  const save = (next: Assignment[]) => {
    setAssignments(next);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  };

  const assign = () => {
    if (!patientName.trim()) {
      toast.error("Patient name required");
      return;
    }
    const h = HANDOUTS.find((x) => x.id === handoutId)!;
    const a: Assignment = {
      id: crypto.randomUUID(),
      patientName: patientName.trim(),
      handoutTitle: h.title,
      language,
      diagnosis: h.dx,
      assignedAt: new Date().toISOString(),
    };
    save([a, ...assignments]);
    // Nothing reaches the patient: there is no education table and no portal
    // screen that reads one. This is the clinician's own record of what they
    // handed over, so it says that rather than implying a delivery.
    toast.success("Recorded — give or print the handout for the patient");
    setPatientName("");
  };

  const acknowledge = (id: string) => {
    save(assignments.map((a) => (a.id === id ? { ...a, acknowledgedAt: new Date().toISOString() } : a)));
    toast.success("Marked as acknowledged");
  };

  const pending = assignments.filter((a) => !a.acknowledgedAt);
  const ackd = assignments.filter((a) => a.acknowledgedAt);

  return (
    <div className="p-6 space-y-6 max-w-5xl mx-auto">
      <div>
        <h1 className="text-2xl font-bold flex items-center gap-2">
          <BookOpen className="w-6 h-6 text-primary" />
          Patient Education Assignments
        </h1>
        <p className="text-muted-foreground text-sm">
          Assign handouts to patients via the portal and track acknowledgment.
        </p>
      </div>

      <Card>
        <CardHeader><CardTitle className="text-base">New assignment</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          <Input placeholder="Patient name" value={patientName} onChange={(e) => setPatientName(e.target.value)} />
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <Select value={handoutId} onValueChange={setHandoutId}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {HANDOUTS.map((h) => (
                  <SelectItem key={h.id} value={h.id}>{h.title} ({h.dx})</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={language} onValueChange={setLanguage}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {LANGUAGES.map((l) => <SelectItem key={l} value={l}>{l}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <Button onClick={assign} className="gap-2"><Send className="w-4 h-4" /> Assign to portal</Button>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Clock className="w-4 h-4" /> Pending ({pending.length})
          </CardTitle>
        </CardHeader>
        <CardContent>
          {pending.length === 0 ? (
            <p className="text-sm text-muted-foreground">No pending assignments.</p>
          ) : (
            <div className="space-y-2">
              {pending.map((a) => (
                <div key={a.id} className="flex items-center justify-between p-3 border rounded-md">
                  <div>
                    <div className="font-medium text-sm">{a.patientName} — {a.handoutTitle}</div>
                    <div className="text-xs text-muted-foreground">
                      {a.language} · assigned {new Date(a.assignedAt).toLocaleDateString()}
                    </div>
                  </div>
                  <Button size="sm" variant="outline" onClick={() => acknowledge(a.id)}>
                    Mark acknowledged
                  </Button>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <CheckCircle2 className="w-4 h-4 text-success" /> Acknowledged ({ackd.length})
          </CardTitle>
        </CardHeader>
        <CardContent>
          {ackd.length === 0 ? (
            <p className="text-sm text-muted-foreground">None yet.</p>
          ) : (
            <div className="space-y-2">
              {ackd.map((a) => (
                <div key={a.id} className="flex items-center justify-between p-3 border rounded-md">
                  <div>
                    <div className="font-medium text-sm">{a.patientName} — {a.handoutTitle}</div>
                    <div className="text-xs text-muted-foreground">
                      Ack'd {new Date(a.acknowledgedAt!).toLocaleString()}
                    </div>
                  </div>
                  <Badge variant="secondary">{a.language}</Badge>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
