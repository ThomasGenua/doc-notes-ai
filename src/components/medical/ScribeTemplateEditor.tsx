import { ClinicTemplateLibrary } from './ClinicTemplateLibrary';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { useCallback, useEffect, useRef, useState } from "react";
import { useUnsavedWork } from '@/hooks/useUnsavedWork';
import { unsavedWork } from '@/lib/unsavedWork';
import { Copy, Download, FileText, Loader2, Plus, Archive, Star, Eye, LayoutTemplate, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger,
} from "@/components/ui/dialog";
import { supabase } from "@/integrations/supabase/client";
import { useToast } from "@/hooks/use-toast";
import { parseSections, type TemplateSection } from "@/lib/noteTemplate";
import { parseSectionsText, sectionsToText } from "@/lib/templateSections";
import { VISIT_PRESETS, presetSections } from '@/lib/visitPresets';
import { SPECIALTY_VISIT_PRESETS } from '@/lib/specialtyPresets';
import { exportTemplateJson, importTemplateJson, parseTemplateFromExample } from '@/lib/templateFromExample';

/**
 * Where a clinician actually shapes their own notes.
 *
 * The scribe could already SELECT a template, and the note prompt has been
 * driven by the chosen sections since 20260813100000 — but the only screen
 * that could create or change one sits outside the pilot, so a pilot clinician
 * could pick from templates they had no way to write. The choice was real and
 * the authorship was not.
 *
 * Deliberately small. TemplateManagementView is 497 lines and unreviewed;
 * promoting it would put an unverified screen in front of a clinician to solve
 * a problem that needs five verbs. This does those five and nothing else.
 *
 * THERE IS NO DELETE, and that is a design decision rather than an omission.
 * `patient_notes.template_name` records provenance as text and is deliberately
 * not a foreign key, so the database cannot answer "is this template in use?".
 * A hard delete is therefore unguardable: a clinician mid-draft on that
 * template would lose the structure they were writing into with no warning
 * possible. Archiving hides it from selection and leaves it intact, which
 * makes that case impossible instead of merely unlikely.
 */

export interface EditableTemplate {
  id: string;
  name: string;
  isDefault: boolean;
  sections: TemplateSection[];
  updatedAt?: string;
}

interface ScribeTemplateEditorProps {
  region?: import('@/lib/workspaceRegion').ResourceRegion;
  physicianId: string;
  /** Called after any change, so the caller can reload its own template list. */
  onChanged: () => void;
}

/** A new template starts from SOAP because that is what most notes still are. */
const STARTER: TemplateSection[] = [
  { heading: "Subjective" },
  { heading: "Objective" },
  { heading: "Assessment" },
  { heading: "Plan" },
];

