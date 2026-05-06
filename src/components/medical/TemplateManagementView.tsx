import { useState, useEffect } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Plus, Edit2, Trash2, FileText, Star, StarOff } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { NoteTemplate } from "@/types/medical";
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
    }
    setModalOpen(true);
  };

  const handleSave = async () => {
    if (!user || !formData.name.trim()) {
      toast.error("Please enter a template name");
      return;
    }

    const templateData = {
      physician_id: user.id,
      name: formData.name.trim(),
      template_type: formData.templateType,
      subjective: formData.subjective || null,
      objective: formData.objective || null,
      assessment: formData.assessment || null,
      plan: formData.plan || null,
    };

    try {
      if (editingTemplate) {
        await supabase.from('note_templates').update(templateData).eq('id', editingTemplate.id);
        toast.success("Template updated");
      } else {
        await supabase.from('note_templates').insert(templateData);
        toast.success("Template created");
      }
      setModalOpen(false);
      fetchTemplates();
    } catch (error) {
      toast.error("Failed to save template");
    }
  };

  const handleDelete = async (id: string) => {
    await supabase.from('note_templates').delete().eq('id', id);
    toast.success("Template deleted");
    fetchTemplates();
  };

  const handleSetDefault = async (id: string, isDefault: boolean) => {
    if (!isDefault) {
      // Clear other defaults first
      await supabase
        .from('note_templates')
        .update({ is_default: false })
        .eq('physician_id', user?.id);
    }
    await supabase
      .from('note_templates')
      .update({ is_default: !isDefault })
      .eq('id', id);
    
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
          <p className="text-muted-foreground">Create and manage your SOAP note templates</p>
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
                          <Star className="w-4 h-4 text-amber-500 fill-amber-500" />
                        )}
                      </CardTitle>
                      <Badge variant="secondary" className="mt-1 text-xs">
                        {getTypeLabel(template.templateType)}
                      </Badge>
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
            <Button variant="medical" onClick={handleSave}>
              {editingTemplate ? "Save Changes" : "Create Template"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
