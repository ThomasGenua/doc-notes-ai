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
import { AVAILABLE_TOKENS, mergeLetter } from "@/utils/letterMerge";
import {
  createLetterTemplate,
  deleteLetterTemplate,
  importLegacyLetterTemplates,
  loadLetterTemplates,
  updateLetterTemplate,
  LETTER_TEMPLATE_KINDS,
  type LetterTemplate,
  type LetterTemplateKind,
} from "@/lib/letterTemplates";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { useUiTranslation } from "@/hooks/useUiTranslation";
import type { Patient } from "@/types/medical";
import { useToast } from "@/hooks/use-toast";

/**
 * Examples, offered on request rather than seeded.
 *
 * The previous version wrote these into localStorage whenever the list came
 * back empty, which meant a clinician who deleted both starters got them back
 * the next time they opened the screen. Now they arrive only when someone asks
 * for them, and deleting one deletes it.
 */
const STARTER: Array<Pick<LetterTemplate, "name" | "subject" | "body"> & { kind?: LetterTemplateKind }> = [
  {
    name: "Recall — Annual Physical",
    subject: "Time for your annual physical, {{patient.firstName}}",
    body: "Dear {{patient.firstName}} {{patient.lastName}},\n\nOur records show you are due for your annual physical examination. Please call our office to schedule a visit at your convenience.\n\nSincerely,\n{{practice.name}}\n{{date.today}}",
  },
  {
    name: "Referral Cover Letter",
    subject: "Referral — {{patient.fullName}}",
    body: "Dear Colleague,\n\nI am referring {{patient.fullName}} (DOB {{patient.dob}}) for evaluation.\n\nThank you,\n{{practice.name}}",
    kind: "referral_letter",
  },
];

export function LetterTemplatesView() {
  const { user } = useAuth();
  const ui = useUiTranslation();
  const { toast } = useToast();
  const [templates, setTemplates] = useState<LetterTemplate[]>([]);
  const [patients, setPatients] = useState<Patient[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [draft, setDraft] = useState<LetterTemplate | null>(null);
  const [selectedPatientIds, setSelectedPatientIds] = useState<Set<string>>(
    new Set()
  );
  const [practiceName, setPracticeName] = useState("Our Practice");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!user) return;
    let cancelled = false;

    (async () => {
      // Drains the pre-migration browser copy before the first read, so a
      // clinician upgrading never sees an empty list while their letters are
      // still sitting in localStorage. It clears the key itself, and only once
      // the rows are in Postgres.
      await importLegacyLetterTemplates(user.id);

      const rows = await loadLetterTemplates();
      if (cancelled) return;

      setTemplates(rows);
      if (rows[0]) {
        setActiveId(rows[0].id);
        setDraft(rows[0]);
      }
      setLoading(false);
    })();

    return () => {
      cancelled = true;
    };
  }, [user]);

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

  const addNew = async () => {
    if (!user) return;
    const created = await createLetterTemplate(user.id, {
      name: "Untitled letter",
      subject: "",
      body: "",
    });
    if (!created) {
      toast({
        title: "Could not create template",
        description: "Nothing was saved. Check your connection and try again.",
        variant: "destructive",
      });
      return;
    }
    setTemplates([created, ...templates]);
    setActiveId(created.id);
    setDraft(created);
  };

  const addStarters = async () => {
    if (!user) return;
    const created: LetterTemplate[] = [];
    for (const s of STARTER) {
      const row = await createLetterTemplate(user.id, s);
      if (row) created.push(row);
    }
    if (created.length === 0) {
      toast({ title: "Could not add examples", variant: "destructive" });
      return;
    }
    setTemplates([...created, ...templates]);
    setActiveId(created[0].id);
    setDraft(created[0]);
  };

  const saveDraft = async () => {
    if (!draft) return;
    const kind = draft.kind === 'referral_letter' || draft.kind === 'work_note' ? draft.kind : 'correspondence';
    const ok = await updateLetterTemplate(draft.id, {
      name: draft.name,
      subject: draft.subject,
      body: draft.body,
      kind,
    });
    // The old version wrote to localStorage and said "Template saved"
    // unconditionally. Over a network that claim can be false, and a clinician
    // who believes it closes the tab on an unsaved letter.
    if (!ok) {
      toast({
        title: "Template not saved",
        description: "Your changes are still on screen. Try again.",
        variant: "destructive",
      });
      return;
    }
    setTemplates(
      templates.map((t) =>
        t.id === draft.id ? { ...draft, updatedAt: new Date().toISOString() } : t
      )
    );
    toast({ title: "Template saved" });
  };

  const removeTemplate = async (id: string) => {
    const ok = await deleteLetterTemplate(id);
    if (!ok) {
      toast({ title: "Could not delete template", variant: "destructive" });
      return;
    }
    const next = templates.filter((t) => t.id !== id);
    setTemplates(next);
    if (activeId === id) {
      setActiveId(next[0]?.id ?? null);
      setDraft(next[0] ?? null);
    }
  };

  const toggle = (id: string) => {
    setSelectedPatientIds((prev) => {
      const n = new Set(prev);
      if (n.has(id)) n.delete(id);
      else n.add(id);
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
                <div className="p-2 space-y-2">
                  <p className="text-xs text-muted-foreground">
                    {loading ? "Loading…" : "No templates yet."}
                  </p>
                  {!loading && (
                    <Button
                      size="sm"
                      variant="outline"
                      className="w-full"
                      onClick={addStarters}
                    >
                      Add example templates
                    </Button>
                  )}
                </div>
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
                      <Label htmlFor="template-kind">{ui('Where this template is offered')}</Label>
                      <select id="template-kind" className="mt-1 w-full rounded border bg-background p-2 text-sm" value={draft.kind === 'referral_letter' || draft.kind === 'work_note' ? draft.kind : 'correspondence'} onChange={(event) => setDraft({ ...draft, kind: event.target.value as LetterTemplateKind })}>
                        {LETTER_TEMPLATE_KINDS.map((kind) => (
                          <option key={kind} value={kind}>{kind === 'referral_letter' ? ui('Referral letter') : kind === 'work_note' ? ui('Work or school note') : ui('General correspondence')}</option>
                        ))}
                      </select>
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
