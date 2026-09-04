import { useEffect, useState } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { supabase } from "@/integrations/supabase/client";
import { useToast } from "@/hooks/use-toast";
import { Languages, Loader2 } from "lucide-react";
import { format } from "date-fns";

const LANGUAGE_LABELS: Record<string, string> = {
  es: "Spanish",
  fr: "French",
  zh: "Chinese (Simplified)",
  vi: "Vietnamese",
  tl: "Tagalog",
  ar: "Arabic",
  pt: "Portuguese",
  hi: "Hindi",
};

interface InstructionRow {
  id: string;
  title: string;
  source_text: string;
  language: string;
  translated_text: string | null;
  released_at: string | null;
}

export default function PatientPortalInstructions({ patientId }: { patientId?: string | null }) {
  const { toast } = useToast();
  const [rows, setRows] = useState<InstructionRow[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!patientId) {
      setLoading(false);
      return;
    }
    fetchRows();
  }, [patientId]);

  async function fetchRows() {
    setLoading(true);
    // RLS restricts portal reads to rows released to this portal patient.
    const { data, error } = await supabase
      .from("patient_instructions")
      .select("id, title, source_text, language, translated_text, released_at")
      .eq("patient_id", patientId)
      .eq("released_to_patient", true)
      .order("released_at", { ascending: false });
    if (error) {
      toast({ title: "Could not load instructions", description: error.message, variant: "destructive" });
    }
    setRows(data || []);
    setLoading(false);
  }

  if (loading) {
    return (
      <div className="flex justify-center py-10">
        <Loader2 className="w-6 h-6 animate-spin text-primary" />
      </div>
    );
  }

  if (rows.length === 0) {
    return (
      <Card>
        <CardContent className="py-10 text-center text-muted-foreground">
          <Languages className="w-8 h-8 mx-auto mb-2 opacity-50" />
          <p>No translated instructions have been shared with you yet.</p>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-4">
      {rows.map((row) => (
        <Card key={row.id}>
          <CardContent className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="font-semibold">{row.title}</h3>
              <Badge variant="outline">{LANGUAGE_LABELS[row.language] || row.language}</Badge>
              {row.released_at && (
                <span className="text-xs text-muted-foreground ml-auto">
                  Shared {format(new Date(row.released_at), "MMM d, yyyy")}
                </span>
              )}
            </div>
            {row.translated_text && (
              <p className="text-sm whitespace-pre-wrap">{row.translated_text}</p>
            )}
            <details className="text-xs text-muted-foreground">
              <summary className="cursor-pointer">Show original English</summary>
              <p className="mt-2 whitespace-pre-wrap">{row.source_text}</p>
            </details>
          </CardContent>
        </Card>
      ))}
    </div>
  );
}

function LANGUAGE_LABELS(code: string) {
  return LANGUAGE_LABELS_MAP[code] || code;
}

const LANGUAGE_LABELS_MAP = LANGUAGE_LABELS;
