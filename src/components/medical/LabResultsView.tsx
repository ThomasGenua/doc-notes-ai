import { useEffect, useMemo, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { 
  FlaskConical, 
  Plus, 
  Search, 
  TrendingUp, 
  TrendingDown,
  AlertTriangle,
  CheckCircle,
  Filter,
  LineChart,
  MessageSquare,
  Save,
  Download,
  Printer,
  Eye,
  EyeOff,
  RefreshCw,
} from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { format } from "date-fns";
import { parseCalendarDate } from "@/lib/calendarDate";
import { isOutsideReferenceRange } from "@/lib/labReferenceRange";
import { LabResult } from "@/types/medical";
import { cn } from "@/lib/utils";
import { LabTrendChart } from "./LabTrendChart";
import { toast } from "sonner";
import { exportLabResultsToCSV } from "@/utils/exportUtils";
import { printLabResults } from "@/utils/printUtils";
import { unsavedWork } from "@/lib/unsavedWork";
import { ResultFollowthroughPanel } from "./ResultFollowthroughPanel";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

interface LabResultsViewProps {
  onNewLab: () => void;
}

const labCategories = [
  { value: 'all', label: 'All Categories' },
  { value: 'cbc', label: 'Complete Blood Count' },
  { value: 'cmp', label: 'Comprehensive Metabolic Panel' },
  { value: 'lipid', label: 'Lipid Panel' },
  { value: 'thyroid', label: 'Thyroid' },
  { value: 'cardiac', label: 'Cardiac Markers' },
  { value: 'other', label: 'Other' },
];

export function LabResultsView({ onNewLab }: LabResultsViewProps) {
  const { user } = useAuth();
  const owner = user?.id ?? null;
  const [result, setResult] = useState<{ owner: string | null; labs: LabResult[] } | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [reloadEpoch, setReloadEpoch] = useState(0);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('all');
  const [groupedLabs, setGroupedLabs] = useState<Record<string, LabResult[]>>({});
  const [showTrendChart, setShowTrendChart] = useState(false);
  const [editingNote, setEditingNote] = useState<string | null>(null);
  const [noteText, setNoteText] = useState('');
  const [activeFollowthroughId, setActiveFollowthroughId] = useState<string | null>(null);
  const labs = useMemo(() => result?.owner === owner ? result.labs : [], [owner, result]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError(false);
    if (!owner) {
      setResult({ owner: null, labs: [] });
      setLoading(false);
      return;
    }

    void (async () => {
      try {
        const { data, error } = await supabase
          .from('lab_results')
          .select('*')
          .eq('physician_id', owner)
          .order('test_date', { ascending: false });
        if (cancelled) return;
        if (error) {
          setLoadError(true);
          return;
        }
        setResult({ owner, labs: (data ?? []).map(l => ({
          id: l.id,
          patientId: l.patient_id || undefined,
          patientName: l.patient_name,
          testName: l.test_name,
          testCategory: l.test_category || undefined,
          value: l.value == null ? undefined : parseFloat(l.value.toString()),
          unit: l.unit || undefined,
          referenceRange: l.reference_range || undefined,
          isAbnormal: l.is_abnormal,
          // A `date` column; `new Date()` would put it on the evening before.
          testDate: parseCalendarDate(l.test_date) ?? new Date(NaN),
          notes: l.notes || undefined,
          physicianNotes: l.physician_notes || undefined,
          releasedToPatient: l.released_to_patient ?? false,
          releasedAt: l.released_at ? new Date(l.released_at) : undefined,
          createdAt: new Date(l.created_at),
        })) });
      } catch {
        if (!cancelled) setLoadError(true);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => { cancelled = true; };
  }, [owner, reloadEpoch]);

  useEffect(() => {
    // Group labs by patient
    const grouped: Record<string, LabResult[]> = {};
    labs.forEach(lab => {
      if (!grouped[lab.patientName]) {
        grouped[lab.patientName] = [];
      }
      grouped[lab.patientName].push(lab);
    });
    setGroupedLabs(grouped);
  }, [labs]);

  const handleToggleRelease = async (lab: LabResult) => {
    const next = !lab.releasedToPatient;
    const { error } = await supabase
      .from('lab_results')
      .update({
        released_to_patient: next,
        released_at: next ? new Date().toISOString() : null,
      })
      .eq('id', lab.id);

    if (error) {
      toast.error('Could not update release status');
      return;
    }
    toast.success(next ? 'Released to patient portal' : 'Withdrawn from patient portal');
    setReloadEpoch(value => value + 1);
  };

  const filteredLabs = labs.filter(lab => {
    const matchesSearch = 
      lab.patientName.toLowerCase().includes(searchQuery.toLowerCase()) ||
      lab.testName.toLowerCase().includes(searchQuery.toLowerCase());
    const matchesCategory = selectedCategory === 'all' || lab.testCategory === selectedCategory;
    return matchesSearch && matchesCategory;
  });

  const abnormalCount = labs.filter(l => l.isAbnormal).length;
  const recentCount = labs.filter(l => {
    const weekAgo = new Date();
    weekAgo.setDate(weekAgo.getDate() - 7);
    return l.testDate >= weekAgo;
  }).length;

  const handleSaveNote = async (labId: string) => {
    const { error } = await supabase.from('lab_results').update({ physician_notes: noteText }).eq('id', labId);
    if (error) {
      // The editor stays open and the text stays on screen, so the note is not
      // lost along with the confirmation that it was saved.
      toast.error('Note not saved', { description: error.message });
      return;
    }
    toast.success('Note saved');
    setEditingNote(null);
    setNoteText('');
    setReloadEpoch(value => value + 1);
  };

  const startEditingNote = (lab: LabResult) => {
    setEditingNote(lab.id);
    setNoteText(lab.physicianNotes || '');
  };

  return (
    <div className="flex-1 overflow-hidden flex flex-col">
      {/* Header */}
      <div className="p-4 sm:p-6 border-b border-border">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div>
            <h1 className="text-2xl font-semibold text-foreground">Lab Results</h1>
            <p className="text-muted-foreground">Track and monitor patient lab values</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => setReloadEpoch(value => value + 1)} disabled={loading} aria-label="Refresh lab results">
              <RefreshCw className="w-4 h-4 sm:mr-2" />
              <span className="hidden sm:inline">Refresh</span>
            </Button>
            <Button variant="outline" onClick={() => setShowTrendChart(!showTrendChart)}>
              <LineChart className="w-4 h-4 mr-2" />
              {showTrendChart ? 'Hide Trends' : 'View Trends'}
            </Button>
            <Button variant="outline" onClick={() => {
              if (filteredLabs.length === 0) {
                toast.error('No lab results to export');
                return;
              }
              exportLabResultsToCSV(filteredLabs);
              toast.success('Lab results exported to CSV');
            }}>
              <Download className="w-4 h-4 mr-2" />
              Export
            </Button>
            <Button variant="outline" onClick={() => {
              if (filteredLabs.length === 0) {
                toast.error('No lab results to print');
                return;
              }
              printLabResults(filteredLabs, 'Lab Results Report');
            }}>
              <Printer className="w-4 h-4 mr-2" />
              Print
            </Button>
            <Button onClick={onNewLab}>
              <Plus className="w-4 h-4 mr-2" />
              Add Lab Result
            </Button>
          </div>
        </div>

        {/* Stats */}
        <div className="grid grid-cols-3 gap-2 sm:gap-4 mb-4">
          <Card>
            <CardContent className="p-4 flex items-center gap-3">
              <div className="w-10 h-10 rounded-lg bg-primary/10 flex items-center justify-center">
                <FlaskConical className="w-5 h-5 text-primary" />
              </div>
              <div>
                <p className="text-2xl font-bold text-foreground">{labs.length}</p>
                <p className="text-xs text-muted-foreground">Total Results</p>
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-4 flex items-center gap-3">
              <div className="w-10 h-10 rounded-lg bg-warning/10 flex items-center justify-center">
                <AlertTriangle className="w-5 h-5 text-warning" />
              </div>
              <div>
                <p className="text-2xl font-bold text-foreground">{abnormalCount}</p>
                <p className="text-xs text-muted-foreground">Abnormal Values</p>
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-4 flex items-center gap-3">
              <div className="w-10 h-10 rounded-lg bg-success/10 flex items-center justify-center">
                <TrendingUp className="w-5 h-5 text-success" />
              </div>
              <div>
                <p className="text-2xl font-bold text-foreground">{recentCount}</p>
                <p className="text-xs text-muted-foreground">This Week</p>
              </div>
            </CardContent>
          </Card>
        </div>

        {/* Filters */}
        <div className="flex flex-wrap gap-3">
          <div className="relative flex-1 min-w-[12rem]">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
            <Input
              placeholder="Search by patient or test name..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="pl-10"
            />
          </div>
          <Select value={selectedCategory} onValueChange={setSelectedCategory}>
            <SelectTrigger className="w-[200px]" aria-label="Filter by category">
              <Filter className="w-4 h-4 mr-2" />
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {labCategories.map((cat) => (
                <SelectItem key={cat.value} value={cat.value}>
                  {cat.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      {/* Labs List */}
      <div className="flex-1 overflow-auto p-4 sm:p-6">
        {showTrendChart && <LabTrendChart labs={labs} onClose={() => setShowTrendChart(false)} />}

        {loading && labs.length === 0 && <p role="status" className="mb-4 text-sm text-muted-foreground">Loading lab results…</p>}
        {loadError && (
          <Card className="mb-4 border-destructive/40">
            <CardContent className="p-4 space-y-2">
              <p role="alert" className="text-sm text-destructive">
                {labs.length ? 'Lab results could not be refreshed. The results shown may be out of date.' : 'Lab results could not be loaded. Do not treat this as an empty list.'}
              </p>
              <Button type="button" variant="outline" size="sm" onClick={() => setReloadEpoch(value => value + 1)}>
                Retry
              </Button>
            </CardContent>
          </Card>
        )}
        {!loading && !loadError && filteredLabs.length === 0 ? (
          <Card>
            <CardContent className="p-12 text-center">
              <FlaskConical className="w-12 h-12 mx-auto text-muted-foreground/50 mb-4" />
              <h3 className="text-lg font-medium text-foreground mb-1">No lab results</h3>
              <p className="text-muted-foreground mb-4">
                {searchQuery ? 'No results match your search' : 'Add your first lab result to get started'}
              </p>
              <Button onClick={onNewLab}>
                <Plus className="w-4 h-4 mr-2" />
                Add Lab Result
              </Button>
            </CardContent>
          </Card>
        ) : filteredLabs.length > 0 ? (
          <div className="space-y-4">
            {Object.entries(groupedLabs).map(([patientName, patientLabs]) => {
              const filteredPatientLabs = patientLabs.filter(lab => 
                filteredLabs.some(fl => fl.id === lab.id)
              );
              if (filteredPatientLabs.length === 0) return null;

              return (
                <Card key={patientName}>
                  <CardHeader className="pb-3">
                    <CardTitle className="text-lg flex flex-wrap items-center gap-2">
                      {patientName}
                      <Badge variant="secondary">{filteredPatientLabs.length} results</Badge>
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    <div className="divide-y divide-border">
                      {filteredPatientLabs.map((lab) => {
                        // Not flagged by hand, but its own reference range says
                        // otherwise. It used to get the same green tick as a
                        // normal result.
                        const unflaggedOutside = !lab.isAbnormal && isOutsideReferenceRange(lab.value, lab.referenceRange) === true;
                        return (
                        <div key={lab.id} className="py-3">
                          <div className="flex flex-wrap sm:flex-nowrap items-center gap-3 sm:gap-4">
                            <div className={cn(
                              "w-10 h-10 rounded-lg flex items-center justify-center flex-shrink-0",
                              lab.isAbnormal 
                                ? "bg-destructive/10" 
                                : unflaggedOutside ? "bg-warning/10" : "bg-success/10"
                            )}>
                              {lab.isAbnormal ? (
                                <AlertTriangle className="w-5 h-5 text-destructive" aria-label="Abnormal" />
                              ) : unflaggedOutside ? (
                                <AlertTriangle className="w-5 h-5 text-warning" aria-label="Outside reference range" />
                              ) : (
                                <CheckCircle className="w-5 h-5 text-success" />
                              )}
                            </div>
                            <div className="flex-1 min-w-0">
                              <div className="flex flex-wrap items-center gap-2">
                                <p className="font-medium text-foreground">{lab.testName}</p>
                                {lab.testCategory && (
                                  <Badge variant="outline" className="text-xs">
                                    {lab.testCategory.toUpperCase()}
                                  </Badge>
                                )}
                                {lab.releasedToPatient && (
                                  <Badge variant="secondary" className="text-xs gap-1">
                                    <Eye className="w-3 h-3" />
                                    Released
                                  </Badge>
                                )}
                              </div>
                              <p className="text-sm text-muted-foreground">
                                {format(lab.testDate, 'MMM d, yyyy')}
                                {lab.referenceRange && ` • Ref: ${lab.referenceRange}`}
                              </p>
                              {unflaggedOutside && (
                                <p className="text-sm text-warning">Outside its reference range, but not marked abnormal</p>
                              )}
                            </div>
                            <div className="text-right">
                              <p className={cn(
                                "text-xl font-bold whitespace-nowrap",
                                lab.isAbnormal ? "text-destructive" : unflaggedOutside ? "text-warning" : "text-foreground"
                              )}>
                                {lab.value} {lab.unit}
                              </p>
                            </div>
                            <div className="flex items-center gap-1 ml-auto">
                            <Button
                              variant="ghost"
                              size="icon"
                              aria-label={lab.releasedToPatient ? `Withdraw ${lab.testName} from the patient portal` : `Release ${lab.testName} to the patient portal`}
                              onClick={() => handleToggleRelease(lab)}
                              title={lab.releasedToPatient
                                ? "Visible in the patient portal — click to withdraw"
                                : "Not visible to the patient — click to release to their portal"}
                            >
                              {lab.releasedToPatient ? (
                                <Eye className="w-4 h-4 text-primary" />
                              ) : (
                                <EyeOff className="w-4 h-4 text-muted-foreground" />
                              )}
                            </Button>
                            <Button
                              variant="ghost"
                              size="icon"
                              onClick={() => startEditingNote(lab)}
                              aria-label={`Note on ${lab.testName}`}
                              title="Add physician note"
                            >
                              <MessageSquare className={cn("w-4 h-4", lab.physicianNotes ? "text-primary" : "text-muted-foreground")} />
                            </Button>
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              disabled={!lab.patientId}
                              aria-label={`Open result follow-up for ${lab.testName}`}
                              title={lab.patientId ? undefined : "Link this result to a patient before tracking follow-up"}
                              onClick={() => void unsavedWork.request(() => setActiveFollowthroughId(lab.id))}
                            >
                              Open result follow-up
                            </Button>
                            </div>
                          </div>
                          {activeFollowthroughId === lab.id && lab.patientId && (
                            <div className="mt-4 border-t border-border pt-4">
                              <ResultFollowthroughPanel
                                key={`${lab.patientId}:${lab.id}`}
                                patientId={lab.patientId}
                                initialSource={{ id: lab.id, kind: 'lab', label: lab.testName }}
                                onClose={() => setActiveFollowthroughId(null)}
                              />
                            </div>
                          )}
                          {editingNote === lab.id && (
                            <div className="mt-3 pt-3 border-t border-border space-y-2">
                              <Textarea
                                placeholder="Add your interpretation or notes..."
                                value={noteText}
                                onChange={(e) => setNoteText(e.target.value)}
                                rows={2}
                              />
                              <div className="flex gap-2">
                                <Button size="sm" onClick={() => handleSaveNote(lab.id)}>
                                  <Save className="w-3 h-3 mr-1" />
                                  Save
                                </Button>
                                <Button size="sm" variant="ghost" onClick={() => setEditingNote(null)}>
                                  Cancel
                                </Button>
                              </div>
                            </div>
                          )}
                          {lab.physicianNotes && editingNote !== lab.id && (
                            <p className="mt-2 text-sm text-muted-foreground italic border-t border-border pt-2">
                              <strong>Note:</strong> {lab.physicianNotes}
                            </p>
                          )}
                        </div>
                        );
                      })}
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        ) : null}
      </div>
    </div>
  );
}