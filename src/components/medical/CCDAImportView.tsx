import { useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { toast } from "sonner";
import { Share2, FileText, Upload, CheckCircle } from "lucide-react";
import { parseCCDA, SAMPLE_CCDA, type CCDAData } from "@/utils/ccdaImporter";

export function CCDAImportView() {
  const [rawXml, setRawXml] = useState("");
  const [parsed, setParsed] = useState<CCDAData | null>(null);
  const [importHistory, setImportHistory] = useState<{ patient: string; sections: string[]; date: string }[]>([]);

  const handleParse = () => {
    const result = parseCCDA(rawXml);
    if (!result) { toast.error("Failed to parse C-CDA document"); return; }
    setParsed(result);
    toast.success("C-CDA document parsed successfully");
  };

  const handleLoadSample = () => {
    setRawXml(SAMPLE_CCDA);
    setParsed(null);
  };

  const handleImport = () => {
    if (!parsed) return;
    const sections: string[] = [];
    if (parsed.problems.length) sections.push(`${parsed.problems.length} problems`);
    if (parsed.medications.length) sections.push(`${parsed.medications.length} medications`);
    if (parsed.allergies.length) sections.push(`${parsed.allergies.length} allergies`);
    if (parsed.immunizations.length) sections.push(`${parsed.immunizations.length} immunizations`);
    if (parsed.labResults.length) sections.push(`${parsed.labResults.length} lab results`);

    setImportHistory(prev => [...prev, {
      patient: `${parsed.patient.firstName} ${parsed.patient.lastName}`,
      sections,
      date: new Date().toLocaleString(),
    }]);
    // Previously "Patient data imported (demo mode — data review only)". The
    // parenthetical was accurate and the headline was not, and a clinician
    // skimming a toast reads the headline.
    toast.success("Document parsed for review — nothing was written to the chart");
    setParsed(null);
    setRawXml("");
  };

  return (
    <div className="flex-1 overflow-auto p-4 md:p-6 space-y-6">
      <div>
        <h1 className="text-xl md:text-2xl font-bold text-foreground flex items-center gap-2">
          <Share2 className="w-5 h-5 md:w-6 md:h-6 text-primary flex-shrink-0" /> C-CDA Import
        </h1>
        <p className="text-muted-foreground">Import patient records from other EHR systems via C-CDA XML</p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Card>
          <CardHeader>
            <div className="flex items-center justify-between">
              <CardTitle>C-CDA XML Input</CardTitle>
              <Button variant="outline" size="sm" onClick={handleLoadSample}><FileText className="w-4 h-4 mr-2" /> Load Sample</Button>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            <Textarea value={rawXml} onChange={e => setRawXml(e.target.value)} rows={15} placeholder="Paste C-CDA XML document here..." className="font-mono text-xs" />
            <Button onClick={handleParse} disabled={!rawXml.trim()} className="w-full">Parse Document</Button>
          </CardContent>
        </Card>

        <div className="space-y-6">
          {parsed && (
            <Card>
              <CardHeader><CardTitle>Parsed Patient Data</CardTitle></CardHeader>
              <CardContent className="space-y-4">
                <div className="grid grid-cols-2 gap-2 text-sm">
                  <div><span className="text-muted-foreground">Name:</span> <span className="font-medium">{parsed.patient.firstName} {parsed.patient.lastName}</span></div>
                  <div><span className="text-muted-foreground">DOB:</span> {parsed.patient.dob}</div>
                  <div><span className="text-muted-foreground">Gender:</span> {parsed.patient.gender}</div>
                </div>

                <Tabs defaultValue="problems">
                  <TabsList className="flex flex-wrap h-auto gap-1 w-full">
                    <TabsTrigger value="problems" className="text-xs flex-1 min-w-[60px]">Problems ({parsed.problems.length})</TabsTrigger>
                    <TabsTrigger value="meds" className="text-xs flex-1 min-w-[60px]">Meds ({parsed.medications.length})</TabsTrigger>
                    <TabsTrigger value="allergies" className="text-xs flex-1 min-w-[60px]">Allergies ({parsed.allergies.length})</TabsTrigger>
                    <TabsTrigger value="imm" className="text-xs flex-1 min-w-[60px]">Imm ({parsed.immunizations.length})</TabsTrigger>
                    <TabsTrigger value="labs" className="text-xs flex-1 min-w-[60px]">Labs ({parsed.labResults.length})</TabsTrigger>
                  </TabsList>
                  <TabsContent value="problems">
                    {parsed.problems.length === 0 ? <p className="text-muted-foreground text-sm">None found</p> : (
                      <Table><TableBody>{parsed.problems.map((p, i) => (
                        <TableRow key={i}><TableCell>{p.name}</TableCell><TableCell><Badge variant="outline">{p.code}</Badge></TableCell></TableRow>
                      ))}</TableBody></Table>
                    )}
                  </TabsContent>
                  <TabsContent value="meds">
                    {parsed.medications.length === 0 ? <p className="text-muted-foreground text-sm">None found</p> : (
                      <Table><TableBody>{parsed.medications.map((m, i) => (
                        <TableRow key={i}><TableCell>{m.name}</TableCell><TableCell><Badge variant="secondary">{m.status}</Badge></TableCell></TableRow>
                      ))}</TableBody></Table>
                    )}
                  </TabsContent>
                  <TabsContent value="allergies">
                    {parsed.allergies.length === 0 ? <p className="text-muted-foreground text-sm">None found</p> : (
                      <Table><TableBody>{parsed.allergies.map((a, i) => (
                        <TableRow key={i}><TableCell>{a.substance}</TableCell></TableRow>
                      ))}</TableBody></Table>
                    )}
                  </TabsContent>
                  <TabsContent value="imm">
                    {parsed.immunizations.length === 0 ? <p className="text-muted-foreground text-sm">None found</p> : (
                      <Table><TableBody>{parsed.immunizations.map((im, i) => (
                        <TableRow key={i}><TableCell>{im.vaccine}</TableCell><TableCell>{im.date}</TableCell></TableRow>
                      ))}</TableBody></Table>
                    )}
                  </TabsContent>
                  <TabsContent value="labs">
                    {parsed.labResults.length === 0 ? <p className="text-muted-foreground text-sm">None found</p> : (
                      <Table><TableBody>{parsed.labResults.map((l, i) => (
                        <TableRow key={i}><TableCell>{l.testName}</TableCell><TableCell>{l.value} {l.unit}</TableCell></TableRow>
                      ))}</TableBody></Table>
                    )}
                  </TabsContent>
                </Tabs>

                <Button onClick={handleImport} className="w-full"><Upload className="w-4 h-4 mr-2" /> Import Patient Data</Button>
              </CardContent>
            </Card>
          )}

          <Card>
            <CardHeader><CardTitle>Import History</CardTitle></CardHeader>
            <CardContent>
              {importHistory.length === 0 ? (
                <p className="text-muted-foreground">No imports this session.</p>
              ) : (
                <div className="space-y-2">
                  {importHistory.map((h, i) => (
                    <div key={i} className="flex items-center justify-between p-2 border rounded">
                      <div className="flex items-center gap-2"><CheckCircle className="w-4 h-4 text-primary" /> <span>{h.patient}</span></div>
                      <div className="text-xs text-muted-foreground">{h.sections.join(", ")} • {h.date}</div>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