export function ScribeTemplateEditor({ physicianId, onChanged, region }: ScribeTemplateEditorProps) {
  const ui = useUiTranslation();
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<EditableTemplate[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState<EditableTemplate | null>(null);
  const [name, setName] = useState("");
  const [text, setText] = useState("");
  const [presetId, setPresetId] = useState(VISIT_PRESETS[0].id);
  const [optionalHeadings, setOptionalHeadings] = useState<string[]>([]);
  const [exampleText, setExampleText] = useState("");
  const [exampleStatus, setExampleStatus] = useState<string | null>(null);
  const [importText, setImportText] = useState("");
  const [importError, setImportError] = useState<string | null>(null);
  const abandoned = useRef(false), settled = useRef<string | null>(null);
  const write = useRef<Promise<boolean> | null>(null);
  const editorKey = JSON.stringify([editing,name,text]);
  const allPresets = [...VISIT_PRESETS, ...SPECIALTY_VISIT_PRESETS];
  const preset = allPresets.find(p => p.id === presetId) ?? VISIT_PRESETS[0];

  const load = useCallback(async () => {
    setLoading(true);
    const { data, error } = await supabase
      .from("note_templates")
      .select("id, name, is_default, sections, updated_at")
      .eq("physician_id", physicianId)
      .is("archived_at", null);
    setLoading(false);
    if (error) {
      toast({ title: ui("Templates could not be loaded"), description: error.message, variant: "destructive" });
      return;
    }
    setRows(
      (data ?? [])
        .map((t) => ({
          id: t.id as string,
          name: t.name as string,
          isDefault: Boolean(t.is_default),
          updatedAt: t.updated_at,
          // parseSections validates the shape rather than trusting it. The
          // column has a CHECK constraint, but the generated type is Json[]
          // and casting past that would defeat the point of generating it.
          sections: parseSections(t.sections) ?? [],
        }))
        // Only templates with sections shape generation; the rest pre-fill the
        // editor and belong to a different screen.
        .filter((t) => t.sections.length > 0),
    );
  }, [physicianId, toast, ui]);

  useEffect(() => {
    if (open) void load();
  }, [open, load]);

  const startNew = () => {
    setEditing({ id: "", name: "", isDefault: false, sections: STARTER });
    setName("");
    setText(sectionsToText(STARTER));
  };

  const startEdit = (row: EditableTemplate) => {
    setEditing(row);
    setName(row.name);
    setText(sectionsToText(row.sections));
  };

  const duplicate = (row: EditableTemplate) => {
    setEditing({ id: "", name: "", isDefault: false, sections: row.sections });
    setName(`${row.name} (copy)`);
    setText(sectionsToText(row.sections));
  };

  const preview = parseSectionsText(text);

  const saveOnce = async (): Promise<boolean> => {
    if (abandoned.current) return false;
    const sections = preview;
    if (!name.trim()) {
      toast({ title: ui("Name the template"), description: ui("A template needs a name to be selectable."), variant: "destructive" });
      return false;
    }
    if (sections.length === 0) {
      toast({
        title: ui("Add at least one section"),
        description: ui("A template with no headings cannot shape a note."),
        variant: "destructive",
      });
      return false;
    }

    setSaving(true);
    const payload = { name: name.trim(), sections, physician_id: physicianId };
    if (editing?.id && !editing.updatedAt) { setSaving(false); return false; }
    const { data, error } = !editing?.id
      ? await supabase.from("note_templates").insert(payload).select('id').single()
      : await supabase.from("note_templates").update(payload).eq("id", editing.id).eq('updated_at', editing.updatedAt!).select('id').maybeSingle();
    if (abandoned.current) return false;
    setSaving(false);

    if (error || !data) {
      toast({ title: ui("Template not saved"), description: error?.message ?? ui('Draft changed in another tab'), variant: "destructive" });
      return false;
    }
    toast({ title: editing?.id ? "Template updated" : "Template created" });
    settled.current = editorKey; setEditing(null);
    await load();
    onChanged();
    return true;
  };
  const save = () => {
    if (write.current) return write.current;
    write.current = saveOnce().finally(()=>{write.current=null;}); return write.current;
  };
  useUnsavedWork(`scribe-template:${physicianId}`, {
    dirty:()=>!abandoned.current && open && !!editing && settled.current!==editorKey &&
      (!editing.id || name!==editing.name || text!==sectionsToText(editing.sections)),
    save,
    discard:async()=>{await write.current;settled.current=editorKey;setEditing(null);},
    abandon:()=>{abandoned.current=true;},
  });

  const archive = async (row: EditableTemplate) => {
    const { error } = await supabase
      .from("note_templates")
      .update({ archived_at: new Date().toISOString() })
      .eq("id", row.id);
    if (error) {
      toast({ title: ui("Template not archived"), description: error.message, variant: "destructive" });
      return;
    }
    // Notes already written with it keep their provenance: template_name is
    // stored on the note itself and nothing here touches it.
    toast({ title: ui("Template archived"), description: ui("Existing notes are unaffected.") });
    await load();
    onChanged();
  };

  const makeDefault = async (row: EditableTemplate) => {
    const { error: clearError } = await supabase
      .from("note_templates")
      .update({ is_default: false })
      .eq("physician_id", physicianId);
    if (clearError) {
      toast({ title: ui("Default not changed"), description: clearError.message, variant: "destructive" });
      return;
    }
    const { error } = await supabase.from("note_templates").update({ is_default: true }).eq("id", row.id);
    if (error) {
      toast({ title: ui("Default not changed"), description: error.message, variant: "destructive" });
      return;
    }
    toast({ title: ui("Default template set") });
    await load();
    onChanged();
  };

  return (
    <Dialog open={open} onOpenChange={next=>{if(next)setOpen(true);else void unsavedWork.request(()=>setOpen(false));}}>
      <DialogTrigger asChild>
        <Button type="button" variant="outline" size="sm" className="gap-1.5">
          <LayoutTemplate className="w-3.5 h-3.5" />{ui("Manage templates")}</Button>
      </DialogTrigger>
      <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{ui("Note templates")}</DialogTitle>
          <DialogDescription>{ui("Templates define requested note headings. Archiving hides a template; existing notes remain unchanged.")}</DialogDescription>
        </DialogHeader>

        {editing ? (
          <div className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="template-name">{ui("Name")}</Label>
              <Input disabled={saving}
                id="template-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={ui("e.g. Follow-up visit")}
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="template-sections">{ui("Sections")}</Label>
              <Textarea disabled={saving}
                id="template-sections"
                value={text}
                onChange={(e) => setText(e.target.value)}
                rows={7}
                className="font-mono text-sm"
                placeholder={ui("Subjective\nObjective :: include vitals\nAssessment\nPlan")}
              />
              <p className="text-xs text-muted-foreground">{ui("One heading per line. Add an instruction for the scribe after “::”. Move a line to reorder.")}</p>
            </div>

            <div className="rounded-md border border-border bg-muted/40 p-3 space-y-1.5">
              <p className="flex items-center gap-1.5 text-xs font-medium">
                <Eye className="w-3.5 h-3.5" />{ui('Preview — {count} sections', { count: preview.length })}
              </p>
              {preview.length === 0 ? (
                <p className="text-xs text-muted-foreground">{ui("Nothing yet. A template with no headings cannot shape a note.")}</p>
              ) : (
                <ol className="text-xs text-muted-foreground space-y-1">
                  {preview.map((s, i) => (
                    <li key={`${s.heading}-${i}`}>
                      <span className="text-foreground font-medium">{s.heading}</span>
                      {s.instruction ? ` — ${s.instruction}` : ""}
                    </li>
                  ))}
                </ol>
              )}
            </div>

            <div className="flex gap-2">
              <Button type="button" onClick={() => void save()} disabled={saving}>
                {saving ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : null}
                {ui(editing.id ? "Save template" : "Create template")}
              </Button>
              <Button type="button" variant="ghost" onClick={() => void unsavedWork.request(() => setEditing(null))}>{ui("Cancel")}</Button>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            <Button type="button" size="sm" onClick={startNew} className="gap-1.5">
              <Plus className="w-4 h-4" />{ui("New template")}</Button>
            <ClinicTemplateLibrary region={region} usualTemplates={rows} key={physicianId} physicianId={physicianId} onAdopted={() => { void load(); onChanged(); }} />
            <fieldset className="rounded-md border p-3 space-y-3">
              <legend className="text-sm font-medium">{ui('Start from a visit preset')}</legend>
              <label className="block text-sm" htmlFor="visit-preset">{ui('Visit type')}</label>
              <select id="visit-preset" className="w-full rounded border bg-background p-2" value={presetId}
                onChange={event => { setPresetId(event.target.value); setOptionalHeadings([]); }}>
                <optgroup label={ui('Core visit presets')}>
                  {VISIT_PRESETS.map(p => <option key={p.id} value={p.id}>{ui(p.name)}</option>)}
                </optgroup>
                <optgroup label={ui('Specialty presets')}>
                  {SPECIALTY_VISIT_PRESETS.map(p => <option key={p.id} value={p.id}>{ui(p.name)}</option>)}
                </optgroup>
              </select>
              <p className="text-xs text-muted-foreground">{ui(preset.description)}</p>
              <p className="text-xs">{preset.sections.map(s => ui(s.heading)).join(' · ')}</p>
              {preset.optionalSections.map(s => <label key={s.heading} className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={optionalHeadings.includes(s.heading)} onChange={event =>
                  setOptionalHeadings(previous => event.target.checked ? [...previous, s.heading] : previous.filter(h => h !== s.heading))} />
                {ui(s.heading)} ({ui('optional')})
              </label>)}
              <details className="text-xs"><summary>{ui('Preview fictional example')}</summary>
                <p className="whitespace-pre-wrap mt-2">{preset.example}</p>
              </details>
              <p className="text-xs text-muted-foreground">{ui('Documentation structure only, not a care protocol. Examples are never inserted into patient notes. Review and save your template before use.')}</p>
              <Button type="button" variant="outline" onClick={() => {
                const sections = presetSections(preset, optionalHeadings);
                setEditing({ id: '', name: preset.name, isDefault: false, sections });
                setName(preset.name); setText(sectionsToText(sections));
              }}>{ui('Customize this preset')}</Button>
            </fieldset>

            <details className="rounded-md border p-3 space-y-2">
              <summary className="cursor-pointer flex items-center gap-1.5 text-sm font-medium">
                <FileText className="w-4 h-4 text-primary" />{ui('Build from an example note')}
              </summary>
              <p className="text-xs text-muted-foreground pt-1">
                {ui('Paste a de-identified example note or letter. Only its section headings are kept; all clinical body text is discarded so no patient findings enter the template.')}
              </p>
              <Textarea
                rows={4}
                value={exampleText}
                onChange={(e) => { setExampleText(e.target.value); setExampleStatus(null); }}
                placeholder={ui('Paste headings and sample structure (never real patient identifiers)…')}
                aria-label={ui('Example note text')}
              />
              {exampleStatus && <p role="status" className="text-xs text-muted-foreground">{exampleStatus}</p>}
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={!exampleText.trim()}
                onClick={() => {
                  const extracted = parseTemplateFromExample(exampleText);
                  if (extracted.sections.length === 0) {
                    setExampleStatus(extracted.warnings[0] ?? ui('No section headings were detected.'));
                    return;
                  }
                  setEditing({ id: '', name: '', isDefault: false, sections: extracted.sections });
                  setName('');
                  setText(sectionsToText(extracted.sections));
                  setExampleText('');
                  setExampleStatus(null);
                  toast({
                    title: ui('Template structure extracted'),
                    description: ui('Extracted {count} headings and discarded all body text. Review and name your template before saving.', { count: extracted.sections.length }),
                  });
                }}
              >
                {ui('Extract headings into template')}
              </Button>
            </details>

            <details className="rounded-md border p-3 space-y-2">
              <summary className="cursor-pointer flex items-center gap-1.5 text-sm font-medium">
                <Upload className="w-4 h-4 text-primary" />{ui('Import shared template JSON')}
              </summary>
              <Textarea
                rows={3}
                value={importText}
                onChange={(e) => { setImportText(e.target.value); setImportError(null); }}
                placeholder={ui('Paste exported GPTDoc template JSON…')}
                aria-label={ui('Template JSON')}
              />
              {importError && <p role="alert" className="text-xs text-destructive">{importError}</p>}
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={!importText.trim()}
                onClick={() => {
                  const imported = importTemplateJson(importText);
                  if ('error' in imported) {
                    setImportError(imported.error);
                    return;
                  }
                  setEditing({ id: '', name: imported.name, isDefault: false, sections: imported.sections });
                  setName(imported.name);
                  setText(sectionsToText(imported.sections));
                  setImportText('');
                  setImportError(null);
                }}
              >
                {ui('Load template JSON for review')}
              </Button>
            </details>

            {loading ? (
              <p className="text-sm text-muted-foreground">{ui("Loading…")}</p>
            ) : rows.length === 0 ? (
              <p className="text-sm text-muted-foreground">{ui("No templates yet. The scribe uses SOAP until you create one.")}</p>
            ) : (
              <ul className="space-y-2">
                {rows.map((row) => (
                  <li key={row.id} className="rounded-md border border-border p-3 space-y-2">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-sm font-medium">{row.name}</span>
                      {row.isDefault && <Badge variant="secondary">{ui("Default")}</Badge>}
                      <span className="text-xs text-muted-foreground">
                        {row.sections.map((s) => s.heading).join(" · ")}
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <Button type="button" size="sm" variant="outline" onClick={() => startEdit(row)}>{ui("Edit")}</Button>
                      <Button type="button" size="sm" variant="outline" className="gap-1.5" onClick={() => duplicate(row)}>
                        <Copy className="w-3.5 h-3.5" />{ui("Duplicate")}</Button>
                      <Button type="button" size="sm" variant="outline" className="gap-1.5" onClick={() => {
                        const json = exportTemplateJson(row.name, row.sections);
                        const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
                        const url = URL.createObjectURL(blob);
                        const link = document.createElement('a');
                        link.href = url;
                        link.download = `${row.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'template'}.gptdoc-template.json`;
                        link.click();
                        setTimeout(() => URL.revokeObjectURL(url), 1000);
                      }}>
                        <Download className="w-3.5 h-3.5" />{ui("Export JSON")}</Button>
                      {!row.isDefault && (
                        <Button type="button" size="sm" variant="outline" className="gap-1.5" onClick={() => makeDefault(row)}>
                          <Star className="w-3.5 h-3.5" />{ui("Make default")}</Button>
                      )}
                      <Button type="button" size="sm" variant="ghost" className="gap-1.5" onClick={() => archive(row)}>
                        <Archive className="w-3.5 h-3.5" />{ui("Archive")}</Button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
