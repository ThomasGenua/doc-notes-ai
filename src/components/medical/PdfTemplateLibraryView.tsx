import { useMemo } from "react";
import { BookOpen, Check, FileText, Star } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { CLINICAL_PDF_TEMPLATES, ClinicalNotePdfFormat } from "@/utils/pdfGenerator";
import { usePdfTemplatePreferences } from "@/hooks/usePdfTemplatePreferences";
import { useToast } from "@/hooks/use-toast";

export function PdfTemplateLibraryView() {
  const { toast } = useToast();
  const { defaultTemplate, favorites, loading, save } = usePdfTemplatePreferences();

  const groupedTemplates = useMemo(() => ({
    all: CLINICAL_PDF_TEMPLATES,
    clinical: CLINICAL_PDF_TEMPLATES.filter(t => t.audience === "Clinical"),
    patient: CLINICAL_PDF_TEMPLATES.filter(t => t.audience === "Patient"),
    administrative: CLINICAL_PDF_TEMPLATES.filter(t => t.audience === "Administrative"),
  }), []);

  const setAsDefault = async (template: ClinicalNotePdfFormat) => {
    const { error } = await save({ defaultTemplate: template });
    if (error) {
      toast({
        title: "Could not save the default template",
        description: error instanceof Error ? error.message : "The profile did not accept this write.",
        variant: "destructive",
      });
      return;
    }
    toast({ title: "Default template saved", description: "This PDF template is now your default export format." });
  };

  const toggleFavorite = async (template: ClinicalNotePdfFormat) => {
    const next = favorites.includes(template)
      ? favorites.filter((item) => item !== template)
      : [...favorites, template];
    const { error } = await save({ favorites: next });
    if (error) {
      toast({
        title: "Could not update favourites",
        description: error instanceof Error ? error.message : "The profile did not accept this write.",
        variant: "destructive",
      });
    }
  };

  const TemplateGrid = ({ templates }: { templates: typeof CLINICAL_PDF_TEMPLATES }) => (
    <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
      {templates.map(template => (
        <Card key={template.id} className="border-border">
          <CardHeader className="space-y-3">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="rounded-lg bg-accent p-2 text-accent-foreground">
                  <FileText className="h-4 w-4" />
                </div>
                <CardTitle className="text-base">{template.label}</CardTitle>
              </div>
              <Button
                variant="ghost"
                size="icon"
                className="min-h-11 min-w-11"
                disabled={loading}
                onClick={() => void toggleFavorite(template.id)}
              >
                <Star className={favorites.includes(template.id) ? "h-4 w-4 fill-primary text-primary" : "h-4 w-4"} />
              </Button>
            </div>
            <div className="flex items-center gap-2">
              <Badge variant="secondary">{template.audience}</Badge>
              {defaultTemplate === template.id && <Badge><Check className="mr-1 h-3 w-3" /> Default</Badge>}
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            <p className="text-sm leading-relaxed text-muted-foreground">{template.description}</p>
            <div className="rounded-lg border border-border bg-muted/40 p-3 text-xs text-muted-foreground">
              <p className="font-medium text-foreground">Preview sections</p>
              <p className="mt-1">Header, patient details, visit metadata, body sections, attestation, PHI footer.</p>
            </div>
            <Button
              variant="outline"
              className="w-full min-h-11"
              disabled={loading}
              onClick={() => void setAsDefault(template.id)}
            >
              Set as default
            </Button>
          </CardContent>
        </Card>
      ))}
    </div>
  );

  return (
    <div className="flex-1 overflow-auto p-4 md:p-6 space-y-6">
      <div>
        <h1 className="text-xl md:text-2xl font-bold text-foreground flex items-center gap-2">
          <BookOpen className="h-6 w-6 text-primary" /> PDF Template Library
        </h1>
        <p className="text-muted-foreground">Manage built-in clinical and patient-facing document formats.</p>
      </div>

      <Tabs defaultValue="all" className="space-y-4">
        <TabsList className="flex flex-wrap h-auto justify-start">
          <TabsTrigger value="all">All</TabsTrigger>
          <TabsTrigger value="clinical">Clinical</TabsTrigger>
          <TabsTrigger value="patient">Patient</TabsTrigger>
          <TabsTrigger value="administrative">Admin</TabsTrigger>
        </TabsList>
        <TabsContent value="all"><TemplateGrid templates={groupedTemplates.all} /></TabsContent>
        <TabsContent value="clinical"><TemplateGrid templates={groupedTemplates.clinical} /></TabsContent>
        <TabsContent value="patient"><TemplateGrid templates={groupedTemplates.patient} /></TabsContent>
        <TabsContent value="administrative"><TemplateGrid templates={groupedTemplates.administrative} /></TabsContent>
      </Tabs>
    </div>
  );
}
