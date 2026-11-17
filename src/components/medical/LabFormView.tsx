import { useEffect, useState } from "react";
import { isOutsideReferenceRange } from "@/lib/labReferenceRange";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { 
  Select, 
  SelectContent, 
  SelectItem, 
  SelectTrigger, 
  SelectValue 
} from "@/components/ui/select";
import { ArrowLeft, Calendar as CalendarIcon, Save, FlaskConical } from "lucide-react";
import { api } from "@/lib/api/client";
import { useAuth } from "@/hooks/useAuth";
import { useAuditLog } from "@/hooks/useAuditLog";
import { format } from "date-fns";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
import { Patient } from "@/types/medical";

interface LabFormViewProps {
  patients: Patient[];
  onBack: () => void;
}

const commonTests = [
  { name: 'Hemoglobin', category: 'cbc', unit: 'g/dL', range: '12.0-17.5' },
  { name: 'WBC', category: 'cbc', unit: 'K/uL', range: '4.5-11.0' },
  { name: 'Platelet Count', category: 'cbc', unit: 'K/uL', range: '150-400' },
  { name: 'Glucose', category: 'cmp', unit: 'mg/dL', range: '70-100' },
  { name: 'Creatinine', category: 'cmp', unit: 'mg/dL', range: '0.7-1.3' },
  { name: 'BUN', category: 'cmp', unit: 'mg/dL', range: '7-20' },
  { name: 'Sodium', category: 'cmp', unit: 'mEq/L', range: '136-145' },
  { name: 'Potassium', category: 'cmp', unit: 'mEq/L', range: '3.5-5.0' },
  { name: 'Total Cholesterol', category: 'lipid', unit: 'mg/dL', range: '<200' },
  { name: 'LDL', category: 'lipid', unit: 'mg/dL', range: '<100' },
  { name: 'HDL', category: 'lipid', unit: 'mg/dL', range: '>40' },
  { name: 'Triglycerides', category: 'lipid', unit: 'mg/dL', range: '<150' },
  { name: 'TSH', category: 'thyroid', unit: 'mIU/L', range: '0.4-4.0' },
  { name: 'Free T4', category: 'thyroid', unit: 'ng/dL', range: '0.8-1.8' },
  { name: 'HbA1c', category: 'other', unit: '%', range: '<5.7' },
  { name: 'Troponin', category: 'cardiac', unit: 'ng/mL', range: '<0.04' },
];

const categories = [
  { value: 'cbc', label: 'Complete Blood Count' },
  { value: 'cmp', label: 'Comprehensive Metabolic Panel' },
  { value: 'lipid', label: 'Lipid Panel' },
  { value: 'thyroid', label: 'Thyroid' },
  { value: 'cardiac', label: 'Cardiac Markers' },
  { value: 'other', label: 'Other' },
];

