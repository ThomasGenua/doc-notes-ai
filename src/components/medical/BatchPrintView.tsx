import { confirmAiDraftReview } from '@/lib/aiDraftReview';
import { useState, useEffect } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { api } from "@/lib/api/client";
import { useAuth } from "@/hooks/useAuth";
import { useAuditLog } from "@/hooks/useAuditLog";
import { toast } from "sonner";
import { FileDown, Printer } from "lucide-react";
import { format } from "date-fns";
import { generateClinicalNotePdf, ClinicalNotePdfFormat, CLINICAL_PDF_TEMPLATES } from "@/utils/pdfGenerator";
import { PatientNote } from "@/types/medical";
import { fromDbStatus } from "@/lib/noteStatus";
import { TableSkeleton } from "@/components/TableSkeleton";
import { escapeHtml } from "@/lib/htmlEscape";

type DocType = "notes" | "prescriptions" | "lab_results" | "referrals";

const NOTE_COLUMNS = "id, patient_id, patient_name, chief_complaint, notes, diagnosis, treatment_plan, follow_up_date, created_at, updated_at, status, signed_at, signed_by, ai_draft, transcript, regenerated_at";
const NON_PRINTED_FIELDS = new Set(["id", "patient_id", "signed_by", "ai_draft", "transcript", "regenerated_at"]);

