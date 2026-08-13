import { useState, useEffect } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Plus, Edit2, Trash2, FileText, Star, StarOff, ArrowDown, ArrowUp, Sparkles, X } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { NoteTemplate } from "@/types/medical";
import {
  MAX_SECTIONS, SECTION_ROLES, parseSections, sectionsToJson, validateSections,
  type SectionRole, type TemplateSection,
} from "@/lib/noteTemplate";
import { toast } from "sonner";
import { TableSkeleton } from "@/components/TableSkeleton";

const templateTypes = [
  { value: 'general', label: 'General' },
  { value: 'annual-physical', label: 'Annual Physical' },
  { value: 'acute-visit', label: 'Acute Visit' },
  { value: 'follow-up', label: 'Follow-up' },
  { value: 'telehealth', label: 'Telehealth' },
];

export function TemplateManagementView() {
  const { user } = useAuth();
  const [templates, setTemplates] = useState<NoteTemplate[]>([]);
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingTemplate, setEditingTemplate] = useState<NoteTemplate | null>(null);
  const [formData, setFormData] = useState({
    name: "",
    templateType: "general" as NoteTemplate['templateType'],
    subjective: "",
    objective: "",
    assessment: "",
    plan: "",
  });
  /**
   * The headings this template asks the scribe for.
   *
   * Empty means a fill-in template — the four boxes above are boilerplate the
   * editor pastes in, which is all a template could do before. Adding a section
   * here is what makes the template reach the model.
   */
  const [sections, setSections] = useState<TemplateSection[]>([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (user) fetchTemplates();
  }, [user]);

  const fetchTemplates = async () => {
    if (!user) return;
    setLoading(true);

    const { data, error } = await supabase
      .from('note_templates')
      .select('*')
      .eq('physician_id', user.id)
      .order('name');

    if (error) {
      console.error('Error fetching templates:', error);
    } else if (data) {
      setTemplates(data.map(t => ({
        id: t.id,
        name: t.name,
        templateType: t.template_type as NoteTemplate['templateType'],
        subjective: t.subjective || undefined,
        objective: t.objective || undefined,
        assessment: t.assessment || undefined,
        plan: t.plan || undefined,
        isDefault: t.is_default,
        sections: parseSections((t as { sections?: unknown }).sections) ?? undefined,
        createdAt: new Date(t.created_at),
        updatedAt: new Date(t.updated_at),
      })));
    }
    setLoading(false);
  };

  const handleOpenModal = (template?: NoteTemplate) => {
    if (template) {
      setEditingTemplate(template);
      setFormData({
        name: template.name,
        templateType: template.templateType,
        subjective: template.subjective || "",
        objective: template.objective || "",
        assessment: template.assessment || "",
        plan: template.plan || "",
      });
      setSections(template.sections ? template.sections.map((x) => ({ ...x })) : []);
    } else {
      setEditingTemplate(null);
      setFormData({
        name: "",
        templateType: "general",
        subjective: "",
        objective: "",
        assessment: "",
        plan: "",
      });
      setSections([]);
    }
    setModalOpen(true);
  };

  const updateSection = (index: number, patch: Partial<TemplateSection>) => {
    setSections((prev) => prev.map((s, i) => (i === index ? { ...s, ...patch } : s)));
  };

  const moveSection = (index: number, delta: number) => {
    const target = index + delta;
    if (target < 0 || target >= sections.length) return;
    setSections((prev) => {
      const next = [...prev];
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  };

  const handleSave = async () => {
    if (!user || !formData.name.trim()) {
      toast.error("Please enter a template name");
      return;
    }

    // Trailing blank rows are how a half-filled section editor usually looks,
    // and they are not an error worth stopping on — but a section with no
    // heading cannot be asked for or parsed, so it does not get saved either.
    const cleaned = sections
      .map((s) => ({
        heading: s.heading.trim(),
        instruction: s.instruction?.trim() || undefined,
        role: s.role,
      }))
      .filter((s) => s.heading);

    if (cleaned.length > 0) {
      const problems = validateSections(cleaned);
      if (problems.length > 0) {
        toast.error(problems[0]);
        return;
      }
    }

    const templateData = {
      physician_id: user.id,
      name: formData.name.trim(),
      template_type: formData.templateType,
      subjective: formData.subjective || null,
      objective: formData.objective || null,
      assessment: formData.assessment || null,
      plan: formData.plan || null,
      // Null rather than [] for a fill-in template: the reader on the other
      // side treats an empty array as "no sections" anyway, and null is what
      // every row written before this column existed holds.
      sections: cleaned.length > 0 ? sectionsToJson(cleaned) : null,
    };

    setSaving(true);
    // Checked, all four of them. These used to be awaited and discarded, so a
    // failed save showed "Template created" and the template was not there —
    // and on the next visit the clinician would find their sections gone with
    // no indication anything had failed.
    const { error } = editingTemplate
      ? await supabase.from('note_templates').update(templateData).eq('id', editingTemplate.id)
      : await supabase.from('note_templates').insert(templateData);
    setSaving(false);

    if (error) {
      toast.error(`Could not save the template: ${error.message}`);
      return;
    }

    toast.success(editingTemplate ? "Template updated" : "Template created");
    setModalOpen(false);
    fetchTemplates();
  };

  const handleDelete = async (id: string) => {
    const { error } = await supabase.from('note_templates').delete().eq('id', id);
    if (error) {
      toast.error(`Could not delete the template: ${error.message}`);
      return;
    }
    toast.success("Template deleted");
    fetchTemplates();
  };

  const handleSetDefault = async (id: string, isDefault: boolean) => {
    if (!isDefault) {
      // Clear other defaults first. If this fails the second write would leave
      // two templates both marked default, so it stops here instead.
      const { error } = await supabase
        .from('note_templates')
        .update({ is_default: false })
        .eq('physician_id', user?.id);
      if (error) {
        toast.error(`Could not update the default: ${error.message}`);
        return;
      }
    }
    const { error } = await supabase
      .from('note_templates')
      .update({ is_default: !isDefault })
      .eq('id', id);
    if (error) {
      toast.error(`Could not update the default: ${error.message}`);
      return;
    }

    toast.success(isDefault ? "Default removed" : "Set as default");
    fetchTemplates();
  };

  const getTypeLabel = (type: string) => {
    return templateTypes.find(t => t.value === type)?.label || type;
  };

  return (
    <div className="flex-1 flex flex-col p-6 overflow-hidden">
      {/* Header */}
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-2xl font-bold text-foreground">Note Templates</h1>
          <p className="text-muted-foreground">Create and manage your note templates, and the sections the scribe writes</p>
        </div>
        <Button variant="medical" onClick={() => handleOpenModal()}>
          <Plus className="w-4 h-4 mr-2" />
          New Template
        </Button>
      </div>

      {/* Templates Grid */}
      <div className="flex-1 overflow-y-auto">
        {loading ? (
          <TableSkeleton rows={5} />
        ) : templates.length === 0 ? (
          <Card className="p-12 text-center">
            <FileText className="w-12 h-12 mx-auto text-muted-foreground mb-4" />
            <h3 className="text-lg font-medium text-foreground mb-2">No templates yet</h3>
            <p className="text-muted-foreground mb-4">Create reusable note templates to speed up documentation</p>
            <Button variant="outline" onClick={() => handleOpenModal()}>
              <Plus className="w-4 h-4 mr-2" />
              Create your first template
            </Button>
          </Card>
        ) : (
          <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-4">
            {templates.map((template) => (
              <Card key={template.id} className="relative">
                <CardHeader className="pb-2">
                  <div className="flex items-start justify-between">
                    <div>
                      <CardTitle className="text-base flex items-center gap-2">
                        {template.name}
                        {template.isDefault && (
                          <Star className="w-4 h-4 text-warning fill-amber-500" />
                        )}
                      </CardTitle>
                      <div className="mt-1 flex flex-wrap gap-1">
                        <Badge variant="secondary" className="text-xs">
                          {getTypeLabel(template.templateType)}
                        </Badge>
                        {/* Which templates the scribe can actually use. Without
                            this the two kinds are indistinguishable in the list
                            and the picker's omissions look like a bug. */}
                        {template.sections?.length ? (
                          <Badge className="text-xs gap-1">
                            <Sparkles className="w-3 h-3" />
                            {template.sections.length} AI sections
                          </Badge>
                        ) : null}
                      </div>
                    </div>
                    <div className="flex gap-1">
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8"
                        onClick={() => handleSetDefault(template.id, template.isDefault)}
                        title={template.isDefault ? "Remove default" : "Set as default"}
                      >
                        {template.isDefault ? (
                          <StarOff className="w-4 h-4" />
                        ) : (
                          <Star className="w-4 h-4" />
                        )}
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8"
                        onClick={() => handleOpenModal(template)}
                      >
                        <Edit2 className="w-4 h-4" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8 text-destructive hover:text-destructive"
                        onClick={() => handleDelete(template.id)}
                      >
                        <Trash2 className="w-4 h-4" />
                      </Button>
                    </div>
                  </div>
                </CardHeader>
                <CardContent className="text-sm text-muted-foreground space-y-1">
                  {template.sections?.length ? (
                    <p className="truncate">{template.sections.map((s) => s.heading).join(" · ")}</p>
                  ) : null}
                  {template.subjective && <p className="truncate"><strong>S:</strong> {template.subjective}</p>}
                  {template.objective && <p className="truncate"><strong>O:</strong> {template.objective}</p>}
                  {template.assessment && <p className="truncate"><strong>A:</strong> {template.assessment}</p>}
                  {template.plan && <p className="truncate"><strong>P:</strong> {template.plan}</p>}
                </CardContent>
              </Card>
            ))}
          </div>
        )}
      </div>

      {/* Template Modal */}
      <Dialog open={modalOpen} onOpenChange={setModalOpen}>
        <DialogContent className="sm:max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{editingTemplate ? "Edit Template" : "New Template"}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-4">
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label>Template Name *</Label>
                <Input
                  placeholder="e.g., Diabetes Follow-up"
                  value={formData.name}
                  onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                />
              </div>
              <div className="space-y-2">
                <Label>Type</Label>
                <Select
                  value={formData.templateType}
                  onValueChange={(v: NoteTemplate['templateType']) => setFormData({ ...formData, templateType: v })}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {templateTypes.map((type) => (
                      <SelectItem key={type.value} value={type.value}>{type.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            {/* AI section structure.
                Above this line the template is boilerplate for a human to type
                over. Below it, the template reaches the model: these headings
                are what the scribe is asked to produce and what its answer is
                split on. A template with no sections behaves exactly as it did
                before, which is what every existing template does. */}
            <div className="space-y-3 rounded-lg border p-3">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <Label className="flex items-center gap-1.5">
                    <Sparkles className="w-4 h-4" />
                    Sections the scribe writes
                  </Label>
                  <p className="text-xs text-muted-foreground mt-1">
                    Leave empty to keep this as a fill-in template. Add sections and the ambient
                    scribe will use these headings instead of SOAP.
                  </p>
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={sections.length >= MAX_SECTIONS}
                  onClick={() => setSections((prev) => [...prev, { heading: "" }])}
                >
                  <Plus className="w-4 h-4 mr-1" />
                  Add section
                </Button>
              </div>

              {sections.map((section, index) => (
                <div key={index} className="grid gap-2 rounded-md bg-muted/50 p-2 sm:grid-cols-[1fr_1fr_auto]">
                  <Input
                    placeholder="Heading, e.g. Impression"
                    value={section.heading}
                    onChange={(e) => updateSection(index, { heading: e.target.value })}
                  />
                  <Input
                    placeholder="What belongs here (optional)"
                    value={section.instruction ?? ""}
                    onChange={(e) => updateSection(index, { instruction: e.target.value })}
                  />
                  <div className="flex items-center gap-1">
                    <Select
                      value={section.role ?? "none"}
                      onValueChange={(v) =>
                        updateSection(index, { role: v === "none" ? undefined : (v as SectionRole) })
                      }
                    >
                      <SelectTrigger className="w-[130px]">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {/* An untagged section is kept in full but feeds no
                            structured field. Guessing that "Impression" means
                            assessment is how the wrong text reaches a claim. */}
                        <SelectItem value="none">No field</SelectItem>
                        {SECTION_ROLES.map((role) => (
                          <SelectItem key={role} value={role}>
                            {role[0].toUpperCase() + role.slice(1)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <Button variant="ghost" size="icon" className="h-8 w-8"
                      onClick={() => moveSection(index, -1)} disabled={index === 0} title="Move up">
                      <ArrowUp className="w-4 h-4" />
                    </Button>
                    <Button variant="ghost" size="icon" className="h-8 w-8"
                      onClick={() => moveSection(index, 1)} disabled={index === sections.length - 1}
                      title="Move down">
                      <ArrowDown className="w-4 h-4" />
                    </Button>
                    <Button variant="ghost" size="icon" className="h-8 w-8 text-destructive"
                      onClick={() => setSections((prev) => prev.filter((_, i) => i !== index))}
                      title="Remove section">
                      <X className="w-4 h-4" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>

            <div className="space-y-2">
              <Label>Subjective</Label>
              <Textarea
                placeholder="Chief complaint, history of present illness, review of systems..."
                value={formData.subjective}
                onChange={(e) => setFormData({ ...formData, subjective: e.target.value })}
                rows={3}
              />
            </div>

            <div className="space-y-2">
              <Label>Objective</Label>
              <Textarea
                placeholder="Vital signs, physical exam findings, lab results..."
                value={formData.objective}
                onChange={(e) => setFormData({ ...formData, objective: e.target.value })}
                rows={3}
              />
            </div>

            <div className="space-y-2">
              <Label>Assessment</Label>
              <Textarea
                placeholder="Diagnosis, differential diagnoses, clinical impressions..."
                value={formData.assessment}
                onChange={(e) => setFormData({ ...formData, assessment: e.target.value })}
                rows={3}
              />
            </div>

            <div className="space-y-2">
              <Label>Plan</Label>
              <Textarea
                placeholder="Treatment plan, medications, follow-up instructions..."
                value={formData.plan}
                onChange={(e) => setFormData({ ...formData, plan: e.target.value })}
                rows={3}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setModalOpen(false)}>Cancel</Button>
            <Button variant="medical" onClick={handleSave} disabled={saving}>
              {saving ? "Saving…" : editingTemplate ? "Save Changes" : "Create Template"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
