import { useMemo, useState } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Copy, FileText, Save, ClipboardCheck } from "lucide-react";
import { BH_NOTE_TEMPLATES, BhNoteTemplate, renderNoteBody } from "@/utils/behavioralNoteTemplates";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { useToast } from "@/hooks/use-toast";

interface Props {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  patientId?: string;
  patientName?: string;
  defaultCategory?: "bh" | "psych-consult" | "cocm";
  // When provided, "Apply" returns the split consult fields instead of saving
  onApplyConsultDraft?: (fields: { rec: string; med: string; plan: string }) => void;
  onSaved?: () => void;
}

export function BehavioralNoteTemplatePicker({
  open,
  onOpenChange,
  patientId,
  patientName,
  defaultCategory = "bh",
  onApplyConsultDraft,
  onSaved,
}: Props) {
  const { user } = useAuth();
  const { toast } = useToast();
  const [category, setCategory] = useState<"bh" | "psych-consult" | "cocm">(defaultCategory);
  const [selectedId, setSelectedId] = useState<string>(
    BH_NOTE_TEMPLATES.find((t) => t.category === defaultCategory)?.id || BH_NOTE_TEMPLATES[0].id,
  );
  const [body, setBody] = useState("");
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);

  const templates = useMemo(() => BH_NOTE_TEMPLATES.filter((t) => t.category === category), [category]);
  const selected: BhNoteTemplate | undefined = useMemo(
    () => BH_NOTE_TEMPLATES.find((t) => t.id === selectedId),
    [selectedId],
  );

  function loadTemplate(t: BhNoteTemplate) {
    setSelectedId(t.id);
    setBody(renderNoteBody(t));
    setDirty(false);
  }

  async function saveAsPatientNote() {
    if (!user || !patientId || !patientName || !selected) return;
    setSaving(true);
    const { error } = await supabase.from("patient_notes").insert({
      physician_id: user.id,
      patient_id: patientId,
      patient_name: patientName,
      chief_complaint: selected.chiefComplaint || selected.name,
      notes: body,
      diagnosis: null,
      treatment_plan: null,
    });
    setSaving(false);
    if (error) {
      toast({ title: "Save failed", description: error.message, variant: "destructive" });
      return;
    }
    toast({ title: "Note saved", description: `${selected.name} added to chart.` });
    onSaved?.();
    onOpenChange(false);
  }

  async function copyToClipboard() {
    await navigator.clipboard.writeText(body);
    toast({ title: "Copied to clipboard" });
  }

  function applyConsultDraft() {
    if (!selected || !onApplyConsultDraft) return;
    onApplyConsultDraft({
      rec: selected.consultRecommendation || selected.assessment,
      med: selected.consultMedication || "",
      plan: selected.consultFollowUp || selected.plan,
    });
    toast({ title: "Template inserted" });
    onOpenChange(false);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-4xl max-h-[92vh] overflow-hidden flex flex-col">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <FileText className="w-5 h-5 text-primary" />
            Behavioral Health Note Templates
          </DialogTitle>
          <DialogDescription>
            {patientName ? `Documenting for ${patientName}.` : "Preview and copy structured templates."}
          </DialogDescription>
        </DialogHeader>

        <Tabs value={category} onValueChange={(v) => setCategory(v as any)} className="flex-1 flex flex-col overflow-hidden">
          <TabsList className="flex flex-wrap h-auto justify-start">
            <TabsTrigger value="bh">Behavioral Health</TabsTrigger>
            <TabsTrigger value="psych-consult">Psych Consult</TabsTrigger>
            <TabsTrigger value="cocm">CoCM Registry</TabsTrigger>
          </TabsList>

          <TabsContent value={category} className="flex-1 grid md:grid-cols-[240px_1fr] gap-4 overflow-hidden mt-3">
            <ScrollArea className="border rounded-md p-2 max-h-[55vh]">
              <div className="space-y-1">
                {templates.map((t) => (
                  <button
                    key={t.id}
                    onClick={() => loadTemplate(t)}
                    className={`w-full text-left rounded-md px-3 py-2 text-sm hover:bg-accent transition-colors ${
                      selectedId === t.id ? "bg-accent" : ""
                    }`}
                  >
                    <div className="font-medium truncate">{t.name}</div>
                    <div className="text-xs text-muted-foreground line-clamp-2">{t.description}</div>
                  </button>
                ))}
              </div>
            </ScrollArea>

            <div className="flex flex-col overflow-hidden">
              {selected && (
                <div className="flex items-center gap-2 mb-2 flex-wrap">
                  <Badge variant="secondary">{selected.name}</Badge>
                  {selected.chiefComplaint && (
                    <span className="text-xs text-muted-foreground truncate">CC: {selected.chiefComplaint}</span>
                  )}
                </div>
              )}
              <Textarea
                value={body || (selected ? renderNoteBody(selected) : "")}
                onChange={(e) => {
                  setBody(e.target.value);
                  setDirty(true);
                }}
                className="flex-1 font-mono text-xs min-h-[45vh]"
                placeholder="Select a template on the left to preview and edit…"
              />
              {!dirty && selected && (
                <p className="text-xs text-muted-foreground mt-1">
                  Bracketed [placeholders] should be replaced before signing.
                </p>
              )}
            </div>
          </TabsContent>
        </Tabs>

        <DialogFooter className="flex-wrap gap-2">
          <Button variant="outline" onClick={copyToClipboard} disabled={!selected}>
            <Copy className="w-4 h-4 mr-2" /> Copy
          </Button>
          {onApplyConsultDraft && category === "psych-consult" && (
            <Button variant="outline" onClick={applyConsultDraft} disabled={!selected}>
              <ClipboardCheck className="w-4 h-4 mr-2" /> Insert into consult form
            </Button>
          )}
          {patientId && (
            <Button onClick={saveAsPatientNote} disabled={!selected || saving}>
              <Save className="w-4 h-4 mr-2" /> {saving ? "Saving…" : "Save to chart"}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default BehavioralNoteTemplatePicker;