export function BatchPrintView() {
  const { user } = useAuth();
  const { logAction } = useAuditLog();
  const [docType, setDocType] = useState<DocType>("notes");
  const [pdfTemplate, setPdfTemplate] = useState<ClinicalNotePdfFormat>("clinical-summary");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [documents, setDocuments] = useState<any[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(false);

  const fetchDocuments = async () => {
    if (!user) return;
    setLoading(true);
    setSelected(new Set());

    let query: any;
    switch (docType) {
      case "notes":
        query = api.from("patient_notes").select(NOTE_COLUMNS).eq("physician_id", user.id);
        if (dateFrom) query = query.gte("created_at", dateFrom);
        if (dateTo) query = query.lte("created_at", dateTo + "T23:59:59");
        break;
      case "prescriptions":
        query = api.from("prescriptions").select("id, patient_name, medication_name, dosage, created_at").eq("physician_id", user.id);
        if (dateFrom) query = query.gte("created_at", dateFrom);
        if (dateTo) query = query.lte("created_at", dateTo + "T23:59:59");
        break;
      case "lab_results":
        query = api.from("lab_results").select("id, patient_name, test_name, test_date, value, unit").eq("physician_id", user.id);
        if (dateFrom) query = query.gte("test_date", dateFrom);
        if (dateTo) query = query.lte("test_date", dateTo);
        break;
      case "referrals":
        query = api.from("referrals").select("id, patient_name, specialist_name, specialty, created_at").eq("physician_id", user.id);
        if (dateFrom) query = query.gte("created_at", dateFrom);
        if (dateTo) query = query.lte("created_at", dateTo + "T23:59:59");
        break;
      default:
        query = api.from("patient_notes").select(NOTE_COLUMNS).eq("physician_id", user.id);
    }

    const { data } = await query.order("created_at", { ascending: false }).limit(100);
    if (data) setDocuments(data);
    setLoading(false);
  };

  useEffect(() => { if (user) fetchDocuments(); }, [user, docType]);

  const toggleSelect = (id: string) => {
    setSelected(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };

  const selectAll = () => {
    if (selected.size === documents.length) setSelected(new Set());
    else setSelected(new Set(documents.map(d => d.id)));
  };

  const handleExportPdfs = async () => {
    const selectedDocs = documents.filter(d => selected.has(d.id));
    if (selectedDocs.length === 0) { toast.error("No documents selected"); return; }
    if (docType === 'notes' && !confirmAiDraftReview(selectedDocs.some(doc =>
      Boolean(doc.ai_draft || doc.transcript || doc.regenerated_at) && !doc.signed_at && doc.status !== 'approved'), false)) return;
    if (docType !== "notes") { toast.error("PDF template export is currently available for notes."); return; }

    for (const doc of selectedDocs) {
      const note: PatientNote = {
        id: doc.id,
        patientId: doc.patient_id,
        signedAt: doc.signed_at ? new Date(doc.signed_at) : undefined,
        signedBy: doc.signed_by ?? undefined,
        status: fromDbStatus(doc.status),
        patientName: doc.patient_name || "Unnamed Patient",
        chiefComplaint: doc.chief_complaint || "Not specified",
        notes: doc.notes || "No note content available.",
        diagnosis: doc.diagnosis || undefined,
        treatmentPlan: doc.treatment_plan || undefined,
        followUpDate: doc.follow_up_date ? new Date(doc.follow_up_date) : undefined,
        createdAt: new Date(doc.created_at || Date.now()),
        updatedAt: new Date(doc.updated_at || doc.created_at || Date.now()),
      };
      const physicianName = user && note.signedBy === user.id ? user.user_metadata?.full_name : undefined;
      const record = generateClinicalNotePdf({ note, physicianName, format: pdfTemplate });
      await logAction({
        action: "export",
        tableName: "patient_notes",
        recordId: note.id,
        patientId: note.patientId,
        newValues: {
          template: record.template,
          templateLabel: record.templateLabel,
          exportedAt: record.exportedAt,
          source: "batch-print",
        },
      });
    }

    toast.success(`Exported ${selectedDocs.length} PDF document(s)`);
  };

  const handlePrint = () => {
    const selectedDocs = documents.filter(d => selected.has(d.id));
    if (selectedDocs.length === 0) { toast.error("No documents selected"); return; }
    if (docType === 'notes' && !confirmAiDraftReview(selectedDocs.some(doc =>
      Boolean(doc.ai_draft || doc.transcript || doc.regenerated_at) && !doc.signed_at && doc.status !== 'approved'), false)) return;

    const win = window.open("", "_blank");
    if (!win) return;

    let html = `<html><head><style>body{font-family:sans-serif;padding:20px} .doc{page-break-after:always;margin-bottom:40px;border-bottom:1px solid #ccc;padding-bottom:20px} table{width:100%;border-collapse:collapse} td,th{padding:8px;border:1px solid #ddd;text-align:left}</style></head><body>`;
    selectedDocs.forEach(doc => {
      html += `<div class="doc"><h2>${docType.replace("_", " ").toUpperCase()}</h2><table>`;
      Object.entries(doc).forEach(([k, v]) => {
        // `v` is a row value, not a column name — for lab_results in
        // particular it can be a test name, unit or reference range that
        // arrived through the HL7 interop route with no character
        // restriction (server/src/interop/routes.ts). Written into a
        // same-origin popup via document.write below, so unescaped it is
        // stored XSS on the app's own origin.
        if (!NON_PRINTED_FIELDS.has(k)) html += `<tr><th>${k.replace(/_/g, " ")}</th><td>${v ? escapeHtml(v) : "—"}</td></tr>`;
      });
      html += `</table></div>`;
    });
    html += `</body></html>`;

    win.document.write(html);
    win.document.close();
    win.print();
    toast.success(`Printing ${selectedDocs.length} document(s)`);
  };

  const getDisplayField = (doc: any) => {
    if (docType === "notes") return doc.chief_complaint || "Clinical note";
    if (docType === "prescriptions") return `${doc.medication_name} ${doc.dosage}`;
    if (docType === "lab_results") return `${doc.test_name}: ${doc.value || "—"} ${doc.unit || ""}`;
    if (docType === "referrals") return `${doc.specialist_name} (${doc.specialty})`;
    return doc.id;
  };

  return (
    <div className="flex-1 overflow-auto p-4 md:p-6 space-y-6">
      <div>
        <h1 className="text-xl md:text-2xl font-bold text-foreground flex items-center gap-2">
          <Printer className="w-5 h-5 md:w-6 md:h-6 text-primary flex-shrink-0" /> <span className="truncate">Batch Document Printing</span>
        </h1>
        <p className="text-muted-foreground">Select and print multiple documents at once</p>
      </div>

      <Card>
        <CardHeader><CardTitle>Filters</CardTitle></CardHeader>
        <CardContent className="flex gap-3 flex-wrap items-end">
          <div className="w-full sm:w-auto">
            <Label>Document Type</Label>
            <Select value={docType} onValueChange={v => setDocType(v as DocType)}>
              <SelectTrigger className="w-full sm:w-48"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="notes">Clinical Notes</SelectItem>
                <SelectItem value="prescriptions">Prescriptions</SelectItem>
                <SelectItem value="lab_results">Lab Results</SelectItem>
                <SelectItem value="referrals">Referral Letters</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="w-full sm:w-auto"><Label>From</Label><Input type="date" value={dateFrom} onChange={e => setDateFrom(e.target.value)} /></div>
          <div className="w-full sm:w-auto"><Label>To</Label><Input type="date" value={dateTo} onChange={e => setDateTo(e.target.value)} /></div>
          {docType === "notes" && (
            <div className="w-full sm:w-auto">
              <Label>PDF Template</Label>
              <Select value={pdfTemplate} onValueChange={v => setPdfTemplate(v as ClinicalNotePdfFormat)}>
                <SelectTrigger className="w-full sm:w-60"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {CLINICAL_PDF_TEMPLATES.map(template => (
                    <SelectItem key={template.id} value={template.id}>{template.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          <Button variant="outline" onClick={fetchDocuments}>Apply</Button>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <CardTitle>Documents ({documents.length})</CardTitle>
            <div className="flex gap-2">
              <Button variant="outline" size="sm" onClick={selectAll} className="text-xs">
                {selected.size === documents.length ? "Deselect All" : "Select All"}
              </Button>
              {docType === "notes" && (
                <Button variant="outline" size="sm" onClick={handleExportPdfs} disabled={selected.size === 0} className="text-xs">
                  <FileDown className="w-4 h-4 mr-1" /> PDFs ({selected.size})
                </Button>
              )}
              <Button size="sm" onClick={handlePrint} disabled={selected.size === 0} className="text-xs">
                <Printer className="w-4 h-4 mr-1" /> Print ({selected.size})
              </Button>
            </div>
          </div>
        </CardHeader>
        <CardContent>
          {loading ? <TableSkeleton rows={4} /> : documents.length === 0 ? (
            <p className="text-muted-foreground">No documents found.</p>
          ) : (
            <div className="overflow-x-auto"><Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-10"></TableHead>
                  <TableHead>Patient</TableHead>
                  <TableHead>Details</TableHead>
                  <TableHead>Date</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {documents.map(doc => (
                  <TableRow key={doc.id} className="cursor-pointer" onClick={() => toggleSelect(doc.id)}>
                    <TableCell><Checkbox checked={selected.has(doc.id)} /></TableCell>
                    <TableCell className="font-medium">{doc.patient_name}</TableCell>
                    <TableCell>{getDisplayField(doc)}</TableCell>
                    <TableCell>{format(new Date(doc.created_at || doc.test_date), "MM/dd/yyyy")}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table></div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