export function LabFormView({ patients, onBack }: LabFormViewProps) {
  const { user } = useAuth();
  const { logAction } = useAuditLog();
  const [loading, setLoading] = useState(false);
  const [testDate, setTestDate] = useState<Date | undefined>(new Date());
  const [formData, setFormData] = useState({
    patientId: '',
    patientName: '',
    testName: '',
    testCategory: 'other',
    value: '',
    unit: '',
    referenceRange: '',
    isAbnormal: false,
    notes: '',
  });

  const valueNumber = formData.value === '' ? null : Number(formData.value);
  const outside = isOutsideReferenceRange(valueNumber, formData.referenceRange);
  // A value outside its own reference range is flagged as soon as it is typed.
  // Left to the switch alone, an unflagged potassium of 6.8 saved as normal.
  useEffect(() => {
    if (outside) setFormData(prev => (prev.isAbnormal ? prev : { ...prev, isAbnormal: true }));
  }, [outside, formData.value, formData.referenceRange]);

  const handlePatientSelect = (patientId: string) => {
    const patient = patients.find(p => p.id === patientId);
    if (patient) {
      setFormData({
        ...formData,
        patientId,
        patientName: `${patient.firstName} ${patient.lastName}`,
      });
    }
  };

  const handleTestSelect = (testName: string) => {
    const test = commonTests.find(t => t.name === testName);
    if (test) {
      setFormData({
        ...formData,
        testName: test.name,
        testCategory: test.category,
        unit: test.unit,
        referenceRange: test.range,
      });
    }
  };

  const handleSave = async () => {
    if (!user || !testDate || !formData.patientName || !formData.testName) {
      toast.error('Please fill in all required fields');
      return;
    }

    setLoading(true);

    const labData = {
      physician_id: user.id,
      patient_id: formData.patientId || null,
      patient_name: formData.patientName,
      test_name: formData.testName,
      test_category: formData.testCategory || null,
      value: formData.value ? parseFloat(formData.value) : null,
      unit: formData.unit || null,
      reference_range: formData.referenceRange || null,
      is_abnormal: formData.isAbnormal,
      test_date: format(testDate, 'yyyy-MM-dd'),
      notes: formData.notes || null,
    };

    try {
      // `data` alone hid the failure: a rejected insert produced data === null,
      // recordId: undefined in the audit call, and a success toast for a lab
      // result that does not exist.
      const { data, error } = await api.from('lab_results').insert(labData).select().single();
      if (error || !data) {
        toast.error('Lab result not saved', {
          description: error?.message ?? 'The result was not recorded. Your entries are still on screen.',
        });
        return;
      }
      await logAction({
        action: 'create',
        tableName: 'lab_results',
        recordId: data?.id,
        patientId: formData.patientId || undefined,
        patientName: formData.patientName,
        newValues: labData,
      });
      toast.success('Lab result added');
      onBack();
    } catch (error) {
      toast.error('Failed to save lab result');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex-1 overflow-auto">
      <div className="p-4 sm:p-6 border-b border-border">
        <div className="flex items-center gap-4">
          <Button variant="ghost" size="icon" onClick={onBack} aria-label="Back">
            <ArrowLeft className="w-5 h-5" />
          </Button>
          <div>
            <h1 className="text-2xl font-semibold text-foreground">Add Lab Result</h1>
            <p className="text-muted-foreground">Record a new laboratory test result</p>
          </div>
        </div>
      </div>

      <div className="p-4 sm:p-6 max-w-2xl">
        <Card>
          <CardContent className="p-4 sm:p-6 space-y-6">
            {/* Patient Selection */}
            <div className="space-y-2">
              <Label>Patient *</Label>
              {patients.length > 0 ? (
                <Select value={formData.patientId} onValueChange={handlePatientSelect}>
                  <SelectTrigger aria-label="Patient">
                    <SelectValue placeholder="Select a patient" />
                  </SelectTrigger>
                  <SelectContent>
                    {patients.map((patient) => (
                      <SelectItem key={patient.id} value={patient.id}>
                        {patient.firstName} {patient.lastName}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              ) : (
                <Input
                  placeholder="Patient name"
                  value={formData.patientName}
                  onChange={(e) => setFormData({ ...formData, patientName: e.target.value })}
                />
              )}
            </div>

            {/* Test Date */}
            <div className="space-y-2">
              <Label>Test Date *</Label>
              <Popover>
                <PopoverTrigger asChild>
                  <Button
                    variant="outline"
                    className={cn(
                      "w-full justify-start text-left font-normal",
                      !testDate && "text-muted-foreground"
                    )}
                  >
                    <CalendarIcon className="mr-2 h-4 w-4" />
                    {testDate ? format(testDate, "PPP") : "Pick a date"}
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="w-auto p-0" align="start">
                  <Calendar
                    mode="single"
                    selected={testDate}
                    onSelect={setTestDate}
                    disabled={(date) => date > new Date()}
                    initialFocus
                    className="pointer-events-auto"
                  />
                </PopoverContent>
              </Popover>
            </div>

            {/* Quick Test Selection */}
            <div className="space-y-2">
              <Label>Quick Select Common Test</Label>
              <Select onValueChange={handleTestSelect}>
                <SelectTrigger aria-label="Quick Select Common Test">
                  <SelectValue placeholder="Choose a common test or enter custom below" />
                </SelectTrigger>
                <SelectContent>
                  {commonTests.map((test) => (
                    <SelectItem key={test.name} value={test.name}>
                      {test.name} ({test.category.toUpperCase()})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {/* Test Name */}
            <div className="space-y-2">
              <Label htmlFor="lab-test-name">Test Name *</Label>
              <Input
                id="lab-test-name"
                placeholder="e.g., Hemoglobin"
                value={formData.testName}
                onChange={(e) => setFormData({ ...formData, testName: e.target.value })}
              />
            </div>

            {/* Category */}
            <div className="space-y-2">
              <Label>Category</Label>
              <Select 
                value={formData.testCategory} 
                onValueChange={(v) => setFormData({ ...formData, testCategory: v })}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {categories.map((cat) => (
                    <SelectItem key={cat.value} value={cat.value}>
                      {cat.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {/* Value and Unit */}
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="lab-value">Value</Label>
                <Input
                  id="lab-value"
                  type="number"
                  step="0.01"
                  placeholder="e.g., 14.5"
                  value={formData.value}
                  onChange={(e) => setFormData({ ...formData, value: e.target.value })}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="lab-unit">Unit</Label>
                <Input
                  id="lab-unit"
                  placeholder="e.g., g/dL"
                  value={formData.unit}
                  onChange={(e) => setFormData({ ...formData, unit: e.target.value })}
                />
              </div>
            </div>

            {/* Reference Range */}
            <div className="space-y-2">
              <Label htmlFor="lab-range">Reference Range</Label>
              <Input
                id="lab-range"
                placeholder="e.g., 12.0-17.5"
                value={formData.referenceRange}
                onChange={(e) => setFormData({ ...formData, referenceRange: e.target.value })}
              />
            </div>

            {/* Abnormal Flag */}
            <div className="flex items-center justify-between gap-3 p-4 rounded-lg border border-border">
              <div>
                <Label htmlFor="lab-abnormal" className="text-base">Abnormal Result</Label>
                <p className="text-sm text-muted-foreground">Mark if this value is outside normal range</p>
                {outside && (
                  <p role="status" className={cn("text-sm mt-1", formData.isAbnormal ? "text-muted-foreground" : "text-warning font-medium")}>
                    {formData.isAbnormal
                      ? 'Marked abnormal: the value is outside the reference range.'
                      : 'The value is outside the reference range but is not marked abnormal.'}
                  </p>
                )}
              </div>
              <Switch
                id="lab-abnormal"
                checked={formData.isAbnormal}
                onCheckedChange={(checked) => setFormData({ ...formData, isAbnormal: checked })}
              />
            </div>

            {/* Notes */}
            <div className="space-y-2">
              <Label htmlFor="lab-notes">Notes (Optional)</Label>
              <Textarea
                id="lab-notes"
                placeholder="Add any notes about this result..."
                value={formData.notes}
                onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
                rows={3}
              />
            </div>

            {/* Actions */}
            <div className="flex gap-3 pt-4">
              <Button variant="outline" onClick={onBack} className="flex-1">
                Cancel
              </Button>
              <Button onClick={handleSave} disabled={loading} className="flex-1">
                <Save className="w-4 h-4 mr-2" />
                Save Result
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
