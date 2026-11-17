import { confirmAiDraftReview } from '@/lib/aiDraftReview';
import { useState, useEffect } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { api } from "@/lib/api/client";
import { useAuth } from "@/hooks/useAuth";
import { useAuditLog } from "@/hooks/useAuditLog";
import { toast } from "sonner";
import { FileDown, FileText, Printer, CheckCircle } from "lucide-react";
import { format } from "date-fns";
import { formatDocumentCalendarDate, formatDocumentDate } from "@/lib/clinicTime";
import { generateClinicalNotePdf } from "@/utils/pdfGenerator";
import { PatientNote } from "@/types/medical";
import { escapeHtml } from "@/lib/htmlEscape";

export function AutoAVSView() {
  const { user } = useAuth();
  const { logAction } = useAuditLog();
  const [notes, setNotes] = useState<any[]>([]);
  const [selectedNoteId, setSelectedNoteId] = useState("");
  const [avsContent, setAvsContent] = useState("");
  const [avsNeedsReview, setAvsNeedsReview] = useState(false);
  const [loading, setLoading] = useState(true);
  const [generating, setGenerating] = useState(false);
  const [generatedList, setGeneratedList] = useState<{ noteId: string; patientName: string; date: string; content: string }[]>([]);

  useEffect(() => {
    if (user) fetchNotes();
  }, [user]);

  const fetchNotes = async () => {
    if (!user) return;
    setLoading(true);
    const { data } = await api
      .from("patient_notes")
      .select("*")
      .eq("physician_id", user.id)
      .order("updated_at", { ascending: false })
      .limit(50);
    if (data) setNotes(data);
    setLoading(false);
  };

  const generateAVS = async () => {
    const note = notes.find(n => n.id === selectedNoteId);
    if (!note || !user) return;
    setGenerating(true);
    setAvsNeedsReview(Boolean(note.ai_draft || note.transcript) && !note.signed_at && note.status !== 'approved');

    // Fetch related prescriptions
    const { data: rxData } = await api
      .from("prescriptions")
      .select("medication_name, dosage, frequency, instructions")
      .eq("physician_id", user.id)
      .eq("patient_name", note.patient_name)
      .eq("status", "active");

    // Fetch recent lab orders
    const { data: labData } = await api
      .from("lab_orders")
      .select("test_name, status")
      .eq("physician_id", user.id)
      .eq("patient_name", note.patient_name)
      .order("order_date", { ascending: false })
      .limit(5);

    let avs = `AFTER-VISIT SUMMARY\n`;
    avs += `Patient: ${note.patient_name}\n`;
    avs += `Visit Date: ${formatDocumentDate(new Date(note.updated_at))}\n`;
    avs += `\n--- VISIT SUMMARY ---\n`;
    avs += `Chief Complaint: ${note.chief_complaint || "N/A"}\n`;
    avs += `\n--- DIAGNOSIS ---\n`;
    avs += `${note.diagnosis || "See provider notes"}\n`;
    avs += `\n--- TREATMENT PLAN ---\n`;
    avs += `${note.treatment_plan || "See provider notes"}\n`;
    avs += `\n--- CURRENT MEDICATIONS ---\n`;
    if (rxData && rxData.length > 0) {
      rxData.forEach(rx => { avs += `• ${rx.medication_name} ${rx.dosage} - ${rx.frequency}\n`; if (rx.instructions) avs += `  Instructions: ${rx.instructions}\n`; });
    } else {
      avs += `No active prescriptions on file.\n`;
    }
    avs += `\n--- PENDING LABS/ORDERS ---\n`;
    if (labData && labData.length > 0) {
      labData.forEach(l => { avs += `• ${l.test_name} (${l.status})\n`; });
    } else {
      avs += `No pending orders.\n`;
    }
    avs += `\n--- FOLLOW-UP ---\n`;
    avs += note.follow_up_date ? `Follow-up: ${formatDocumentCalendarDate(note.follow_up_date)}\n` : `As directed by your provider.\n`;
    avs += `\n--- PATIENT INSTRUCTIONS ---\n`;
    avs += `If you have questions or concerns, please contact our office.\nFor emergencies, call 911.\n`;

    setAvsContent(avs);
    setGenerating(false);
  };

  const selectedNote = notes.find(n => n.id === selectedNoteId);

  const buildNoteForPdf = (): PatientNote | null => {
    const note = selectedNote;
    if (!note) return null;
    return {
      id: note.id,
      patientId: note.patient_id,
      patientName: note.patient_name || "Unnamed Patient",
      chiefComplaint: note.chief_complaint || "Not specified",
      notes: note.notes || "No note content available.",
      diagnosis: note.diagnosis || undefined,
      treatmentPlan: note.treatment_plan || undefined,
      followUpDate: note.follow_up_date ? new Date(note.follow_up_date) : undefined,
      createdAt: new Date(note.created_at || Date.now()),
      updatedAt: new Date(note.updated_at || Date.now()),
    };
  };

  const handleDownloadPdf = async () => {
    const pdfNote = buildNoteForPdf();
    if (!pdfNote || !avsContent) return;
    if (!confirmAiDraftReview(avsNeedsReview, false)) return;
    const record = generateClinicalNotePdf({ note: pdfNote, format: "after-visit-summary", avsContent });
    await logAction({
      action: "export",
      tableName: "patient_notes",
      recordId: pdfNote.id,
      patientId: pdfNote.patientId,
      patientName: pdfNote.patientName,
      newValues: {
        template: record.template,
        templateLabel: record.templateLabel,
        fileName: record.fileName,
        exportedAt: record.exportedAt,
        source: "auto-avs",
      },
    });
    toast.success("AVS PDF downloaded");
  };

  const handlePrint = () => {
    if (!confirmAiDraftReview(avsNeedsReview, false)) return;
    const win = window.open("", "_blank");
    if (win) {
      // avsContent is assembled from patient/note/lab fields (generateAVS
      // above) and is user-editable plain text before this point, but the
      // popup it's written into is same-origin — see src/lib/htmlEscape.ts.
      win.document.write(`<pre style="font-family: monospace; padding: 20px;">${escapeHtml(avsContent)}</pre>`);
      win.document.close();
      win.print();
    }
  };

  const handleSaveToHistory = () => {
    const note = notes.find(n => n.id === selectedNoteId);
    if (!note) return;
    setGeneratedList(prev => [...prev, {
      noteId: selectedNoteId,
      patientName: note.patient_name,
      date: format(new Date(), "MM/dd/yyyy HH:mm"),
      content: avsContent,
    }]);
    // The list is component state and is gone on navigation, so this does
    // not claim to have saved anything durable.
    toast.success("Added to this session's list — print or copy it to keep it");
  };

  return (
    <div className="flex-1 overflow-auto p-4 md:p-6 space-y-6">
      <div>
        <h1 className="text-xl md:text-2xl font-bold text-foreground flex items-center gap-2">
          <FileText className="w-5 h-5 md:w-6 md:h-6 text-primary flex-shrink-0" /> <span className="truncate">Automated After-Visit Summary</span>
        </h1>
        <p className="text-muted-foreground">Auto-generate visit summaries from clinical notes</p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Card>
          <CardHeader><CardTitle>Generate AVS</CardTitle></CardHeader>
          <CardContent className="space-y-4">
            <div>
              <Select value={selectedNoteId} onValueChange={setSelectedNoteId}>
                <SelectTrigger><SelectValue placeholder="Select a clinical note" /></SelectTrigger>
                <SelectContent>
                  {notes.map(n => (
                    <SelectItem key={n.id} value={n.id}>
                      {n.patient_name} — {n.chief_complaint?.substring(0, 40) || "Note"} ({format(new Date(n.updated_at), "MM/dd")})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <Button onClick={generateAVS} disabled={!selectedNoteId || generating} className="w-full">
              {generating ? "Generating..." : "Generate AVS"}
            </Button>
            {avsContent && (
              <>
                <Textarea value={avsContent} onChange={e => setAvsContent(e.target.value)} rows={20} className="font-mono text-xs" />
                <div className="flex gap-2">
                  <Button variant="outline" onClick={handleDownloadPdf}><FileDown className="w-4 h-4 mr-2" /> PDF</Button>
                  <Button variant="outline" onClick={handlePrint}><Printer className="w-4 h-4 mr-2" /> Print</Button>
                  <Button variant="outline" onClick={handleSaveToHistory}><CheckCircle className="w-4 h-4 mr-2" /> Save</Button>
                </div>
              </>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle>AVS History</CardTitle></CardHeader>
          <CardContent>
            {generatedList.length === 0 ? (
              <p className="text-muted-foreground">No AVS documents generated yet this session.</p>
            ) : (
              <div className="space-y-3">
                {generatedList.map((item, i) => (
                  <div key={i} className="p-3 border rounded-lg space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="font-medium">{item.patientName}</span>
                      <Badge variant="secondary">{item.date}</Badge>
                    </div>
                    <Button size="sm" variant="ghost" onClick={() => setAvsContent(item.content)}>View</Button>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
