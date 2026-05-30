import { useState, useEffect } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import { 
  Plus, 
  AlertCircle, 
  CheckCircle,
  Edit2,
  Trash2,
  Save,
  Sparkles,
  Loader2,
  Search,
} from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/hooks/useAuth';
import { toast } from 'sonner';
import { format } from 'date-fns';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { cn } from '@/lib/utils';
import { OrderSetFireDialog, type MatchedOrderSet } from './OrderSetFireDialog';

interface PatientProblem {
  id: string;
  patientId?: string;
  patientName: string;
  problemName: string;
  icdCode?: string;
  onsetDate?: Date;
  resolutionDate?: Date;
  status: 'active' | 'resolved' | 'inactive';
  severity: 'mild' | 'moderate' | 'severe';
  notes?: string;
  createdAt: Date;
  updatedAt: Date;
}

interface PatientProblemsViewProps {
  patientId: string;
  patientName: string;
}

interface IcdSuggestion {
  code: string;
  description: string;
  category?: string;
}

export function PatientProblemsView({ patientId, patientName }: PatientProblemsViewProps) {
  const { user } = useAuth();
  const [problems, setProblems] = useState<PatientProblem[]>([]);
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [editingProblem, setEditingProblem] = useState<PatientProblem | null>(null);
  const [suggestQuery, setSuggestQuery] = useState('');
  const [suggestions, setSuggestions] = useState<IcdSuggestion[]>([]);
  const [suggestLoading, setSuggestLoading] = useState(false);
  const [addingCode, setAddingCode] = useState<string | null>(null);
  const [dialogIcdQuery, setDialogIcdQuery] = useState('');
  const [dialogIcdResults, setDialogIcdResults] = useState<IcdSuggestion[]>([]);
  const [dialogIcdLoading, setDialogIcdLoading] = useState(false);
  const [formData, setFormData] = useState({
    problemName: '',
    icdCode: '',
    onsetDate: '',
    resolutionDate: '',
    status: 'active' as 'active' | 'resolved' | 'inactive',
    severity: 'moderate' as 'mild' | 'moderate' | 'severe',
    notes: '',
  });
  const [fireMatches, setFireMatches] = useState<MatchedOrderSet[]>([]);
  const [fireTrigger, setFireTrigger] = useState<{ problemId?: string; reason: string } | null>(null);

  const checkAutoFire = async (problem: { id?: string; problem_name: string; icd_code: string | null }) => {
    if (!user) return;
    const { data: sets } = await supabase
      .from('order_sets')
      .select('id, name, icd_code, diagnosis, orders, auto_fire, trigger_icd_codes, trigger_keywords')
      .eq('physician_id', user.id)
      .eq('auto_fire', true);
    if (!sets || sets.length === 0) return;

    const lcName = problem.problem_name.toLowerCase();
    const matches = sets.filter((s: any) => {
      if (problem.icd_code && s.icd_code === problem.icd_code) return true;
      if (problem.icd_code && Array.isArray(s.trigger_icd_codes) && s.trigger_icd_codes.includes(problem.icd_code)) return true;
      if (Array.isArray(s.trigger_keywords) && s.trigger_keywords.some((kw: string) => kw && lcName.includes(kw.toLowerCase()))) return true;
      return false;
    });
    if (matches.length === 0) return;

    // Filter out sets fired in last 30 days for this patient
    const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
    const { data: recent } = await supabase
      .from('order_set_fires')
      .select('order_set_id')
      .eq('physician_id', user.id)
      .eq('patient_id', patientId)
      .in('order_set_id', matches.map((m: any) => m.id))
      .gte('created_at', since);
    const fired = new Set((recent || []).map((r: any) => r.order_set_id));
    const fresh = matches.filter((m: any) => !fired.has(m.id));
    if (fresh.length === 0) return;

    setFireMatches(fresh.map((m: any) => ({
      id: m.id,
      name: m.name,
      icd_code: m.icd_code,
      diagnosis: m.diagnosis,
      orders: (m.orders as any) || [],
    })));
    setFireTrigger({
      problemId: problem.id,
      reason: `${problem.problem_name}${problem.icd_code ? ` (${problem.icd_code})` : ''}`,
    });
  };

  useEffect(() => {
    if (user && patientId) fetchProblems();
  }, [user, patientId]);

  const fetchProblems = async () => {
    if (!user) return;
    const { data } = await supabase
      .from('patient_problems')
      .select('*')
      .eq('physician_id', user.id)
      .eq('patient_id', patientId)
      .order('status', { ascending: true })
      .order('onset_date', { ascending: false });

    if (data) {
      setProblems(data.map(p => ({
        id: p.id,
        patientId: p.patient_id || undefined,
        patientName: p.patient_name,
        problemName: p.problem_name,
        icdCode: p.icd_code || undefined,
        onsetDate: p.onset_date ? new Date(p.onset_date) : undefined,
        resolutionDate: p.resolution_date ? new Date(p.resolution_date) : undefined,
        status: p.status as 'active' | 'resolved' | 'inactive',
        severity: (p.severity || 'moderate') as 'mild' | 'moderate' | 'severe',
        notes: p.notes || undefined,
        createdAt: new Date(p.created_at),
        updatedAt: new Date(p.updated_at),
      })));
    }
  };

  const handleOpenDialog = (problem?: PatientProblem) => {
    if (problem) {
      setEditingProblem(problem);
      setFormData({
        problemName: problem.problemName,
        icdCode: problem.icdCode || '',
        onsetDate: problem.onsetDate ? format(problem.onsetDate, 'yyyy-MM-dd') : '',
        resolutionDate: problem.resolutionDate ? format(problem.resolutionDate, 'yyyy-MM-dd') : '',
        status: problem.status,
        severity: problem.severity,
        notes: problem.notes || '',
      });
    } else {
      setEditingProblem(null);
      setFormData({
        problemName: '',
        icdCode: '',
        onsetDate: '',
        resolutionDate: '',
        status: 'active',
        severity: 'moderate',
        notes: '',
      });
    }
    setIsDialogOpen(true);
  };

  const handleSave = async () => {
    if (!user || !formData.problemName) {
      toast.error('Please enter a problem name');
      return;
    }

    const problemData = {
      physician_id: user.id,
      patient_id: patientId,
      patient_name: patientName,
      problem_name: formData.problemName,
      icd_code: formData.icdCode || null,
      onset_date: formData.onsetDate || null,
      resolution_date: formData.resolutionDate || null,
      status: formData.status,
      severity: formData.severity,
      notes: formData.notes || null,
    };

    if (editingProblem) {
      await supabase.from('patient_problems').update(problemData).eq('id', editingProblem.id);
      toast.success('Problem updated');
    } else {
      const { data: inserted } = await supabase.from('patient_problems').insert(problemData).select().single();
      toast.success('Problem added');
      if (inserted && problemData.status === 'active') {
        checkAutoFire({ id: inserted.id, problem_name: problemData.problem_name, icd_code: problemData.icd_code });
      }
    }

    setIsDialogOpen(false);
    fetchProblems();
  };

  const handleDelete = async (id: string) => {
    await supabase.from('patient_problems').delete().eq('id', id);
    toast.success('Problem removed');
    fetchProblems();
  };

  const handleResolve = async (problem: PatientProblem) => {
    await supabase.from('patient_problems').update({
      status: 'resolved',
      resolution_date: new Date().toISOString().split('T')[0],
    }).eq('id', problem.id);
    toast.success('Problem marked as resolved');
    fetchProblems();
  };

  const activeProblems = problems.filter(p => p.status === 'active');
  const resolvedProblems = problems.filter(p => p.status !== 'active');

  const getSeverityColor = (severity: string) => {
    switch (severity) {
      case 'mild': return 'bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400';
      case 'moderate': return 'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400';
      case 'severe': return 'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400';
      default: return 'bg-muted text-muted-foreground';
    }
  };

  const lookupIcd = async (query: string): Promise<IcdSuggestion[]> => {
    const { data, error } = await supabase.functions.invoke('icd-lookup', {
      body: { query, type: 'icd10' },
    });
    if (error) throw error;
    return (data?.results || []) as IcdSuggestion[];
  };

  const runSuggestions = async () => {
    if (!suggestQuery.trim()) return;
    setSuggestLoading(true);
    try {
      setSuggestions(await lookupIcd(suggestQuery.trim()));
    } catch (e) {
      toast.error('Could not fetch ICD-10 suggestions');
    } finally {
      setSuggestLoading(false);
    }
  };

  const runDialogIcdSearch = async () => {
    if (!dialogIcdQuery.trim()) return;
    setDialogIcdLoading(true);
    try {
      setDialogIcdResults(await lookupIcd(dialogIcdQuery.trim()));
    } catch (e) {
      toast.error('Could not fetch ICD-10 codes');
    } finally {
      setDialogIcdLoading(false);
    }
  };

  const addFromSuggestion = async (s: IcdSuggestion) => {
    if (!user) return;
    if (problems.some(p => p.icdCode === s.code && p.status === 'active')) {
      toast.info('Already on the active problem list');
      return;
    }
    setAddingCode(s.code);
    const { data: inserted, error } = await supabase.from('patient_problems').insert({
      physician_id: user.id,
      patient_id: patientId,
      patient_name: patientName,
      problem_name: s.description,
      icd_code: s.code,
      onset_date: new Date().toISOString().split('T')[0],
      status: 'active',
      severity: 'moderate',
    }).select().single();
    setAddingCode(null);
    if (error) {
      toast.error('Could not add problem');
    } else {
      toast.success(`${s.code} added`);
      if (inserted) checkAutoFire({ id: inserted.id, problem_name: s.description, icd_code: s.code });
      fetchProblems();
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-medium text-foreground">Problem List</h2>
        <Button size="sm" onClick={() => handleOpenDialog()}>
          <Plus className="w-4 h-4 mr-2" />
          Add Problem
        </Button>
      </div>

      {/* AI ICD-10 Suggestions */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-primary" />
            ICD-10 Suggestions
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex gap-2">
            <Input
              value={suggestQuery}
              onChange={(e) => setSuggestQuery(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && runSuggestions()}
              placeholder="Describe the condition (e.g., 'poorly controlled type 2 diabetes with neuropathy')"
            />
            <Button onClick={runSuggestions} disabled={suggestLoading || !suggestQuery.trim()}>
              {suggestLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
              <span className="ml-2 hidden sm:inline">Suggest</span>
            </Button>
          </div>
          {suggestions.length > 0 && (
            <div className="space-y-2">
              {suggestions.map((s) => {
                const alreadyAdded = problems.some(p => p.icdCode === s.code && p.status === 'active');
                return (
                  <div key={s.code} className="flex items-start justify-between gap-3 p-3 rounded-lg border border-border hover:bg-muted/40 transition-colors">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <Badge variant="outline" className="text-xs font-mono">{s.code}</Badge>
                        {s.category && <Badge variant="secondary" className="text-xs">{s.category}</Badge>}
                      </div>
                      <p className="text-sm text-foreground mt-1">{s.description}</p>
                    </div>
                    <Button
                      size="sm"
                      variant={alreadyAdded ? 'ghost' : 'default'}
                      disabled={alreadyAdded || addingCode === s.code}
                      onClick={() => addFromSuggestion(s)}
                    >
                      {addingCode === s.code ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : alreadyAdded ? (
                        <><CheckCircle className="w-3.5 h-3.5 mr-1" />Added</>
                      ) : (
                        <><Plus className="w-3.5 h-3.5 mr-1" />Add</>
                      )}
                    </Button>
                  </div>
                );
              })}
            </div>
          )}
          {!suggestLoading && suggestions.length === 0 && (
            <p className="text-xs text-muted-foreground">
              Type a clinical phrase and click Suggest to get one-click ICD-10 codes for this patient's problem list.
            </p>
          )}
        </CardContent>
      </Card>

      {/* Active Problems */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-amber-500" />
            Active Problems ({activeProblems.length})
          </CardTitle>
        </CardHeader>
        <CardContent>
          {activeProblems.length === 0 ? (
            <p className="text-sm text-muted-foreground">No active problems</p>
          ) : (
            <div className="space-y-3">
              {activeProblems.map(problem => (
                <div key={problem.id} className="flex items-center justify-between p-3 rounded-lg border border-border">
                  <div className="flex-1">
                    <div className="flex items-center gap-2 mb-1">
                      <span className="font-medium text-foreground">{problem.problemName}</span>
                      {problem.icdCode && (
                        <Badge variant="outline" className="text-xs">{problem.icdCode}</Badge>
                      )}
                      <Badge className={cn("text-xs", getSeverityColor(problem.severity))}>
                        {problem.severity}
                      </Badge>
                    </div>
                    <div className="text-sm text-muted-foreground">
                      {problem.onsetDate && `Onset: ${format(problem.onsetDate, 'MMM d, yyyy')}`}
                      {problem.notes && ` • ${problem.notes}`}
                    </div>
                  </div>
                  <div className="flex gap-1">
                    <Button variant="ghost" size="icon" onClick={() => handleResolve(problem)} title="Mark resolved">
                      <CheckCircle className="w-4 h-4 text-green-600" />
                    </Button>
                    <Button variant="ghost" size="icon" onClick={() => handleOpenDialog(problem)}>
                      <Edit2 className="w-4 h-4" />
                    </Button>
                    <Button variant="ghost" size="icon" onClick={() => handleDelete(problem.id)}>
                      <Trash2 className="w-4 h-4 text-destructive" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Resolved Problems */}
      {resolvedProblems.length > 0 && (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base flex items-center gap-2">
              <CheckCircle className="w-4 h-4 text-green-500" />
              Resolved/Inactive ({resolvedProblems.length})
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="space-y-2">
              {resolvedProblems.map(problem => (
                <div key={problem.id} className="flex items-center justify-between p-2 rounded-lg bg-muted/50">
                  <div>
                    <span className="text-sm text-muted-foreground line-through">{problem.problemName}</span>
                    {problem.resolutionDate && (
                      <span className="text-xs text-muted-foreground ml-2">
                        Resolved {format(problem.resolutionDate, 'MMM yyyy')}
                      </span>
                    )}
                  </div>
                  <Button variant="ghost" size="icon" onClick={() => handleOpenDialog(problem)}>
                    <Edit2 className="w-3 h-3" />
                  </Button>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      <Dialog open={isDialogOpen} onOpenChange={setIsDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{editingProblem ? 'Edit Problem' : 'Add Problem'}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2">
              <Label>Problem Name *</Label>
              <Input value={formData.problemName} onChange={(e) => setFormData({ ...formData, problemName: e.target.value })} placeholder="e.g., Type 2 Diabetes Mellitus" />
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label>ICD-10 Code</Label>
                <Input value={formData.icdCode} onChange={(e) => setFormData({ ...formData, icdCode: e.target.value })} placeholder="e.g., E11.9" />
              </div>
              <div className="space-y-2">
                <Label>Severity</Label>
                <Select value={formData.severity} onValueChange={(v) => setFormData({ ...formData, severity: v as 'mild' | 'moderate' | 'severe' })}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="mild">Mild</SelectItem>
                    <SelectItem value="moderate">Moderate</SelectItem>
                    <SelectItem value="severe">Severe</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="space-y-2 rounded-lg border border-dashed border-border p-3">
              <Label className="flex items-center gap-2 text-xs">
                <Sparkles className="w-3.5 h-3.5 text-primary" />Look up ICD-10 by description
              </Label>
              <div className="flex gap-2">
                <Input
                  value={dialogIcdQuery}
                  onChange={(e) => setDialogIcdQuery(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), runDialogIcdSearch())}
                  placeholder="e.g., hypertension with CKD"
                />
                <Button type="button" variant="outline" onClick={runDialogIcdSearch} disabled={dialogIcdLoading || !dialogIcdQuery.trim()}>
                  {dialogIcdLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
                </Button>
              </div>
              {dialogIcdResults.length > 0 && (
                <div className="max-h-40 overflow-auto space-y-1">
                  {dialogIcdResults.map(r => (
                    <button
                      key={r.code}
                      type="button"
                      onClick={() => setFormData(prev => ({ ...prev, icdCode: r.code, problemName: prev.problemName || r.description }))}
                      className="w-full text-left px-2 py-1.5 rounded hover:bg-muted text-xs flex items-start gap-2"
                    >
                      <Badge variant="outline" className="font-mono shrink-0">{r.code}</Badge>
                      <span className="text-foreground">{r.description}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label>Onset Date</Label>
                <Input type="date" value={formData.onsetDate} onChange={(e) => setFormData({ ...formData, onsetDate: e.target.value })} />
              </div>
              <div className="space-y-2">
                <Label>Status</Label>
                <Select value={formData.status} onValueChange={(v) => setFormData({ ...formData, status: v as 'active' | 'resolved' | 'inactive' })}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="active">Active</SelectItem>
                    <SelectItem value="resolved">Resolved</SelectItem>
                    <SelectItem value="inactive">Inactive</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
            {formData.status === 'resolved' && (
              <div className="space-y-2">
                <Label>Resolution Date</Label>
                <Input type="date" value={formData.resolutionDate} onChange={(e) => setFormData({ ...formData, resolutionDate: e.target.value })} />
              </div>
            )}
            <div className="space-y-2">
              <Label>Notes</Label>
              <Textarea value={formData.notes} onChange={(e) => setFormData({ ...formData, notes: e.target.value })} placeholder="Additional notes..." />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setIsDialogOpen(false)}>Cancel</Button>
            <Button onClick={handleSave}>
              <Save className="w-4 h-4 mr-2" />
              Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {fireTrigger && fireMatches.length > 0 && (
        <OrderSetFireDialog
          open={true}
          onOpenChange={(o) => { if (!o) { setFireTrigger(null); setFireMatches([]); } }}
          matches={fireMatches}
          patientId={patientId}
          patientName={patientName}
          problemId={fireTrigger.problemId}
          triggerReason={fireTrigger.reason}
        />
      )}
    </div>
  );
}
