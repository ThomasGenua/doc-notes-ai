import { useState, useCallback } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Progress } from "@/components/ui/progress";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Badge } from "@/components/ui/badge";
import { Upload, FileSpreadsheet, CheckCircle2, AlertTriangle, X } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { useUiTranslation } from "@/hooks/useUiTranslation";
import { toast } from "sonner";
import {
  checkImportRows,
  detectMapping,
  EMPTY_MAPPING,
  IMPORT_FIELDS,
  importOutcome,
  parseCsv,
  type CheckedRow,
  type ColumnMapping,
  type ImportField,
  type ImportSummary,
  type RefusedRow,
  type RowProblem,
} from "@/lib/patientCsv";

interface PatientImportDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onImportComplete: () => void;
}

type CSVRow = Record<string, string>;

/**
 * Column headers the auto-detection below recognises in the file. They name
 * columns in the CSV, so they are shown as written in every interface language;
 * only the sentence around them is translated.
 */
const EXPECTED_CSV_COLUMNS = [
  { header: 'First Name', required: true },
  { header: 'Last Name', required: true },
  { header: 'Date of Birth', required: false },
  { header: 'Gender', required: false },
  { header: 'Phone', required: false },
  { header: 'Email', required: false },
  { header: 'Address', required: false },
] as const;

