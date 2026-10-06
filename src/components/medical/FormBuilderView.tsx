import { useState, useEffect, useCallback } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Switch } from "@/components/ui/switch";
import { PenTool, Plus, Trash2, GripVertical, Eye, FileText, Copy, Settings } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { useUiTranslation } from "@/hooks/useUiTranslation";
import { toast } from "sonner";

interface FormField {
  id: string;
  type: "text" | "number" | "date" | "select" | "checkbox" | "radio" | "textarea" | "section" | "signature";
  label: string;
  required: boolean;
  placeholder?: string;
  options?: string[]; // for select/radio
  /** Missing means judgement: the safe direction for drafting. */
  answerKind?: "factual" | "judgment";
  instruction?: string;
  unit?: string;
}

interface CustomForm {
  id: string;
  form_name: string;
  description: string | null;
  category: string;
  fields: FormField[];
  is_active: boolean;
  created_at: string;
}

type Mode = "list" | "builder" | "preview";

const FIELD_TYPES: { value: FormField["type"]; label: string }[] = [
  { value: "text", label: "Text Input" },
  { value: "number", label: "Number" },
  { value: "date", label: "Date" },
  { value: "select", label: "Dropdown" },
  { value: "checkbox", label: "Checkbox" },
  { value: "radio", label: "Radio Group" },
  { value: "textarea", label: "Text Area" },
  { value: "section", label: "Section Header" },
];

