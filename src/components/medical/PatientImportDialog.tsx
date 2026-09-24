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

interface PatientImportDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onImportComplete: () => void;
}

interface CSVRow {
  [key: string]: string;
}

interface ColumnMapping {
  firstName: string;
  lastName: string;
  dateOfBirth: string;
  gender: string;
  phone: string;
  email: string;
  address: string;
}

/** A required field the row is missing; worded at render, in the current language. */
type RowError = 'firstNameMissing' | 'lastNameMissing';

interface ImportPreview {
  valid: CSVRow[];
  invalid: { row: CSVRow; errors: RowError[] }[];
}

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
  const [step, setStep] = useState<'upload' | 'mapping' | 'preview' | 'importing'>('upload');
  const [csvData, setCsvData] = useState<CSVRow[]>([]);
  const [headers, setHeaders] = useState<string[]>([]);
  const [mapping, setMapping] = useState<ColumnMapping>({
    firstName: '',
    lastName: '',
    dateOfBirth: '',
    gender: '',
    phone: '',
    email: '',
    address: '',
  });
  const [preview, setPreview] = useState<ImportPreview>({ valid: [], invalid: [] });
  const [importProgress, setImportProgress] = useState(0);
  const [importedCount, setImportedCount] = useState(0);

  const parseCSV = (text: string): { headers: string[]; rows: CSVRow[] } => {
    const lines = text.trim().split('\n');
    const headers = lines[0].split(',').map(h => h.trim().replace(/^"|"$/g, ''));
    const rows: CSVRow[] = [];

    for (let i = 1; i < lines.length; i++) {
      const values = lines[i].split(',').map(v => v.trim().replace(/^"|"$/g, ''));
      const row: CSVRow = {};
      headers.forEach((header, index) => {
        row[header] = values[index] || '';
      });
      rows.push(row);
    }

    return { headers, rows };
  };

  const handleFileUpload = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (event) => {
      const text = event.target?.result as string;
      const { headers, rows } = parseCSV(text);
      setHeaders(headers);
      setCsvData(rows);

      // Auto-map common column names
      const autoMapping: ColumnMapping = {
        firstName: headers.find(h => /first.?name/i.test(h)) || '',
        lastName: headers.find(h => /last.?name/i.test(h)) || '',
        dateOfBirth: headers.find(h => /dob|birth|date.?of.?birth/i.test(h)) || '',
        gender: headers.find(h => /gender|sex/i.test(h)) || '',
        phone: headers.find(h => /phone|tel|mobile/i.test(h)) || '',
        email: headers.find(h => /email/i.test(h)) || '',
        address: headers.find(h => /address/i.test(h)) || '',
      };
      setMapping(autoMapping);
      setStep('mapping');
    };
    reader.readAsText(file);
  }, []);

  const validateRow = (row: CSVRow): RowError[] => {
    const errors: RowError[] = [];
    if (!row[mapping.firstName]?.trim()) errors.push('firstNameMissing');
    if (!row[mapping.lastName]?.trim()) errors.push('lastNameMissing');
    return errors;
  };

  const rowErrorText = (error: RowError) =>
    error === 'firstNameMissing' ? ui('First name is required') : ui('Last name is required');

  const handlePreview = () => {
    const valid: CSVRow[] = [];
    const invalid: { row: CSVRow; errors: RowError[] }[] = [];

    csvData.forEach(row => {
      const errors = validateRow(row);
      if (errors.length === 0) {
        valid.push(row);
      } else {
        invalid.push({ row, errors });
      }
    });

    setPreview({ valid, invalid });
    setStep('preview');
  };

  const handleImport = async () => {
    if (!user) return;
    setStep('importing');
    setImportProgress(0);
    setImportedCount(0);

    const total = preview.valid.length;
    let imported = 0;

    for (const row of preview.valid) {
      const patientData = {
        physician_id: user.id,
        first_name: row[mapping.firstName]?.trim() || '',
        last_name: row[mapping.lastName]?.trim() || '',
        date_of_birth: row[mapping.dateOfBirth] || null,
        gender: row[mapping.gender] || null,
        phone: row[mapping.phone] || null,
        email: row[mapping.email] || null,
        address: row[mapping.address] || null,
      };

      const { error } = await supabase.from('patients').insert(patientData);
      if (!error) {
        imported++;
        setImportedCount(imported);
        setImportProgress(Math.round((imported / total) * 100));
      }
    }

    toast.success(ui('Imported {imported} of {total} patients', { imported, total }));
    onImportComplete();
    onOpenChange(false);
    resetDialog();
  };

  const fieldLabel = (field: keyof ColumnMapping) => {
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
    setMapping({
      firstName: '',
      lastName: '',
      dateOfBirth: '',
      gender: '',
      phone: '',
      email: '',
      address: '',
    });
    setPreview({ valid: [], invalid: [] });
    setImportProgress(0);
    setImportedCount(0);
  };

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
            </div>
            <div className="mt-4 text-sm text-muted-foreground">
              <p className="font-medium mb-2">{ui('Expected columns:')}</p>
              <ul className="list-disc list-inside space-y-1">
                {EXPECTED_CSV_COLUMNS.map(({ header, required }) => (
                  <li key={header}>{required ? ui('{column} (required)', { column: header }) : header}</li>
                ))}
              </ul>
            </div>
          </div>
        )}

        {step === 'mapping' && (
          <div className="space-y-4">
            <p className="text-sm text-muted-foreground">
              {ui("Map your CSV columns to patient fields. We've auto-detected some mappings.")}
            </p>
            <div className="grid grid-cols-2 gap-4">
              {(Object.entries(mapping) as [keyof ColumnMapping, string][]).map(([field, value]) => (
                <div key={field} className="space-y-1">
                  <Label>
                    {fieldLabel(field)}
                    {(field === 'firstName' || field === 'lastName') && <span className="text-destructive">*</span>}
                  </Label>
                  <Select value={value} onValueChange={(v) => setMapping(prev => ({ ...prev, [field]: v }))}>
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
                {ui('{count} valid', { count: preview.valid.length })}
              </Badge>
              {preview.invalid.length > 0 && (
                <Badge variant="destructive" className="flex items-center gap-1">
                  <AlertTriangle className="w-3 h-3" />
                  {ui('{count} invalid', { count: preview.invalid.length })}
                </Badge>
              )}
            </div>

            <ScrollArea className="h-[300px] border rounded-lg">
              <div className="p-4 space-y-2">
                {preview.valid.slice(0, 10).map((row, i) => (
                  <div key={i} className="flex items-center gap-2 p-2 bg-muted/50 rounded">
                    <CheckCircle2 className="w-4 h-4 text-success flex-shrink-0" />
                    <span>{row[mapping.firstName]} {row[mapping.lastName]}</span>
                    {row[mapping.email] && (
                      <span className="text-sm text-muted-foreground">({row[mapping.email]})</span>
                    )}
                  </div>
                ))}
                {preview.valid.length > 10 && (
                  <p className="text-sm text-muted-foreground text-center py-2">
                    {ui('...and {count} more', { count: preview.valid.length - 10 })}
                  </p>
                )}
                {preview.invalid.map((item, i) => (
                  <div key={`invalid-${i}`} className="flex items-start gap-2 p-2 bg-destructive/10 rounded">
                    <X className="w-4 h-4 text-destructive flex-shrink-0 mt-0.5" />
                    <div>
                      <span>{item.row[mapping.firstName] || '?'} {item.row[mapping.lastName] || '?'}</span>
                      <p className="text-xs text-destructive">{item.errors.map(rowErrorText).join(', ')}</p>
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
                disabled={preview.valid.length === 0}
              >
                {ui('Import {count} Patients', { count: preview.valid.length })}
              </Button>
            </DialogFooter>
          </div>
        )}

        {step === 'importing' && (
          <div className="py-8 space-y-4">
            <div className="text-center">
              <p className="text-lg font-medium mb-2">{ui('Importing patients...')}</p>
              <p className="text-sm text-muted-foreground">
                {ui('{imported} of {total} complete', { imported: importedCount, total: preview.valid.length })}
              </p>
            </div>
            <Progress value={importProgress} className="h-2" />
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
