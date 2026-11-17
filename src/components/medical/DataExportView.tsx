import { confirmAiDraftReview } from '@/lib/aiDraftReview';
import { useState } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Download, FileJson, FileSpreadsheet, Shield, Loader2 } from 'lucide-react';
import { api } from '@/lib/api/client';
import { useAuth } from '@/hooks/useAuth';
import { toast } from 'sonner';

const dataTypes = [
  { id: 'patients', label: 'Patients', description: 'Patient demographics and contact info' },
  { id: 'appointments', label: 'Appointments', description: 'All scheduled and past appointments' },
  { id: 'notes', label: 'Clinical Notes', description: 'SOAP notes and documentation' },
  { id: 'prescriptions', label: 'Prescriptions', description: 'Medication orders and renewals' },
  { id: 'labs', label: 'Lab Results', description: 'Laboratory test results' },
  { id: 'vitals', label: 'Vitals', description: 'Vital signs recordings' },
  { id: 'immunizations', label: 'Immunizations', description: 'Vaccine records' },
  { id: 'tasks', label: 'Tasks', description: 'Clinical tasks and follow-ups' },
];

type ExportFormat = 'json' | 'csv';

export function DataExportView() {
  const { user } = useAuth();
  const [selectedTypes, setSelectedTypes] = useState<Set<string>>(new Set());
  const [format, setFormat] = useState<ExportFormat>('json');
  const [isExporting, setIsExporting] = useState(false);

  const toggleType = (typeId: string) => {
    setSelectedTypes(prev => {
      const next = new Set(prev);
      if (next.has(typeId)) {
        next.delete(typeId);
      } else {
        next.add(typeId);
      }
      return next;
    });
  };

  const selectAll = () => {
    if (selectedTypes.size === dataTypes.length) {
      setSelectedTypes(new Set());
    } else {
      setSelectedTypes(new Set(dataTypes.map(t => t.id)));
    }
  };

  const exportData = async () => {
    if (!user || selectedTypes.size === 0) {
      toast.error('Please select at least one data type to export');
      return;
    }

    setIsExporting(true);
    const exportedData: Record<string, unknown[]> = {};

    try {
      for (const typeId of selectedTypes) {
        let data: unknown[] | null = null;
        
        switch (typeId) {
          case 'patients': {
            const res = await api.from('patients').select('*').eq('physician_id', user.id);
            data = res.data;
            break;
          }
          case 'appointments': {
            const res = await api.from('appointments').select('*').eq('physician_id', user.id);
            data = res.data;
            break;
          }
          case 'notes': {
            const res = await api.from('patient_notes').select('*').eq('physician_id', user.id);
            if (!confirmAiDraftReview((res.data ?? []).some(note =>
              Boolean(note.ai_draft || note.transcript) && !note.signed_at && note.status !== 'approved'), false)) return;
            data = res.data;
            break;
          }
          case 'prescriptions': {
            const res = await api.from('prescriptions').select('*').eq('physician_id', user.id);
            data = res.data;
            break;
          }
          case 'labs': {
            const res = await api.from('lab_results').select('*').eq('physician_id', user.id);
            data = res.data;
            break;
          }
          case 'vitals': {
            const res = await api.from('vitals').select('*').eq('physician_id', user.id);
            data = res.data;
            break;
          }
          case 'immunizations': {
            const res = await api.from('immunizations').select('*').eq('physician_id', user.id);
            data = res.data;
            break;
          }
          case 'tasks': {
            const res = await api.from('tasks').select('*').eq('physician_id', user.id);
            data = res.data;
            break;
          }
        }

        if (data) {
          exportedData[typeId] = data;
        }
      }

      if (format === 'json') {
        const blob = new Blob([JSON.stringify(exportedData, null, 2)], { type: 'application/json' });
        downloadBlob(blob, `medassist-export-${new Date().toISOString().split('T')[0]}.json`);
      } else {
        // CSV export - flatten and combine
        for (const [key, data] of Object.entries(exportedData)) {
          if (data.length > 0) {
            const csvContent = convertToCSV(data);
            const blob = new Blob([csvContent], { type: 'text/csv' });
            downloadBlob(blob, `medassist-${key}-${new Date().toISOString().split('T')[0]}.csv`);
          }
        }
      }

      toast.success(`Data exported successfully (${selectedTypes.size} types)`);
    } catch (error) {
      console.error('Export error:', error);
      toast.error('Failed to export data');
    } finally {
      setIsExporting(false);
    }
  };

  const convertToCSV = (data: unknown[]): string => {
    if (data.length === 0) return '';
    
    const headers = Object.keys(data[0] as object);
    const rows = data.map(row => 
      headers.map(h => {
        const val = (row as Record<string, unknown>)[h];
        if (val === null || val === undefined) return '';
        if (typeof val === 'object') return JSON.stringify(val);
        return String(val).includes(',') ? `"${val}"` : String(val);
      }).join(',')
    );
    
    return [headers.join(','), ...rows].join('\n');
  };

  const downloadBlob = (blob: Blob, filename: string) => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  return (
    <div className="flex-1 p-6 overflow-y-auto">
      <div className="max-w-3xl mx-auto space-y-6">
        <div>
          <h1 className="text-2xl font-bold text-foreground">Data Export</h1>
          <p className="text-muted-foreground">Export your clinical data securely</p>
        </div>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Shield className="w-5 h-5 text-primary" />
              HIPAA-Compliant Export
            </CardTitle>
            <CardDescription>
              Your data is exported securely and contains PHI. Handle with care.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-6">
            {/* Data Type Selection */}
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <Label className="text-base font-semibold">Select Data to Export</Label>
                <Button variant="ghost" size="sm" onClick={selectAll}>
                  {selectedTypes.size === dataTypes.length ? 'Deselect All' : 'Select All'}
                </Button>
              </div>
              
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {dataTypes.map((type) => (
                  <div
                    key={type.id}
                    onClick={() => toggleType(type.id)}
                    className={`flex items-start gap-3 p-3 rounded-lg border cursor-pointer transition-colors ${
                      selectedTypes.has(type.id) 
                        ? 'border-primary bg-primary/5' 
                        : 'border-border hover:bg-muted/50'
                    }`}
                  >
                    <Checkbox
                      checked={selectedTypes.has(type.id)}
                      onCheckedChange={() => toggleType(type.id)}
                    />
                    <div>
                      <p className="font-medium">{type.label}</p>
                      <p className="text-xs text-muted-foreground">{type.description}</p>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Format Selection */}
            <div className="space-y-2">
              <Label>Export Format</Label>
              <Select value={format} onValueChange={(v) => setFormat(v as ExportFormat)}>
                <SelectTrigger className="w-full max-w-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="json">
                    <div className="flex items-center gap-2">
                      <FileJson className="w-4 h-4" />
                      JSON (Single File)
                    </div>
                  </SelectItem>
                  <SelectItem value="csv">
                    <div className="flex items-center gap-2">
                      <FileSpreadsheet className="w-4 h-4" />
                      CSV (Multiple Files)
                    </div>
                  </SelectItem>
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">
                {format === 'json' 
                  ? 'All data combined in one structured file'
                  : 'Each data type exported as a separate CSV file'
                }
              </p>
            </div>

            {/* Export Button */}
            <Button 
              variant="medical" 
              onClick={exportData} 
              disabled={isExporting || selectedTypes.size === 0}
              className="w-full"
            >
              {isExporting ? (
                <Loader2 className="w-4 h-4 mr-2 animate-spin" />
              ) : (
                <Download className="w-4 h-4 mr-2" />
              )}
              {isExporting ? 'Exporting...' : `Export ${selectedTypes.size} Data Type${selectedTypes.size !== 1 ? 's' : ''}`}
            </Button>
          </CardContent>
        </Card>

        {/* Info Card */}
        <Card className="bg-muted/50">
          <CardContent className="pt-6">
            <div className="flex gap-4">
              <Shield className="w-8 h-8 text-primary flex-shrink-0" />
              <div className="space-y-1">
                <p className="font-medium">Data Security Notice</p>
                <p className="text-sm text-muted-foreground">
                  Exported files contain Protected Health Information (PHI). 
                  Store securely and do not share via unencrypted channels. 
                  Delete files after use according to your organization's data retention policy.
                </p>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
