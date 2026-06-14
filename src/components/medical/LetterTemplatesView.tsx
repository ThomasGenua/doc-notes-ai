import { useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@/components/ui/tabs";
import { FileText, Plus, Trash2, Download, Mail } from "lucide-react";
import {
  AVAILABLE_TOKENS,
  loadLetterTemplates,
  saveLetterTemplates,
  mergeLetter,
  type LetterTemplate,
} from "@/utils/letterMerge";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import type { Patient } from "@/types/medical";
import { useToast } from "@/hooks/use-toast";

const STARTER: Omit<LetterTemplate, "id" | "createdAt" | "updatedAt">[] = [
  {
    name: "Recall — Annual Physical",
    subject: "Time for your annual physical, {{patient.firstName}}",
    body: "Dear {{patient.firstName}} {{patient.lastName}},\n\nOur records show you are due for your annual physical examination. Please call our office to schedule a visit at your convenience.\n\nSincerely,\n{{practice.name}}\n{{date.today}}",
  },
  {
    name: "Referral Cover Letter",
    subject: "Referral — {{patient.fullName}}",
    body: "Dear Colleague,\n\nI am referring {{patient.fullName}} (DOB {{patient.dob}}) for evaluation. Please find the relevant clinical history attached.\n\nThank you,\n{{practice.name}}",
  },
];

export function LetterTemplatesView() {
  const { user } = useAuth();
  const { toast } = useToast();
  const [templates, setTemplates] = useState<LetterTemplate[]>([]);
  const [patients, setPatients] = useState<Patient[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [draft, setDraft] = useState<LetterTemplate | null>(null);
  const [selectedPatientIds, setSelectedPatientIds] = useState<Set<string>>(
    new Set()
  );
  const [practiceName, setPracticeName] = useState("Our Practice");

  useEffect(() => {
    let t = loadLetterTemplates();
    if (t.length === 0) {
      t = STARTER.map((s) => ({
        ...s,
        id: crypto.randomUUID(),
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      }));
      saveLetterTemplates(t);
    }
    setTemplates(t);
    if (t[0]) {
      setActiveId(t[0].id);
      setDraft(t[0]);
    }
  }, []);

  useEffect(() => {
    if (!user) return;
    supabase
      .from("patients")
      .select("id, first_name, last_name, date_of_birth, phone, email, address")
      .eq("physician_id", user.id)
      .limit(500)
      .then(({ data }) => {
        setPatients(
          (data ?? []).map((p) => ({
            id: p.id,
            firstName: p.first_name,
            lastName: p.last_name,
            dateOfBirth: p.date_of_birth ? new Date(p.date_of_birth) : undefined,
            phone: p.phone ?? undefined,
            email: p.email ?? undefined,
            address: p.address ?? undefined,
            allergies: [],
            medicalHistory: [],
            currentMedications: [],
            createdAt: new Date(),
            updatedAt: new Date(),
          })) as Patient[]
        );
      });
  }, [user]);

  const persist = (next: LetterTemplate[]) => {
    setTemplates(next);
    saveLetterTemplates(next);
  };

  const addNew = () => {
    const t: LetterTemplate = {
      id: crypto.randomUUID(),
      name: "Untitled letter",
      subject: "",
      body: "",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    persist([t, ...templates]);
    setActiveId(t.id);
    setDraft(t);
  };

  const saveDraft = () => {
    if (!draft) return;
    const next = templates.map((t) =>
      t.id === draft.id ? { ...draft, updatedAt: new Date().toISOString() } : t
    );
    persist(next);
    toast({ title: "Template saved" });
  };

  const removeTemplate = (id: string) => {
    const next = templates.filter((t) => t.id !== id);
    persist(next);
    if (activeId === id) {
      setActiveId(next[0]?.id ?? null);
      setDraft(next[0] ?? null);
    }
  };

  const toggle = (id: string) => {
    setSelectedPatientIds((prev) => {
      const n = new Set(prev);
      n.has(id) ? n.delete(id) : n.add(id);
      return n;
    });
  };

  const downloadMerged = () => {
    if (!draft) return;
    const selected = patients.filter((p) => selectedPatientIds.has(p.id));
    if (selected.length === 0) {
      toast({
        title: "Select recipients",
        description: "Pick at least one patient.",
        variant: "destructive",
      });
      return;
    }
    const parts = selected.map((p) => {
      const subj = mergeLetter(draft.subject, p, {
        "practice.name": practiceName,
      });
      const body = mergeLetter(draft.body, p, {
        "practice.name": practiceName,
      });
      return `--- ${p.firstName} ${p.lastName} ---\nSubject: ${subj}\n\n${body}\n`;
    });
    const blob = new Blob([parts.join("\n\n")], { type: "text/plain" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `letters_${draft.name.replace(/\W+/g, "_")}_${Date.now()}.txt`;
    a.click();
    URL.revokeObjectURL(a.href);
    toast({
      title: `${selected.length} letter(s) generated`,
    });
  };

  const previewPatient = patients.find((p) =>
    selectedPatientIds.has(p.id)
  ) ?? patients[0] ?? null;

  return (
    <div className="flex-1 p-6 overflow-y-auto">
      <div className="max-w-6xl mx-auto space-y-6">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-2xl font-bold flex items-center gap-2">
              <Mail className="w-6 h-6 text-primary" /> Letter Templates
            </h1>
            <p className="text-muted-foreground text-sm">
              Reusable templates with merge fields for batch patient
              correspondence.
            </p>
          </div>
          <Button onClick={addNew}>
            <Plus className="w-4 h-4 mr-1" /> New template
          </Button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-[260px_1fr] gap-4">
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm">Templates</CardTitle>
            </CardHeader>
            <CardContent className="p-2 space-y-1">
              {templates.map((t) => (
                <div
                  key={t.id}
                  className={`p-2 rounded cursor-pointer flex items-center justify-between gap-2 ${
                    activeId === t.id ? "bg-primary/10" : "hover:bg-muted/50"
                  }`}
                  onClick={() => {
                    setActiveId(t.id);
                    setDraft(t);
                  }}
                >
                  <span className="text-sm truncate flex items-center gap-1">
                    <FileText className="w-3 h-3" /> {t.name}
                  </span>
                  <Button
                    size="icon"
                    variant="ghost"
                    onClick={(e) => {
                      e.stopPropagation();
                      removeTemplate(t.id);
                    }}
                  >
                    <Trash2 className="w-3 h-3" />
                  </Button>
                </div>
              ))}
              {templates.length === 0 && (
                <p className="text-xs text-muted-foreground p-2">
                  No templates yet.
                </p>
              )}
            </CardContent>
          </Card>

          {draft && (
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Edit</CardTitle>
              </CardHeader>
              <CardContent>
                <Tabs defaultValue="edit">
                  <TabsList>
                    <TabsTrigger value="edit">Edit</TabsTrigger>
                    <TabsTrigger value="preview">Preview</TabsTrigger>
                    <TabsTrigger value="merge">Batch merge</TabsTrigger>
                  </TabsList>

                  <TabsContent value="edit" className="space-y-3 pt-3">
                    <div>
                      <Label>Name</Label>
                      <Input
                        value={draft.name}
                        onChange={(e) =>
                          setDraft({ ...draft, name: e.target.value })
                        }
                      />
                    </div>
                    <div>
                      <Label>Subject</Label>
                      <Input
                        value={draft.subject}
                        onChange={(e) =>
                          setDraft({ ...draft, subject: e.target.value })
                        }
                      />
                    </div>
                    <div>
                      <Label>Body</Label>
                      <Textarea
                        rows={12}
                        value={draft.body}
                        onChange={(e) =>
                          setDraft({ ...draft, body: e.target.value })
                        }
                      />
                    </div>
                    <div className="text-xs space-y-1">
                      <p className="text-muted-foreground">
                        Available tokens (click to copy):
                      </p>
                      <div className="flex flex-wrap gap-1">
                        {AVAILABLE_TOKENS.map((tk) => (
                          <Badge
                            key={tk}
                            variant="outline"
                            className="cursor-pointer text-xs"
                            onClick={() =>
                              navigator.clipboard.writeText(`{{${tk}}}`)
                            }
                          >
                            {`{{${tk}}}`}
                          </Badge>
                        ))}
                      </div>
                    </div>
                    <Button onClick={saveDraft}>Save template</Button>
                  </TabsContent>

                  <TabsContent value="preview" className="space-y-2 pt-3">
                    <div>
                      <Label>Practice name</Label>
                      <Input
                        value={practiceName}
                        onChange={(e) => setPracticeName(e.target.value)}
                      />
                    </div>
                    <div className="rounded border p-3 text-sm space-y-2">
                      <p className="font-medium">
                        Subject:{" "}
                        {mergeLetter(draft.subject, previewPatient, {
                          "practice.name": practiceName,
                        })}
                      </p>
                      <pre className="whitespace-pre-wrap font-sans text-sm">
                        {mergeLetter(draft.body, previewPatient, {
                          "practice.name": practiceName,
                        })}
                      </pre>
                    </div>
                  </TabsContent>

                  <TabsContent value="merge" className="space-y-3 pt-3">
                    <div>
                      <Label>Practice name</Label>
                      <Input
                        value={practiceName}
                        onChange={(e) => setPracticeName(e.target.value)}
                      />
                    </div>
                    <p className="text-xs text-muted-foreground">
                      Select patients ({selectedPatientIds.size} selected)
                    </p>
                    <div className="max-h-72 overflow-y-auto border rounded">
                      {patients.map((p) => (
                        <label
                          key={p.id}
                          className="flex items-center gap-2 px-2 py-1 hover:bg-muted/50 cursor-pointer text-sm"
                        >
                          <input
                            type="checkbox"
                            checked={selectedPatientIds.has(p.id)}
                            onChange={() => toggle(p.id)}
                          />
                          {p.firstName} {p.lastName}
                          <span className="text-muted-foreground text-xs ml-auto">
                            {p.email || p.phone || "—"}
                          </span>
                        </label>
                      ))}
                      {patients.length === 0 && (
                        <p className="text-xs text-muted-foreground p-2">
                          No patients found.
                        </p>
                      )}
                    </div>
                    <Button onClick={downloadMerged}>
                      <Download className="w-4 h-4 mr-1" />
                      Generate {selectedPatientIds.size} letter
                      {selectedPatientIds.size === 1 ? "" : "s"}
                    </Button>
                  </TabsContent>
                </Tabs>
              </CardContent>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}