export function FormBuilderView() {
  const ui = useUiTranslation();
  const { user } = useAuth();
  const [forms, setForms] = useState<CustomForm[]>([]);
  const [mode, setMode] = useState<Mode>("list");
  const [currentForm, setCurrentForm] = useState<CustomForm | null>(null);
  const [formName, setFormName] = useState("");
  const [formDesc, setFormDesc] = useState("");
  const [formCategory, setFormCategory] = useState("general");
  const [fields, setFields] = useState<FormField[]>([]);
  const [editingField, setEditingField] = useState<FormField | null>(null);
  const [fieldDialogOpen, setFieldDialogOpen] = useState(false);
  const [dragIndex, setDragIndex] = useState<number | null>(null);

  const fetchForms = async () => {
    if (!user) return;
    const { data } = await supabase
      .from("custom_forms")
      .select("*")
      .eq("physician_id", user.id)
      .order("created_at", { ascending: false });
    if (data) {
      setForms(data.map(f => ({
        ...f,
        fields: (Array.isArray(f.fields) ? f.fields : []) as unknown as FormField[],
      })));
    }
  };

  useEffect(() => { fetchForms(); }, [user]);

  const startNewForm = () => {
    setCurrentForm(null);
    setFormName("");
    setFormDesc("");
    setFormCategory("general");
    setFields([]);
    setMode("builder");
  };

  const editForm = (form: CustomForm) => {
    setCurrentForm(form);
    setFormName(form.form_name);
    setFormDesc(form.description || "");
    setFormCategory(form.category);
    setFields(form.fields);
    setMode("builder");
  };

  const duplicateForm = async (form: CustomForm) => {
    if (!user) return;
    const { error } = await supabase.from("custom_forms").insert({
      physician_id: user.id,
      form_name: `${form.form_name} (Copy)`,
      description: form.description,
      category: form.category,
      fields: form.fields,
      is_active: true,
    });
    if (error) { toast.error(`Could not duplicate the form: ${error.message}`); return; }
    toast.success("Form duplicated");
    fetchForms();
  };

  const deleteForm = async (id: string) => {
    const { error } = await supabase.from("custom_forms").delete().eq("id", id);
    if (error) { toast.error(`Could not delete the form: ${error.message}`); return; }
    toast.success("Form deleted");
    fetchForms();
  };

  const saveForm = async () => {
    if (!user || !formName) return;
    const payload = {
      physician_id: user.id,
      form_name: formName,
      description: formDesc || null,
      category: formCategory,
      fields: fields,
      is_active: true,
    };

    // A failed save used to report success and return to the list, where the
    // form was simply absent or unchanged — the builder's contents, which can
    // be a long form, were gone with no way to recover them.
    if (currentForm) {
      const { error } = await supabase.from("custom_forms").update(payload).eq("id", currentForm.id);
      if (error) { toast.error(`Could not save the form: ${error.message}`); return; }
      toast.success("Form updated");
    } else {
      const { error } = await supabase.from("custom_forms").insert(payload);
      if (error) { toast.error(`Could not create the form: ${error.message}`); return; }
      toast.success("Form created");
    }
    setMode("list");
    fetchForms();
  };

  const addField = (type: FormField["type"]) => {
    const newField: FormField = {
      id: crypto.randomUUID(),
      type,
      label: type === "section" ? "New Section" : `New ${type} field`,
      required: false,
      answerKind: "judgment",
      placeholder: "",
      options: type === "select" || type === "radio" ? ["Option 1", "Option 2"] : undefined,
    };
    setFields(prev => [...prev, newField]);
    setEditingField(newField);
    setFieldDialogOpen(true);
  };

  const updateField = (updated: FormField) => {
    setFields(prev => prev.map(f => f.id === updated.id ? updated : f));
    setEditingField(updated);
  };

  const removeField = (id: string) => {
    setFields(prev => prev.filter(f => f.id !== id));
  };

  const handleDragStart = (index: number) => setDragIndex(index);
  const handleDragOver = (e: React.DragEvent, index: number) => {
    e.preventDefault();
    if (dragIndex === null || dragIndex === index) return;
    const newFields = [...fields];
    const [moved] = newFields.splice(dragIndex, 1);
    newFields.splice(index, 0, moved);
    setFields(newFields);
    setDragIndex(index);
  };
  const handleDragEnd = () => setDragIndex(null);

  // List Mode
  if (mode === "list") {
    return (
      <ScrollArea className="flex-1">
        <div className="p-4 md:p-6 space-y-6">
          <div className="flex items-center justify-between flex-wrap gap-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-primary/10 flex items-center justify-center">
                <PenTool className="w-5 h-5 text-primary" />
              </div>
              <div>
                <h1 className="text-2xl font-bold text-foreground">Custom Form Builder</h1>
                <p className="text-sm text-muted-foreground">Create custom clinical forms</p>
              </div>
            </div>
            <Button onClick={startNewForm}><Plus className="w-4 h-4 mr-2" />New Form</Button>
          </div>

          {forms.length === 0 ? (
            <Card><CardContent className="p-8 text-center text-muted-foreground">
              No custom forms yet. Create one to get started.
            </CardContent></Card>
          ) : (
            <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-4">
              {forms.map(form => (
                <Card key={form.id} className="hover:shadow-md transition-shadow">
                  <CardHeader className="pb-2">
                    <div className="flex items-start justify-between">
                      <CardTitle className="text-lg">{form.form_name}</CardTitle>
                      <Badge variant="outline">{form.category}</Badge>
                    </div>
                    {form.description && <p className="text-sm text-muted-foreground">{form.description}</p>}
                  </CardHeader>
                  <CardContent>
                    <p className="text-sm text-muted-foreground mb-4">{form.fields.length} fields</p>
                    <div className="flex gap-2 flex-wrap">
                      <Button variant="outline" size="sm" onClick={() => editForm(form)}>
                        <Settings className="w-3 h-3 mr-1" />Edit
                      </Button>
                      <Button variant="outline" size="sm" onClick={() => { setCurrentForm(form); setFields(form.fields); setMode("preview"); }}>
                        <Eye className="w-3 h-3 mr-1" />Preview
                      </Button>
                      <Button variant="ghost" size="sm" onClick={() => duplicateForm(form)}>
                        <Copy className="w-3 h-3 mr-1" />Copy
                      </Button>
                      <Button variant="ghost" size="sm" className="text-destructive" onClick={() => deleteForm(form.id)}>
                        <Trash2 className="w-3 h-3" />
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
        </div>
      </ScrollArea>
    );
  }

  // Preview Mode
  if (mode === "preview") {
    return (
      <ScrollArea className="flex-1">
        <div className="p-4 md:p-6 space-y-6 max-w-2xl mx-auto">
          <div className="flex items-center justify-between">
            <h1 className="text-2xl font-bold text-foreground">{currentForm?.form_name || formName}</h1>
            <Button variant="outline" onClick={() => setMode(currentForm ? "list" : "builder")}>Back</Button>
          </div>
          <Card>
            <CardContent className="p-6 space-y-6">
              {fields.map(field => (
                <div key={field.id}>
                  {field.type === "section" ? (
                    <h3 className="text-lg font-semibold text-foreground border-b border-border pb-2">{field.label}</h3>
                  ) : (
                    <div className="space-y-2">
                      <Label>{field.label} {field.required && <span className="text-destructive">*</span>}</Label>
                      {field.type === "text" && <Input placeholder={field.placeholder} />}
                      {field.type === "number" && <Input type="number" placeholder={field.placeholder} />}
                      {field.type === "date" && <Input type="date" />}
                      {field.type === "textarea" && <Textarea placeholder={field.placeholder} />}
                      {field.type === "checkbox" && (
                        <div className="flex items-center gap-2">
                          <Checkbox id={field.id} />
                          <label htmlFor={field.id} className="text-sm">{field.placeholder || field.label}</label>
                        </div>
                      )}
                      {field.type === "select" && (
                        <Select>
                          <SelectTrigger><SelectValue placeholder="Select..." /></SelectTrigger>
                          <SelectContent>
                            {field.options?.map((opt, i) => <SelectItem key={i} value={opt}>{opt}</SelectItem>)}
                          </SelectContent>
                        </Select>
                      )}
                      {field.type === "radio" && (
                        <div className="space-y-2">
                          {field.options?.map((opt, i) => (
                            <div key={i} className="flex items-center gap-2">
                              <input type="radio" name={field.id} id={`${field.id}-${i}`} className="accent-primary" />
                              <label htmlFor={`${field.id}-${i}`} className="text-sm">{opt}</label>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              ))}
              {fields.length === 0 && <p className="text-center text-muted-foreground">No fields added yet.</p>}
            </CardContent>
          </Card>
        </div>
      </ScrollArea>
    );
  }

  // Builder Mode
  return (
    <ScrollArea className="flex-1">
      <div className="p-4 md:p-6 space-y-6">
        <div className="flex items-center justify-between flex-wrap gap-4">
          <h1 className="text-2xl font-bold text-foreground">{currentForm ? "Edit Form" : "New Form"}</h1>
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => setMode("preview")}><Eye className="w-4 h-4 mr-2" />Preview</Button>
            <Button variant="outline" onClick={() => setMode("list")}>Cancel</Button>
            <Button onClick={saveForm}>Save Form</Button>
          </div>
        </div>

        {/* Form Details */}
        <Card>
          <CardContent className="p-4 space-y-4">
            <div className="grid md:grid-cols-3 gap-4">
              <div className="md:col-span-2"><Label>Form Name *</Label><Input value={formName} onChange={e => setFormName(e.target.value)} placeholder="e.g. New Patient Intake" /></div>
              <div><Label>Category</Label>
                <Select value={formCategory} onValueChange={setFormCategory}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="general">General</SelectItem>
                    <SelectItem value="intake">Intake</SelectItem>
                    <SelectItem value="screening">Screening</SelectItem>
                    <SelectItem value="assessment">Assessment</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div><Label>Description</Label><Input value={formDesc} onChange={e => setFormDesc(e.target.value)} placeholder="Optional description" /></div>
          </CardContent>
        </Card>

        {/* Field Palette */}
        <Card>
          <CardHeader><CardTitle className="text-base">Add Fields</CardTitle></CardHeader>
          <CardContent>
            <div className="flex flex-wrap gap-2">
              {FIELD_TYPES.map(ft => (
                <Button key={ft.value} variant="outline" size="sm" onClick={() => addField(ft.value)}>
                  <Plus className="w-3 h-3 mr-1" />{ft.label}
                </Button>
              ))}
            </div>
          </CardContent>
        </Card>

        {/* Fields List */}
        <Card>
          <CardHeader><CardTitle className="text-base">Form Fields ({fields.length})</CardTitle></CardHeader>
          <CardContent className="space-y-2">
            {fields.length === 0 && <p className="text-center text-muted-foreground py-4">Click "Add Fields" above to start building your form.</p>}
            {fields.map((field, index) => (
              <div
                key={field.id}
                draggable
                onDragStart={() => handleDragStart(index)}
                onDragOver={(e) => handleDragOver(e, index)}
                onDragEnd={handleDragEnd}
                className={`flex items-center gap-3 p-3 rounded-lg border border-border hover:bg-muted/50 cursor-move ${dragIndex === index ? "opacity-50" : ""}`}
              >
                <GripVertical className="w-4 h-4 text-muted-foreground flex-shrink-0" />
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-medium text-foreground truncate">{field.label}</span>
                    <Badge variant="secondary" className="text-xs">{field.type}</Badge>
                    {field.required && <Badge variant="destructive" className="text-xs">Required</Badge>}
                  </div>
                </div>
                <Button variant="ghost" size="sm" onClick={() => { setEditingField(field); setFieldDialogOpen(true); }}>
                  <Settings className="w-3 h-3" />
                </Button>
                <Button variant="ghost" size="sm" className="text-destructive" onClick={() => removeField(field.id)}>
                  <Trash2 className="w-3 h-3" />
                </Button>
              </div>
            ))}
          </CardContent>
        </Card>

        {/* Field Config Dialog */}
        <Dialog open={fieldDialogOpen} onOpenChange={setFieldDialogOpen}>
          <DialogContent>
            <DialogHeader><DialogTitle>Configure Field</DialogTitle></DialogHeader>
            {editingField && (
              <div className="space-y-4">
                <div><Label>Label</Label><Input value={editingField.label} onChange={e => updateField({ ...editingField, label: e.target.value })} /></div>
                <div><Label>Placeholder</Label><Input value={editingField.placeholder || ""} onChange={e => updateField({ ...editingField, placeholder: e.target.value })} /></div>
                <div className="flex items-center gap-2">
                  <Switch checked={editingField.required} onCheckedChange={v => updateField({ ...editingField, required: v })} />
                  <Label>Required</Label>
                </div>
                {editingField.type !== "section" && <>
                  <div>
                    <Label>{ui('What this field asks')}</Label>
                    <select className="mt-1 w-full rounded border bg-background p-2 text-sm" value={editingField.answerKind ?? "judgment"} onChange={event => updateField({ ...editingField, answerKind: event.target.value as "factual" | "judgment" })}>
                      <option value="factual">{ui('Factual — may be drafted from the chart')}</option>
                      <option value="judgment">{ui('Judgement — you write this')}</option>
                    </select>
                  </div>
                  <div><Label>{ui('Instructions for this field')}</Label><Textarea value={editingField.instruction ?? ""} onChange={event => updateField({ ...editingField, instruction: event.target.value })} /></div>
                  {editingField.type === "number" && <div><Label>{ui('Unit')}</Label><Input value={editingField.unit ?? ""} onChange={event => updateField({ ...editingField, unit: event.target.value })} /></div>}
                </>}
                {(editingField.type === "select" || editingField.type === "radio") && (
                  <div>
                    <Label>Options (one per line)</Label>
                    <Textarea
                      value={editingField.options?.join("\n") || ""}
                      onChange={e => updateField({ ...editingField, options: e.target.value.split("\n").filter(Boolean) })}
                      rows={4}
                    />
                  </div>
                )}
                <Button onClick={() => setFieldDialogOpen(false)} className="w-full">Done</Button>
              </div>
            )}
          </DialogContent>
        </Dialog>
      </div>
    </ScrollArea>
  );
}
