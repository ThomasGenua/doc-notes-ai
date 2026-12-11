import { useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { ScanText, Upload, Loader2, FileImage } from "lucide-react";
import { api } from "@/lib/api/client";
import { useToast } from "@/hooks/use-toast";

interface OCRResult {
  raw_text?: string;
  demographics?: { name?: string; dob?: string; mrn?: string };
  problems?: Array<{ description: string; ohip_diagnostic_code?: string }>;
  medications?: Array<{
    name: string;
    dosage?: string;
    frequency?: string;
  }>;
  allergies?: Array<{ allergen: string; reaction?: string }>;
  vitals?: Array<{ label: string; value: string }>;
  notes?: string;
  error?: string;
}

export function OCRChartImportView() {
  const { toast } = useToast();
  const [loading, setLoading] = useState(false);
  const [imagePreview, setImagePreview] = useState<string | null>(null);
  const [result, setResult] = useState<OCRResult | null>(null);

  const handleFile = async (file: File) => {
    if (!file.type.startsWith("image/")) {
      toast({
        title: "Image required",
        description: "Upload a PNG or JPEG of the chart page.",
        variant: "destructive",
      });
      return;
    }
    const reader = new FileReader();
    reader.onload = async () => {
      const dataUrl = reader.result as string;
      setImagePreview(dataUrl);
      const base64 = dataUrl.split(",")[1];
      setLoading(true);
      setResult(null);
      try {
        const { data, error } = await api.functions.invoke(
          "ocr-chart-import",
          { body: { imageBase64: base64, mimeType: file.type } }
        );
        if (error) throw new Error(error.message);
        setResult(data as OCRResult);
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        toast({ title: "OCR failed", description: msg, variant: "destructive" });
        setResult({ error: msg });
      } finally {
        setLoading(false);
      }
    };
    reader.readAsDataURL(file);
  };

  return (
    <div className="flex-1 p-6 overflow-y-auto">
      <div className="max-w-5xl mx-auto space-y-6">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2">
            <ScanText className="w-6 h-6 text-primary" />
            OCR Chart Import
          </h1>
          <p className="text-muted-foreground text-sm">
            Upload a scanned chart page — AI extracts demographics, problems,
            medications, allergies, and vitals as draft records.
          </p>
        </div>

        <Card>
          <CardContent className="pt-6 space-y-3">
            <label className="block">
              <div className="border-2 border-dashed rounded-lg p-8 text-center cursor-pointer hover:bg-muted/50">
                <Upload className="w-8 h-8 mx-auto text-muted-foreground mb-2" />
                <p className="text-sm font-medium">
                  Click to upload chart page (PNG/JPEG)
                </p>
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) handleFile(f);
                  }}
                />
              </div>
            </label>
          </CardContent>
        </Card>

        {(imagePreview || loading || result) && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm flex items-center gap-2">
                  <FileImage className="w-4 h-4" /> Source
                </CardTitle>
              </CardHeader>
              <CardContent>
                {imagePreview && (
                  <img
                    src={imagePreview}
                    alt="Uploaded chart"
                    className="max-h-[500px] w-full object-contain border rounded"
                  />
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm">Extracted</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4 text-sm">
                {loading && (
                  <div className="flex items-center gap-2 text-muted-foreground">
                    <Loader2 className="w-4 h-4 animate-spin" /> Running OCR…
                  </div>
                )}
                {result?.error && (
                  <p className="text-destructive">{result.error}</p>
                )}
                {result && !result.error && (
                  <>
                    {result.demographics && (
                      <div>
                        <p className="font-medium">Demographics</p>
                        <p className="text-muted-foreground">
                          {result.demographics.name ?? "—"} · DOB{" "}
                          {result.demographics.dob ?? "—"} · MRN{" "}
                          {result.demographics.mrn ?? "—"}
                        </p>
                      </div>
                    )}
                    {!!result.problems?.length && (
                      <div>
                        <p className="font-medium">
                          Problems ({result.problems.length})
                        </p>
                        <ul className="list-disc pl-5">
                          {result.problems.map((p, i) => (
                            <li key={i}>
                              {p.description}
                              {p.ohip_diagnostic_code && (
                                <Badge variant="outline" className="ml-2">
                                  OHIP {p.ohip_diagnostic_code}
                                </Badge>
                              )}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                    {!!result.medications?.length && (
                      <div>
                        <p className="font-medium">
                          Medications ({result.medications.length})
                        </p>
                        <ul className="list-disc pl-5">
                          {result.medications.map((m, i) => (
                            <li key={i}>
                              {m.name}
                              {m.dosage && ` ${m.dosage}`}
                              {m.frequency && ` — ${m.frequency}`}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                    {!!result.allergies?.length && (
                      <div>
                        <p className="font-medium">
                          Allergies ({result.allergies.length})
                        </p>
                        <ul className="list-disc pl-5">
                          {result.allergies.map((a, i) => (
                            <li key={i}>
                              {a.allergen}
                              {a.reaction && ` — ${a.reaction}`}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                    {!!result.vitals?.length && (
                      <div>
                        <p className="font-medium">Vitals</p>
                        <ul className="list-disc pl-5">
                          {result.vitals.map((v, i) => (
                            <li key={i}>
                              {v.label}: {v.value}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                    {result.notes && (
                      <div>
                        <p className="font-medium">Summary</p>
                        <p className="text-muted-foreground whitespace-pre-wrap">
                          {result.notes}
                        </p>
                      </div>
                    )}
                  </>
                )}
              </CardContent>
            </Card>
          </div>
        )}
      </div>
    </div>
  );
}
