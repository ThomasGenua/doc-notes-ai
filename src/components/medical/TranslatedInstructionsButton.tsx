import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { useDemoMode, DEMO_USER } from "@/hooks/useDemoMode";
import { useToast } from "@/hooks/use-toast";
import { Languages, Loader2, Send, Trash2, RefreshCw } from "lucide-react";

const LANGUAGES = [
  { value: "es", label: "Spanish" },
  { value: "fr", label: "French" },
  { value: "zh", label: "Chinese (Simplified)" },
  { value: "vi", label: "Vietnamese" },
  { value: "tl", label: "Tagalog" },
  { value: "ar", label: "Arabic" },
  { value: "pt", label: "Portuguese" },
  { value: "hi", label: "Hindi" },
];

interface InstructionRow {
  id: string;
  title: string;
  source_text: string;
  language: string;
  translated_text: string | null;
  status: string;
  error: string | null;
  released_to_patient: boolean;
}

interface TranslatedInstructionsButtonProps {
  noteId?: string | null;
  patientId: string;
  patientName: string;
  defaultText?: string;
}

export function TranslatedInstructionsButton({
  noteId,
  patientId,
  patientName,
  defaultText,
}: TranslatedInstructionsButtonProps) {
  const { user } = useAuth();
  const { isDemoMode } = useDemoMode();
  const effectiveUser = isDemoMode ? DEMO_USER : user;
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<InstructionRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [sourceText, setSourceText] = useState(defaultText || "");
  const [language, setLanguage] = useState("es");
  const [working, setWorking] = useState<string | null>(null);

  // useCallback so the effect depends on the function itself rather than on a
  // hand-maintained list: this one closes over patientId and noteId, and an
  // effect keyed only on `open` would keep re-reading the chart it was first
  // rendered for.
  const fetchRows = useCallback(async () => {
    if (!effectiveUser || !patientId) return;
    setLoading(true);
    let query = supabase
      .from("patient_instructions")
      .select("id, title, source_text, language, translated_text, status, error, released_to_patient")
      .eq("patient_id", patientId)
      .order("created_at", { ascending: false });
    if (noteId) query = query.eq("note_id", noteId);
    const { data, error } = await query;
    if (error) {
      toast({ title: "Could not load instructions", description: error.message, variant: "destructive" });
    }
    setRows(data || []);
    setLoading(false);
  }, [effectiveUser, patientId, noteId, toast]);

  useEffect(() => {
    if (open) void fetchRows();
  }, [open, fetchRows]);

  async function translate() {
    if (!effectiveUser || !sourceText.trim() || !patientId) return;
    setWorking("new");
    const { data, error } = await supabase
      .from("patient_instructions")
      .insert({
        physician_id: effectiveUser.id,
        patient_id: patientId,
        note_id: noteId || null,
        title: `Instructions — ${patientName}`,
        source_text: sourceText.trim(),
        language,
        status: "pending_translation",
      })
      .select("id")
      .single();
    if (error || !data) {
      setWorking(null);
      toast({ title: "Could not save instructions", description: error?.message, variant: "destructive" });
      return;
    }
    const fn = await supabase.functions.invoke("translate-instructions", {
      body: { instruction_id: data.id },
    });
    setWorking(null);
    if (fn.error) {
      toast({
        title: "Translation failed",
        description: fn.error.message,
        variant: "destructive",
      });
    } else {
      toast({ title: "Translation ready", description: "Release it to the patient when you've reviewed it." });
    }
    setSourceText("");
    fetchRows();
  }

  async function retry(row: InstructionRow) {
    setWorking(row.id);
    const fn = await supabase.functions.invoke("translate-instructions", {
      body: { instruction_id: row.id },
    });
    setWorking(null);
    if (fn.error) {
      toast({ title: "Translation failed", description: fn.error.message, variant: "destructive" });
    } else {
      toast({ title: "Translation ready" });
    }
    fetchRows();
  }

  async function toggleRelease(row: InstructionRow, released: boolean) {
    const prev = rows;
    setRows((rs) => rs.map((r) => (r.id === row.id ? { ...r, released_to_patient: released } : r)));
    const { error } = await supabase
      .from("patient_instructions")
      .update({ released_to_patient: released, released_at: released ? new Date().toISOString() : null })
      .eq("id", row.id);
    if (error) {
      setRows(prev);
      toast({ title: "Could not update release", description: error.message, variant: "destructive" });
      return;
    }
    toast({ title: released ? "Released to the patient portal" : "Removed from the patient portal" });
  }

  async function remove(row: InstructionRow) {
    setRows((rs) => rs.filter((r) => r.id !== row.id));
    const { error } = await supabase.from("patient_instructions").delete().eq("id", row.id);
    if (error) {
      toast({ title: "Could not delete", description: error.message, variant: "destructive" });
      fetchRows();
    }
  }

  return (
    <>
      <Button variant="outline" className="min-h-11" onClick={() => setOpen(true)}>
        <Languages className="w-4 h-4 mr-2" />
        Translate
      </Button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-xl max-h-[85vh] overflow-auto">
          <DialogHeader>
            <DialogTitle>Patient instructions — {patientName}</DialogTitle>
            <DialogDescription>
              Translate plain-language instructions, review them, then release to the patient's portal. Only
              released translations appear to the patient.
            </DialogDescription>
          </DialogHeader>

          {loading ? (
            <div className="flex justify-center py-8">
              <Loader2 className="w-5 h-5 animate-spin text-primary" />
            </div>
          ) : (
            <>
              <div className="space-y-3">
                {rows.length > 0 &&
                  rows.map((row) => (
                    <div key={row.id} className="rounded-lg border p-3 space-y-2">
                      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                        <span className="font-medium text-foreground">
                          {LANGUAGES.find((l) => l.value === row.language)?.label || row.language}
                        </span>
                        <span className="capitalize">{row.status.replace("_", " ")}</span>
                        <span className="ml-auto flex items-center gap-1">
                          <Checkbox
                            id={`release-${row.id}`}
                            checked={row.released_to_patient}
                            disabled={!row.translated_text}
                            onCheckedChange={(v) => toggleRelease(row, !!v)}
                          />
                          <label htmlFor={`release-${row.id}`} className="cursor-pointer">
                            Released
                          </label>
                        </span>
                      </div>
                      <p className="text-sm whitespace-pre-wrap">{row.source_text}</p>
                      {row.translated_text ? (
                        <p className="text-sm whitespace-pre-wrap border-l-2 border-primary/40 pl-3">
                          {row.translated_text}
                        </p>
                      ) : row.error ? (
                        <p className="text-sm text-destructive">{row.error}</p>
                      ) : (
                        <p className="text-sm text-muted-foreground">Translation pending…</p>
                      )}
                      <div className="flex gap-2">
                        {!row.translated_text && (
                          <Button size="sm" variant="outline" className="min-h-9" disabled={!!working} onClick={() => retry(row)}>
                            {working === row.id ? <Loader2 className="w-4 h-4 mr-1 animate-spin" /> : <RefreshCw className="w-4 h-4 mr-1" />}
                            Retry
                          </Button>
                        )}
                        <Button
                          size="sm"
                          variant="ghost"
                          className="min-h-9 text-muted-foreground hover:text-destructive"
                          disabled={!!working}
                          onClick={() => remove(row)}
                        >
                          <Trash2 className="w-4 h-4 mr-1" />
                          Delete
                        </Button>
                      </div>
                    </div>
                  ))}
              </div>

              <div className="space-y-2 border-t pt-3">
                <Label htmlFor="instr-source">New instructions (English)</Label>
                <Textarea
                  id="instr-source"
                  placeholder="Plain-language instructions for the patient…"
                  value={sourceText}
                  onChange={(e) => setSourceText(e.target.value)}
                  className="min-h-20"
                />
                <div className="flex flex-col sm:flex-row gap-2 sm:items-end">
                  <div className="space-y-1">
                    <Label htmlFor="instr-language">Language</Label>
                    <select
                      id="instr-language"
                      value={language}
                      onChange={(e) => setLanguage(e.target.value)}
                      className="min-h-11 rounded-md border border-input bg-background px-3 text-sm"
                    >
                      {LANGUAGES.map((l) => (
                        <option key={l.value} value={l.value}>
                          {l.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <Button
                    className="min-h-11 sm:ml-auto"
                    disabled={!sourceText.trim() || !!working}
                    onClick={translate}
                  >
                    {working === "new" ? (
                      <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                    ) : (
                      <Send className="w-4 h-4 mr-2" />
                    )}
                    Translate
                  </Button>
                </div>
              </div>
            </>
          )}
          <DialogFooter>
            <Button variant="outline" className="min-h-11" onClick={() => setOpen(false)}>
              Done
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
