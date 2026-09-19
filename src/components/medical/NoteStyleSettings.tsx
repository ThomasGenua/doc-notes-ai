import { useUiTranslation } from '@/hooks/useUiTranslation';
import { useEffect, useMemo, useState } from "react";
import { repeatedStyleSuggestions, type StyleObservation } from '@/lib/reviewBurden';
import { ArrowDown, ArrowUp, Loader2, PenLine, RotateCcw, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { supabase } from "@/integrations/supabase/client";
import { diffLines, diffStat } from "@/lib/diff";
import { extractSoapNote, gatewayErrorMessage } from "@/lib/scribe";
import {
  NOTE_FORMATS,
  NOTE_FORMAT_LABELS,
  NOTE_LENGTHS,
  NOTE_LENGTH_LABELS,
  NOTE_ORGANIZATIONS,
  NOTE_ORGANIZATION_LABELS,
  applySectionOrder,
  noteStyleRequestFields,
  type NoteFormat,
  type NoteLength,
  type NoteOrganization,
  type NoteStyle,
} from "@/lib/noteStyle";
import { STYLE_PREVIEW_CAPTION } from "@/lib/noteStyleFixture";
import type { TemplateSection } from "@/lib/noteTemplate";

/**
 * How this clinician's notes are written, previewed before it is saved.
 *
 * Everything here is presentation. What the note has to contain does not change
 * with the setting, which is enforced where it can be — the preservation clause
 * travels with every style instruction, in server/src/ai/style.ts — and
 * measured where it cannot, by `npm run eval:style`.
 *
 * The preview is the reason this is a dialog rather than three more controls in
 * ScribeSettings. "Brief" and "bullets" describe a difference nobody can
 * picture, and the alternative to seeing it here is finding out on a real
 * patient with a signed note already in the chart. Both sides of the diff are
 * generated from one fixed invented encounter, with no patient id, so the
 * difference on screen is the setting and nothing else.
 *
 * Changes apply to drafts only. A signed note is not re-rendered by a style
 * change and never could be — the signature covers the text that was signed.
 */

interface NoteStyleSettingsProps {
  physicianId?: string;
  style: NoteStyle;
  /**
   * The shape in force, **before** the stored order is applied: the selected
   * template's sections, or a built-in one.
   *
   * Unordered on purpose. This panel is where the order is edited, so it has to
   * be able to render the shape without one — otherwise clearing the order
   * would redisplay the order that was just cleared.
   */
  sections: readonly TemplateSection[];
  /** Set when a note template is selected — it owns the shape, not this panel. */
  templateName?: string | null;
  noteLanguage?: string | null;
  onSave: (patch: Partial<NoteStyle>) => Promise<{ error: { message?: string } | null }>;
  disabled?: boolean;
}

/**
 * Identifies a generated preview, so the same request is not sent twice.
 *
 * The language is part of the key. The cache outlives a close and reopen, and a
 * clinician who changed the note language in between would otherwise be shown a
 * cached preview in the previous one.
 */
function previewKey(
  style: NoteStyle,
  sections: readonly TemplateSection[],
  noteLanguage: string | null,
): string {
  return JSON.stringify([
    style.length,
    style.format,
    noteLanguage,
    sections.map((s) => s.heading),
  ]);
}

export function NoteStyleSettings({
  physicianId,
  style,
  sections,
  templateName = null,
  noteLanguage = null,
  onSave,
  disabled = false,
}: NoteStyleSettingsProps) {
  const ui = useUiTranslation();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<NoteStyle>(style);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [observations, setObservations] = useState<{ owner: string; rows: StyleObservation[]; error: boolean } | null>(null);
  const [undo, setUndo] = useState<{ owner: string | undefined; before: NoteStyle; after: NoteStyle } | null>(null);
  useEffect(() => {
    let cancelled = false;
    setObservations(null);
    if (!open || !physicianId) return;
    void (async () => {
      try {
        const { data, error } = await supabase.from('pilot_metric_events')
          .select('note_id,format_change,length_change').eq('physician_id', physicianId)
          .eq('event', 'note_approved').order('created_at', { ascending: false }).limit(20);
        if (!cancelled) setObservations({ owner: physicianId, rows: (data ?? []) as StyleObservation[], error: Boolean(error) });
      } catch { if (!cancelled) setObservations({ owner: physicianId, rows: [], error: true }); }
    })();
    return () => { cancelled = true; };
  }, [open, physicianId]);
  const suggestions = observations?.owner === physicianId && !observations?.error
    ? repeatedStyleSuggestions(observations?.rows ?? []) : [];

  const [busy, setBusy] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  // Keyed, so switching back to a style already previewed is instant and does
  // not spend another gateway call on an answer that is already on screen.
  const [notes, setNotes] = useState<Record<string, string>>({});

  const openWith = (next: boolean) => {
    if (next) {
      setDraft(style);
      setSaveError(null);
      setPreviewError(null);
    }
    setOpen(next);
  };

  /**
   * The shape as each side of the preview would ask for it.
   *
   * Organization only selects a built-in shape, so it has no effect while a
   * template is selected — the template is the shape. Said out loud in the
   * panel rather than left for a clinician to infer from an unchanged preview.
   */
  const savedSections = useMemo(
    () => applySectionOrder(sections, style.sectionOrder),
    [sections, style.sectionOrder],
  );
  const draftSections = useMemo(
    () => applySectionOrder(sections, draft.sectionOrder),
    [sections, draft.sectionOrder],
  );

  const savedKey = previewKey(style, savedSections, noteLanguage);
  const draftKey = previewKey(draft, draftSections, noteLanguage);
  const savedNote = notes[savedKey] ?? null;
  const draftNote = notes[draftKey] ?? null;
  const identical = savedKey === draftKey;

  const generate = async (
    forStyle: NoteStyle,
    forSections: readonly TemplateSection[],
  ): Promise<string> => {
    // A function of its own, not `voice-to-note` with the patient left out.
    // That shape is what skipped the recorded-consent check, and the server
    // now refuses it. The transcript is the server's; there is no field here
    // one could arrive in, which is what makes the exemption safe rather than
    // asserted. No `aiConsent` either — nothing about a patient is being sent.
    const { data, error } = await supabase.functions.invoke("note-style-preview", {
      body: {
        sections: forSections.map((s) => ({ heading: s.heading, instruction: s.instruction })),
        noteLanguage,
        ...noteStyleRequestFields(forStyle),
      },
    });
    if (error) throw error;
    const text = extractSoapNote(data);
    if (!text) throw new Error("The service returned nothing to show.");
    return text;
  };

  const handlePreview = async () => {
    setBusy(true);
    setPreviewError(null);
    try {
      const wanted: Array<[string, NoteStyle, readonly TemplateSection[]]> = [
        [draftKey, draft, draftSections],
      ];
      if (!identical && savedNote === null) wanted.push([savedKey, style, savedSections]);

      const generated = await Promise.all(
        wanted
          .filter(([key]) => notes[key] === undefined)
          .map(async ([key, s, sec]) => [key, await generate(s, sec)] as const),
      );
      if (generated.length > 0) {
        setNotes((prev) => ({ ...prev, ...Object.fromEntries(generated) }));
      }
    } catch (e) {
      setPreviewError(gatewayErrorMessage(e, "Could not generate a preview."));
    } finally {
      setBusy(false);
    }
  };

  const handleSave = async () => {
    setSaving(true);
    setSaveError(null);
    const { error } = await onSave(draft);
    setSaving(false);
    if (error) {
      setSaveError(error.message || "Could not save your note style.");
      return;
    }
    setUndo({ owner: physicianId, before: { ...style, sectionOrder: [...style.sectionOrder] }, after: draft });
    setOpen(false);
  };

  const move = (index: number, by: -1 | 1) => {
    const headings = draftSections.map((s) => s.heading);
    const target = index + by;
    if (target < 0 || target >= headings.length) return;
    const next = [...headings];
    [next[index], next[target]] = [next[target]!, next[index]!];
    setDraft((prev) => ({ ...prev, sectionOrder: next }));
  };

  const ops = !identical && savedNote && draftNote ? diffLines(savedNote, draftNote) : [];
  const { added, removed } = diffStat(ops);

  return (
    <Dialog open={open} onOpenChange={openWith}>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm" className="gap-2" disabled={disabled}>
          <PenLine className="w-3.5 h-3.5" />{ui("Note style")}</Button>
      </DialogTrigger>

      <DialogContent className="max-w-4xl max-h-[85vh] overflow-hidden flex flex-col">
        <DialogHeader>
          <DialogTitle>{ui("How your notes are written")}</DialogTitle>
          <DialogDescription>{ui("Style affects drafts only. Documented findings, doses, allergies, negatives and uncertainty must remain, even when a brief note runs long.")}</DialogDescription>
        </DialogHeader>

        {observations?.owner === physicianId && observations?.error && <p role="status" className="text-xs">{ui('Edit-pattern suggestions could not be loaded. Your saved style is unchanged.')}</p>}
        {suggestions.length > 0 && <div className="border rounded p-3 text-sm space-y-2">
          <p className="font-medium">{ui('Patterns in your recent signed notes')}</p>
          <p className="text-xs">{ui('These are formatting signals, not clinical recommendations. Nothing changes automatically. Choose a draft setting, preview it below, then save if it fits.')}</p>
          {suggestions.map(s => <div key={s.kind} className="flex flex-wrap gap-2 items-center">
            <span>{ui('{count} notes changed toward {style}', { count: s.count, style: ui(s.kind) })}</span>
            <Button variant="outline" size="sm" onClick={() => setDraft(previous => s.kind === 'bullets' || s.kind === 'prose'
              ? { ...previous, format: s.kind } : { ...previous, length: s.kind === 'shorter' ? 'brief' : 'detailed' })}>{ui('Try in draft settings')}</Button>
          </div>)}
        </div>}
        {undo && undo.owner === physicianId && JSON.stringify(style) === JSON.stringify(undo.after) && <Button variant="outline" disabled={saving} onClick={async () => {
          setSaving(true);
          try {
            const { error } = await onSave(undo.before);
            if (error) setSaveError(error.message ?? ui('Could not restore your style.'));
            else { setDraft(undo.before); setUndo(null); setSaveError(null); }
          } catch { setSaveError(ui('Could not restore your style.')); }
          finally { setSaving(false); }
        }}>{ui('Undo last style change')}</Button>}

        <div className="grid gap-5 overflow-y-auto md:grid-cols-2">
          <div className="space-y-5">
            <ChoiceGroup
              id="note-style-length"
              label={ui("Length")}
              value={draft.length}
              values={NOTE_LENGTHS}
              labels={NOTE_LENGTH_LABELS}
              onChange={(length: NoteLength) => setDraft((p) => ({ ...p, length }))}
            />

            <ChoiceGroup
              id="note-style-format"
              label={ui("Bullets or prose")}
              value={draft.format}
              values={NOTE_FORMATS}
              labels={NOTE_FORMAT_LABELS}
              onChange={(format: NoteFormat) => setDraft((p) => ({ ...p, format }))}
            />

            <div className="space-y-2">
              <ChoiceGroup
                id="note-style-organization"
                label={ui("Organisation")}
                value={draft.organization}
                values={NOTE_ORGANIZATIONS}
                labels={NOTE_ORGANIZATION_LABELS}
                disabled={Boolean(templateName)}
                onChange={(organization: NoteOrganization) =>
                  setDraft((p) => ({ ...p, organization }))
                }
              />
              {templateName && (
                <p className="text-xs text-muted-foreground">
                  {ui('Template “{name}” defines its own sections. This setting applies only without a template.', { name: templateName })}
                </p>
              )}
            </div>

            <div className="space-y-2">
              <Label className="text-xs">{ui("Section order")}</Label>
              <ul className="space-y-1">
                {draftSections.map((section, index) => (
                  <li
                    key={section.heading}
                    className="flex items-center gap-2 rounded-md border border-border px-2 py-1"
                  >
                    <span className="flex-1 truncate text-sm">{section.heading}</span>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-7 w-7"
                      aria-label={ui('Move {name} up', { name: section.heading })}
                      disabled={index === 0}
                      onClick={() => move(index, -1)}
                    >
                      <ArrowUp className="h-3.5 w-3.5" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-7 w-7"
                      aria-label={ui('Move {name} down', { name: section.heading })}
                      disabled={index === draftSections.length - 1}
                      onClick={() => move(index, 1)}
                    >
                      <ArrowDown className="h-3.5 w-3.5" />
                    </Button>
                  </li>
                ))}
              </ul>
              {draft.sectionOrder.length > 0 && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="gap-1.5 text-xs"
                  onClick={() => setDraft((p) => ({ ...p, sectionOrder: [] }))}
                >
                  <RotateCcw className="h-3 w-3" />{ui("Use the order this shape defines")}</Button>
              )}
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <Label className="text-xs">{ui("Preview")}</Label>
              {ops.length > 0 && (
                <span className="text-xs text-muted-foreground">
                  <span className="text-success">+{added}</span>{" "}
                  <span className="text-destructive">-{removed}</span> {ui("lines")}</span>
              )}
            </div>
            <p className="text-[11px] text-muted-foreground">{ui(STYLE_PREVIEW_CAPTION)}</p>

            <Button
              variant="medical"
              size="sm"
              className="gap-2"
              onClick={handlePreview}
              disabled={busy}
            >
              {busy ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Sparkles className="h-3.5 w-3.5" />
              )}
              {ui(identical ? "Show the sample note" : "Compare with your current style")}
            </Button>

            {previewError && <p className="text-sm text-destructive">{ui(previewError)}</p>}

            {!identical && savedNote && draftNote ? (
              <pre className="max-h-[45vh] overflow-auto rounded-lg bg-muted p-3 text-xs font-mono leading-relaxed">
                {ops.map((op, i) => (
                  <div
                    key={i}
                    className={cn(
                      "whitespace-pre-wrap",
                      op.type === "add" && "bg-success/15 text-success-foreground",
                      op.type === "del" && "bg-destructive/15 line-through opacity-70",
                    )}
                  >
                    {op.type === "add" ? "+ " : op.type === "del" ? "- " : "  "}
                    {op.text}
                  </div>
                ))}
              </pre>
            ) : draftNote ? (
              <pre className="max-h-[45vh] overflow-auto whitespace-pre-wrap rounded-lg bg-muted p-3 text-xs font-mono leading-relaxed">
                {draftNote}
              </pre>
            ) : (
              <p className="text-xs text-muted-foreground">{ui("Nothing generated yet. Preview uses a fictional encounter and the configured model.")}</p>
            )}
          </div>
        </div>

        {saveError && <p className="text-sm text-destructive">{ui(saveError)}</p>}

        <DialogFooter>
          <Button variant="outline" onClick={() => openWith(false)}>{ui("Cancel")}</Button>
          <Button variant="medical" onClick={handleSave} disabled={saving}>
            {saving && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}{ui("Save note style")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

interface ChoiceGroupProps<T extends string> {
  id: string;
  label: string;
  value: T;
  values: readonly T[];
  labels: Record<T, { label: string; hint: string }>;
  disabled?: boolean;
  onChange: (value: T) => void;
}

/**
 * Radios rather than a select, because the hint under each option is the part
 * that makes the choice meaningful and a select hides all but one of them.
 */
function ChoiceGroup<T extends string>({
  id,
  label,
  value,
  values,
  labels,
  disabled = false,
  onChange,
}: ChoiceGroupProps<T>) {
  const ui = useUiTranslation();
  return (
    <div className="space-y-1.5">
      <Label className="text-xs">{label}</Label>
      <RadioGroup
        value={value}
        onValueChange={(next) => onChange(next as T)}
        disabled={disabled}
        className="gap-2"
      >
        {values.map((option) => (
          <div key={option} className="flex items-start gap-2">
            <RadioGroupItem value={option} id={`${id}-${option}`} className="mt-0.5" />
            <Label htmlFor={`${id}-${option}`} className="cursor-pointer font-normal leading-tight">
              <span className="text-sm">{ui(labels[option].label)}</span>
              {option === "standard" || option === "mixed" ? (
                <Badge variant="secondary" className="ml-2 font-normal">
                  {ui('default')}
                </Badge>
              ) : null}
              <span className="block text-xs text-muted-foreground">{ui(labels[option].hint)}</span>
            </Label>
          </div>
        ))}
      </RadioGroup>
    </div>
  );
}
