import { useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { toast } from "sonner";
import { FlaskConical, FileText, Upload, CheckCircle, Copy } from "lucide-react";
import { parseHL7, SAMPLE_HL7, parseHL7Batch, parseHL7Document, SAMPLE_HL7_OLIS_BATCH, SAMPLE_HL7_HRM_REPORT, type HL7Message, type HL7Document } from "@/utils/hl7Parser";
import { validateHL7, buildAck, type HL7ValidationResult } from "@/utils/hl7Ack";

export function HL7LabInterfaceView() {
  const { user } = useAuth();
  const [rawMessage, setRawMessage] = useState("");
  const [parsed, setParsed] = useState<HL7Message | null>(null);
  // Every OBR group in the message. OLIS routinely sends several orders in
  // one ORU; importing only the first is how results get lost quietly.
  const [batch, setBatch] = useState<HL7Message[]>([]);
  const [hl7Doc, setHl7Doc] = useState<HL7Document | null>(null);
  const [ack, setAck] = useState<{ result: HL7ValidationResult; text: string } | null>(null);
  const [importing, setImporting] = useState(false);
  const [importHistory, setImportHistory] = useState<{ patient: string; tests: number; date: string }[]>([]);

  const handleParse = async () => {
    const validation = validateHL7(rawMessage);
    const ackText = buildAck(validation);
    setAck({ result: validation, text: ackText });
    if (user) {
      // Checked. This write was refused for every user — the table had no
      // entry in the server's authz registry — and because the error was
      // discarded, the screen reported a parsed message and a generated ACK
      // while no record of either was kept.
      const { error: logError } = await supabase.from("hl7_message_log").insert({
        physician_id: user.id,
        message_id: validation.messageId || null,
        message_type: validation.messageType || null,
        sending_facility: validation.sendingFacility || null,
        ack_code: validation.ackCode,
        ack_message: validation.issues.map(i => i.message).join("; ") || null,
        raw_excerpt: rawMessage.substring(0, 500),
      });
      if (logError) {
        toast.error("Message processed, but not logged", {
          description: `The ACK trail for this message was not recorded: ${logError.message}`,
        });
      }
    }
    const result = parseHL7(rawMessage);
    if (!result || validation.ackCode === "AR") {
      toast.error("HL7 message rejected — see ACK details");
      setParsed(null);
      setBatch([]);
      setHl7Doc(null);
      return;
    }

    // A document message (MDM — the shape HRM delivers hospital reports in)
    // has no results to import; show the report instead of an empty table.
    const doc = parseHL7Document(rawMessage);
    if (doc) {
      setHl7Doc(doc);
      setParsed(null);
      setBatch([]);
      if (validation.ackCode === "AE") toast.warning("Parsed with errors — review ACK");
      else toast.success(`${doc.documentType || 'Document'} report parsed`);
      return;
    }

    const groups = parseHL7Batch(rawMessage);
    setHl7Doc(null);
    setBatch(groups);
    setParsed(groups[0] ?? result);
    if (validation.ackCode === "AE") toast.warning("Parsed with errors — review ACK");
    else if (groups.length > 1) toast.success(`Parsed ${groups.length} orders in one message`);
    else toast.success("Message parsed and ACK^AA generated");
  };

  const handleLoadSample = () => {
    setRawMessage(SAMPLE_HL7);
    setParsed(null);
    setBatch([]);
    setHl7Doc(null);
    setAck(null);
  };

  const handleLoadOlisSample = () => {
    setRawMessage(SAMPLE_HL7_OLIS_BATCH);
    setParsed(null);
    setBatch([]);
    setHl7Doc(null);
    setAck(null);
  };

  const handleLoadHrmSample = () => {
    setRawMessage(SAMPLE_HL7_HRM_REPORT);
    setParsed(null);
    setBatch([]);
    setHl7Doc(null);
    setAck(null);
  };

  const handleImport = async () => {
    const groups = batch.length > 0 ? batch : parsed ? [parsed] : [];
    const totalResults = groups.reduce((n, g) => n + g.obx.length, 0);
    if (!user || totalResults === 0) return;
    setImporting(true);

    const results = groups.flatMap(group =>
      group.obx.map(obx => ({
        physician_id: user.id,
        patient_name: group.pid.patientName || "Unknown",
        test_name: obx.testName,
        test_date: group.obr.resultDate || new Date().toISOString().split("T")[0],
        value: obx.value ? parseFloat(obx.value) || null : null,
        unit: obx.unit || null,
        reference_range: obx.referenceRange || null,
        is_abnormal: obx.abnormalFlag !== "" && obx.abnormalFlag !== "N",
        notes: `Imported via HL7 from ${group.msh.sendingFacility}${group.obr.testName ? ` (${group.obr.testName})` : ""}`,
      })),
    );

    const { error } = await supabase.from("lab_results").insert(results);
    if (error) { toast.error("Failed to import results"); setImporting(false); return; }

    setImportHistory(prev => [...prev, {
      patient: groups[0]?.pid.patientName ?? "Unknown",
      tests: totalResults,
      date: new Date().toLocaleString(),
    }]);
    toast.success(`Imported ${totalResults} lab results across ${groups.length} order(s)`);
    setParsed(null);
    setBatch([]);
    setRawMessage("");
    setImporting(false);
  };

  return (
    <div className="flex-1 overflow-auto p-4 md:p-6 space-y-6">
      <div>
        <h1 className="text-xl md:text-2xl font-bold text-foreground flex items-center gap-2">
          <FlaskConical className="w-5 h-5 md:w-6 md:h-6 text-primary flex-shrink-0" /> HL7 Lab Interface
        </h1>
        <p className="text-muted-foreground">Parse and import HL7 v2 lab results (single messages or OLIS-style multi-order batches) and HRM document messages</p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Card>
          <CardHeader>
            <div className="flex items-center justify-between flex-wrap gap-2">
              <CardTitle>HL7 Message Input</CardTitle>
              <div className="flex gap-1">
                <Button variant="outline" size="sm" onClick={handleLoadSample}><FileText className="w-4 h-4 mr-1" /> Sample</Button>
                <Button variant="outline" size="sm" onClick={handleLoadOlisSample}>OLIS batch</Button>
                <Button variant="outline" size="sm" onClick={handleLoadHrmSample}>HRM report</Button>
              </div>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            <Textarea value={rawMessage} onChange={e => setRawMessage(e.target.value)} rows={15} placeholder="Paste HL7 v2 ORU^R01 message here..." className="font-mono text-xs" />
            <Button onClick={handleParse} disabled={!rawMessage.trim()} className="w-full">Parse Message</Button>
          </CardContent>
        </Card>

        <div className="space-y-6">
          {ack && (
            <Card>
              <CardHeader>
                <div className="flex items-center justify-between">
                  <CardTitle className="flex items-center gap-2">
                    HL7 ACK
                    <Badge variant={ack.result.ackCode === "AA" ? "default" : ack.result.ackCode === "AE" ? "secondary" : "destructive"}>
                      {ack.result.ackCode}
                    </Badge>
                  </CardTitle>
                  <Button variant="ghost" size="sm" onClick={() => { navigator.clipboard.writeText(ack.text); toast.success("ACK copied"); }}>
                    <Copy className="w-3 h-3 mr-1" />Copy
                  </Button>
                </div>
              </CardHeader>
              <CardContent className="space-y-3">
                {ack.result.issues.length > 0 && (
                  <ul className="text-xs space-y-1">
                    {ack.result.issues.map((iss, i) => (
                      <li key={i} className={iss.severity === "error" ? "text-destructive" : "text-muted-foreground"}>
                        [{iss.severity}] {iss.segment}{iss.field ? `-${iss.field}` : ""}: {iss.message}
                      </li>
                    ))}
                  </ul>
                )}
                <pre className="text-xs bg-muted p-2 rounded font-mono overflow-x-auto whitespace-pre-wrap">{ack.text}</pre>
              </CardContent>
            </Card>
          )}

          {hl7Doc && (
            <Card>
              <CardHeader><CardTitle>Document Report ({hl7Doc.documentType || 'MDM'})</CardTitle></CardHeader>
              <CardContent className="space-y-3">
                <div className="grid grid-cols-2 gap-2 text-sm">
                  <div><span className="text-muted-foreground">Patient:</span> <span className="font-medium">{hl7Doc.pid.patientName}</span></div>
                  <div><span className="text-muted-foreground">DOB:</span> {hl7Doc.pid.dateOfBirth}</div>
                  <div><span className="text-muted-foreground">Facility:</span> {hl7Doc.msh.sendingFacility}</div>
                  <div><span className="text-muted-foreground">Date:</span> {hl7Doc.documentDate || hl7Doc.msh.dateTime}</div>
                </div>
                <pre className="text-xs bg-muted p-3 rounded whitespace-pre-wrap max-h-64 overflow-y-auto">{hl7Doc.text}</pre>
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <Button variant="outline" size="sm" onClick={() => { navigator.clipboard.writeText(hl7Doc.text); toast.success("Report text copied"); }}>
                    <Copy className="w-3 h-3 mr-1" /> Copy report text
                  </Button>
                  <p className="text-xs text-muted-foreground">
                    Live HRM delivery requires OntarioMD enrolment; this parses reports you receive.
                  </p>
                </div>
              </CardContent>
            </Card>
          )}

          {parsed && (
            <Card>
              <CardHeader>
                <CardTitle>
                  Parsed Results{batch.length > 1 ? ` — ${batch.length} orders` : ''}
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="grid grid-cols-2 gap-2 text-sm">
                  <div><span className="text-muted-foreground">Patient:</span> <span className="font-medium">{parsed.pid.patientName}</span></div>
                  <div><span className="text-muted-foreground">DOB:</span> {parsed.pid.dateOfBirth}</div>
                  <div><span className="text-muted-foreground">Gender:</span> {parsed.pid.gender}</div>
                  <div><span className="text-muted-foreground">Facility:</span> {parsed.msh.sendingFacility}</div>
                  <div><span className="text-muted-foreground">Panel:</span> {batch.length > 1 ? batch.map(g => g.obr.testName).join('; ') : parsed.obr.testName}</div>
                  <div><span className="text-muted-foreground">Date:</span> {parsed.obr.resultDate}</div>
                </div>

                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Test</TableHead><TableHead>Value</TableHead><TableHead>Unit</TableHead><TableHead>Range</TableHead><TableHead>Flag</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {(batch.length > 0 ? batch : [parsed]).flatMap((group, gi) =>
                      group.obx.map((obx, i) => (
                        <TableRow key={`${gi}-${i}`}>
                          <TableCell className="font-medium">{obx.testName}</TableCell>
                          <TableCell>{obx.value}</TableCell>
                          <TableCell>{obx.unit}</TableCell>
                          <TableCell className="text-muted-foreground">{obx.referenceRange}</TableCell>
                          <TableCell>
                            <Badge variant={obx.abnormalFlag && obx.abnormalFlag !== "N" ? "destructive" : "secondary"}>
                              {obx.abnormalFlag || "N"}
                            </Badge>
                          </TableCell>
                        </TableRow>
                      )),
                    )}
                  </TableBody>
                </Table>

                <Button onClick={handleImport} disabled={importing} className="w-full">
                  <Upload className="w-4 h-4 mr-2" /> Import {(batch.length > 0 ? batch : [parsed]).reduce((n, g) => n + g.obx.length, 0)} Results
                </Button>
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
                      <div className="text-sm text-muted-foreground">{h.tests} tests • {h.date}</div>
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