export function PatientImportDialog({ open, onOpenChange, onImportComplete }: PatientImportDialogProps) {
  const { user } = useAuth();
  const ui = useUiTranslation();
  const [step, setStep] = useState<'upload' | 'mapping' | 'preview' | 'importing' | 'done'>('upload');
  const [csvData, setCsvData] = useState<CSVRow[]>([]);
  const [headers, setHeaders] = useState<string[]>([]);
  const [readFailed, setReadFailed] = useState(false);
  const [mapping, setMapping] = useState<ColumnMapping>({ ...EMPTY_MAPPING });
  const [checked, setChecked] = useState<CheckedRow[]>([]);
  const [importProgress, setImportProgress] = useState(0);
  const [importedCount, setImportedCount] = useState(0);
  const [summary, setSummary] = useState<ImportSummary | null>(null);

  const valid = checked.filter((row) => row.problems.length === 0);
  const invalid = checked.filter((row) => row.problems.length > 0);

  const handleFileUpload = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onerror = () => setReadFailed(true);
    reader.onload = (event) => {
      const { headers, rows } = parseCsv(String(event.target?.result ?? ''));
      if (headers.length === 0) {
        setReadFailed(true);
        return;
      }
      setReadFailed(false);
      setHeaders(headers);
      setCsvData(rows);
      setMapping(detectMapping(headers));
      setStep('mapping');
    };
    reader.readAsText(file);
  }, []);

  const problemText = (problem: RowProblem) => {
    switch (problem) {
      case 'firstNameMissing': return ui('First name is required');
      case 'lastNameMissing': return ui('Last name is required');
      case 'dobFormat': return ui('Date of birth must be written YYYY-MM-DD, and be a real date');
      case 'dobFuture': return ui('Date of birth cannot be in the future');
    }
  };

  const handlePreview = () => {
    setChecked(checkImportRows(csvData, mapping));
    setStep('preview');
  };

  const handleImport = async () => {
    if (!user) return;
    setStep('importing');
    setImportProgress(0);
    setImportedCount(0);

    const total = valid.length;
    let imported = 0;
    const refused: RefusedRow[] = [];

    for (const [index, row] of valid.entries()) {
      const { record } = row;
      const { error } = await supabase.from('patients').insert({
        physician_id: user.id,
        first_name: record.firstName,
        last_name: record.lastName,
        // Checked above to be YYYY-MM-DD and a real, past date.
        date_of_birth: record.dateOfBirth || null,
        gender: record.gender || null,
        phone: record.phone || null,
        email: record.email || null,
        address: record.address || null,
      });
      if (error) {
        refused.push({ line: row.line, name: `${record.firstName} ${record.lastName}`, reason: error.message });
      } else {
        imported++;
        setImportedCount(imported);
      }
      setImportProgress(Math.round(((index + 1) / total) * 100));
    }

    const result: ImportSummary = { imported, refused, total: checked.length };
    setSummary(result);
    if (imported > 0) onImportComplete();

    const outcome = importOutcome(result);
    if (outcome === 'all') {
      toast.success(ui('Imported {imported} of {total} patients', { imported, total: result.total }));
      onOpenChange(false);
      resetDialog();
      return;
    }
    // Part or none: stay on the list of what was not imported. A green toast
    // over a file that produced no patients is how a clinician learns their
    // whole list is missing a week later.
    if (outcome === 'none') {
      toast.error(ui('No patients were imported'), { description: ui('See the rows that were not imported.') });
    } else {
      toast.warning(ui('Imported {imported} of {total} patients', { imported, total: result.total }), {
        description: ui('See the rows that were not imported.'),
      });
    }
    setStep('done');
  };

  const fieldLabel = (field: ImportField) => {
    switch (field) {
      case 'firstName': return ui('First Name');
      case 'lastName': return ui('Last Name');
      case 'dateOfBirth': return ui('Date of Birth');
      case 'gender': return ui('Gender');
      case 'phone': return ui('Phone');
      case 'email': return ui('Email');
      case 'address': return ui('Address');
    }
  };

  const resetDialog = () => {
    setStep('upload');
    setCsvData([]);
    setHeaders([]);
    setReadFailed(false);
    setMapping({ ...EMPTY_MAPPING });
    setChecked([]);
    setSummary(null);
    setImportProgress(0);
    setImportedCount(0);
  };

  const mappedFields = IMPORT_FIELDS.filter((field) => mapping[field]);

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) resetDialog(); onOpenChange(o); }}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <FileSpreadsheet className="w-5 h-5 text-primary" />
            {ui('Import Patients from CSV')}
          </DialogTitle>
        </DialogHeader>

        {step === 'upload' && (
          <div className="py-8">
            <div className="border-2 border-dashed border-border rounded-lg p-8 text-center hover:border-primary/50 transition-colors">
              <Upload className="w-12 h-12 mx-auto text-muted-foreground mb-4" />
              <p className="text-lg font-medium mb-2">{ui('Drop your CSV file here')}</p>
              <p className="text-sm text-muted-foreground mb-4">
                {ui('or click to browse')}
              </p>
              <Input
                type="file"
                accept=".csv"
                onChange={handleFileUpload}
                className="max-w-xs mx-auto"
              />
              {readFailed && (
                <p role="alert" className="mt-3 text-sm text-destructive">{ui('That file could not be read as a CSV.')}</p>
              )}
            </div>
            <div className="mt-4 text-sm text-muted-foreground">
              <p className="font-medium mb-2">{ui('Expected columns:')}</p>
              <ul className="list-disc list-inside space-y-1">
                {EXPECTED_CSV_COLUMNS.map(({ header, required }) => (
                  <li key={header}>{required ? ui('{column} (required)', { column: header }) : header}</li>
                ))}
              </ul>
              <p className="mt-3">{ui('Write dates of birth as YYYY-MM-DD, for example 1962-04-11.')}</p>
            </div>
          </div>
        )}

        {step === 'mapping' && (
          <div className="space-y-4">
            <p className="text-sm text-muted-foreground">
              {ui("Map your CSV columns to patient fields. We've auto-detected some mappings.")}
            </p>
            <div className="grid grid-cols-2 gap-4">
              {IMPORT_FIELDS.map((field) => (
                <div key={field} className="space-y-1">
                  <Label>
                    {fieldLabel(field)}
                    {(field === 'firstName' || field === 'lastName') && <span className="text-destructive">*</span>}
                  </Label>
                  <Select value={mapping[field]} onValueChange={(v) => setMapping(prev => ({ ...prev, [field]: v }))}>
                    <SelectTrigger>
                      <SelectValue placeholder={ui('Select column...')} />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="">{ui('-- Not mapped --')}</SelectItem>
                      {headers.map(h => (
                        <SelectItem key={h} value={h}>{h}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              ))}
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setStep('upload')}>{ui('Back')}</Button>
              <Button
                variant="medical"
                onClick={handlePreview}
                disabled={!mapping.firstName || !mapping.lastName}
              >
                {ui('Preview Import')}
              </Button>
            </DialogFooter>
          </div>
        )}

        {step === 'preview' && (
          <div className="space-y-4">
            <div className="flex gap-4">
              <Badge variant="outline" className="flex items-center gap-1">
                <CheckCircle2 className="w-3 h-3 text-success" />
                {ui('{count} valid', { count: valid.length })}
              </Badge>
              {invalid.length > 0 && (
                <Badge variant="destructive" className="flex items-center gap-1">
                  <AlertTriangle className="w-3 h-3" />
                  {ui('{count} invalid', { count: invalid.length })}
                </Badge>
              )}
            </div>

            <ScrollArea className="h-[300px] border rounded-lg">
              <div className="p-4 space-y-4">
                {valid.length > 0 && (
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="text-left text-muted-foreground">
                        {mappedFields.map((field) => (
                          <th key={field} className="pr-3 pb-1 font-medium">{fieldLabel(field)}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {valid.slice(0, 10).map((row) => (
                        <tr key={row.line} className="border-t border-border/60">
                          {mappedFields.map((field) => (
                            <td key={field} className="pr-3 py-1 align-top">{row.record[field]}</td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
                {valid.length > 10 && (
                  <p className="text-sm text-muted-foreground text-center py-2">
                    {ui('...and {count} more', { count: valid.length - 10 })}
                  </p>
                )}
                {invalid.map((item) => (
                  <div key={`invalid-${item.line}`} className="flex items-start gap-2 p-2 bg-destructive/10 rounded">
                    <X className="w-4 h-4 text-destructive flex-shrink-0 mt-0.5" />
                    <div>
                      <span className="font-medium">
                        {ui('Line {line}: {name}', {
                          line: item.line,
                          name: `${item.record.firstName || '?'} ${item.record.lastName || '?'}`,
                        })}
                      </span>
                      <ul className="text-xs text-destructive">
                        {item.problems.map((problem) => (
                          <li key={problem}>{problemText(problem)}</li>
                        ))}
                      </ul>
                    </div>
                  </div>
                ))}
              </div>
            </ScrollArea>

            <DialogFooter>
              <Button variant="outline" onClick={() => setStep('mapping')}>{ui('Back')}</Button>
              <Button
                variant="medical"
                onClick={handleImport}
                disabled={valid.length === 0}
              >
                {ui('Import {count} Patients', { count: valid.length })}
              </Button>
            </DialogFooter>
          </div>
        )}

        {step === 'importing' && (
          <div className="py-8 space-y-4">
            <div className="text-center">
              <p className="text-lg font-medium mb-2">{ui('Importing patients...')}</p>
              <p className="text-sm text-muted-foreground">
                {ui('{imported} of {total} complete', { imported: importedCount, total: valid.length })}
              </p>
            </div>
            <Progress value={importProgress} className="h-2" />
          </div>
        )}

        {step === 'done' && summary && (
          <div className="space-y-4" data-testid="import-result">
            <p role="status" className="text-lg font-medium">
              {summary.imported === 0
                ? ui('No patients were imported')
                : ui('Imported {imported} of {total} patients', { imported: summary.imported, total: summary.total })}
            </p>
            {(summary.refused.length > 0 || invalid.length > 0) && (
              <>
                <p className="text-sm font-medium">{ui('Rows that were not imported:')}</p>
                <ScrollArea className="h-[240px] border rounded-lg">
                  <ul className="p-3 space-y-2 text-sm">
                    {invalid.map((item) => (
                      <li key={`skipped-${item.line}`} className="p-2 bg-destructive/10 rounded">
                        <span className="font-medium">
                          {ui('Line {line}: {name}', { line: item.line, name: `${item.record.firstName || '?'} ${item.record.lastName || '?'}` })}
                        </span>
                        <span className="block text-xs text-destructive">{item.problems.map(problemText).join(', ')}</span>
                      </li>
                    ))}
                    {summary.refused.map((item) => (
                      <li key={`refused-${item.line}`} className="p-2 bg-destructive/10 rounded">
                        <span className="font-medium">{ui('Line {line}: {name}', { line: item.line, name: item.name })}</span>
                        <span className="block text-xs text-destructive">{item.reason}</span>
                      </li>
                    ))}
                  </ul>
                </ScrollArea>
              </>
            )}
            <DialogFooter>
              <Button variant="medical" onClick={() => { onOpenChange(false); resetDialog(); }}>{ui('Close')}</Button>
            </DialogFooter>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
