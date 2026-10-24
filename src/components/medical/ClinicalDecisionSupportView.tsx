import { useState, useEffect } from 'react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { ShieldAlert, AlertTriangle, AlertCircle, Info, Search, Loader2, Pill, FlaskConical, Brain, BookOpen, X } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/hooks/useAuth';
import { toast } from 'sonner';
import { CitationList, type Citation } from './CitationList';
import { useVerifiedCitations } from '@/hooks/useVerifiedCitations';
import {
  clearEvidenceSnippet,
  formatSnippetForPrompt,
  getEvidenceSnippet,
  onEvidenceSnippetChange,
  type EvidenceSnippet,
} from '@/utils/evidenceSnippetBus';

interface CDSAlert {
  id: string;
  type: 'drug-drug' | 'drug-allergy' | 'duplicate-order' | 'guideline';
  severity: 'critical' | 'warning' | 'info';
  title: string;
  description: string;
  recommendation?: string;
}

export function ClinicalDecisionSupportView() {
  const { user } = useAuth();
  const [patients, setPatients] = useState<any[]>([]);
  const [selectedPatientId, setSelectedPatientId] = useState('');
  const [alerts, setAlerts] = useState<CDSAlert[]>([]);
  const [loading, setLoading] = useState(false);
  const [guidelineLoading, setGuidelineLoading] = useState(false);
  const [guidelineRecommendations, setGuidelineRecommendations] = useState('');
  const {
    citations: guidelineCitations,
    verifying: verifyingGuidelineCitations,
    receive: receiveGuidelineCitations,
  } = useVerifiedCitations();
  const [usedSnippet, setUsedSnippet] = useState<EvidenceSnippet | null>(null);

  // Drug interaction check
  const [drug1, setDrug1] = useState('');
  const [drug2, setDrug2] = useState('');

  const [evidenceSnippet, setEvidenceSnippetState] = useState<EvidenceSnippet | null>(
    () => getEvidenceSnippet('cds'),
  );

  useEffect(() => {
    if (user) fetchPatients();
  }, [user]);

  useEffect(() => {
    return onEvidenceSnippetChange('cds', setEvidenceSnippetState);
  }, []);


  const fetchPatients = async () => {
    if (!user) return;
    const { data } = await supabase
      .from('patients')
      .select('id, first_name, last_name, allergies, current_medications')
      .eq('physician_id', user.id)
      .order('last_name');
    if (data) setPatients(data);
  };

  const selectedPatient = patients.find(p => p.id === selectedPatientId);

  const runDrugAllergyCheck = async () => {
    if (!selectedPatient) return;
    setLoading(true);
    const newAlerts: CDSAlert[] = [];

    // Check current medications against allergies
    const allergies = (selectedPatient.allergies || []).map((a: string) => a.toLowerCase());
    const medications = selectedPatient.current_medications || [];

    // Common drug-allergy mappings
    const allergyDrugMap: Record<string, string[]> = {
      penicillin: ['amoxicillin', 'ampicillin', 'penicillin', 'augmentin', 'piperacillin'],
      sulfa: ['sulfamethoxazole', 'bactrim', 'trimethoprim-sulfamethoxazole', 'sulfasalazine'],
      aspirin: ['aspirin', 'ibuprofen', 'naproxen', 'ketorolac'],
      codeine: ['codeine', 'hydrocodone', 'oxycodone', 'morphine', 'tramadol'],
      nsaids: ['ibuprofen', 'naproxen', 'celecoxib', 'meloxicam', 'diclofenac'],
    };

    allergies.forEach((allergy: string) => {
      const relatedDrugs = allergyDrugMap[allergy] || [allergy];
      medications.forEach((med: string) => {
        const medLower = med.toLowerCase();
        if (relatedDrugs.some(d => medLower.includes(d))) {
          newAlerts.push({
            id: `allergy-${allergy}-${med}`,
            type: 'drug-allergy',
            severity: 'critical',
            title: `Drug-Allergy Interaction: ${med}`,
            description: `Patient has documented allergy to "${allergy}" which may cross-react with ${med}.`,
            recommendation: `Consider alternative medication. Verify allergy details with patient.`,
          });
        }
      });
    });

    // Check for duplicate medications
    const { data: prescriptions } = await supabase
      .from('prescriptions')
      .select('medication_name, status')
      .eq('physician_id', user!.id)
      .eq('patient_id', selectedPatientId)
      .eq('status', 'active');

    if (prescriptions) {
      const medNames = prescriptions.map(p => p.medication_name.toLowerCase());
      const seen = new Set<string>();
      medNames.forEach(name => {
        const base = name.split(' ')[0];
        if (seen.has(base)) {
          newAlerts.push({
            id: `dup-${base}`,
            type: 'duplicate-order',
            severity: 'warning',
            title: `Potential Duplicate: ${base}`,
            description: `Multiple active prescriptions found containing "${base}".`,
            recommendation: 'Review and reconcile duplicate prescriptions.',
          });
        }
        seen.add(base);
      });
    }

    // Check for duplicate lab orders
    const { data: labOrders } = await supabase
      .from('lab_orders')
      .select('test_name, order_date, status')
      .eq('physician_id', user!.id)
      .eq('patient_id', selectedPatientId)
      .in('status', ['pending', 'ordered']);

    if (labOrders) {
      const labMap = new Map<string, number>();
      labOrders.forEach(l => {
        const key = l.test_name.toLowerCase();
        labMap.set(key, (labMap.get(key) || 0) + 1);
      });
      labMap.forEach((count, name) => {
        if (count > 1) {
          newAlerts.push({
            id: `dup-lab-${name}`,
            type: 'duplicate-order',
            severity: 'warning',
            title: `Duplicate Lab Order: ${name}`,
            description: `${count} pending/ordered lab orders for "${name}" found.`,
            recommendation: 'Cancel duplicate lab orders to avoid unnecessary testing.',
          });
        }
      });
    }

    if (newAlerts.length === 0) {
      newAlerts.push({
        id: 'no-alerts',
        type: 'guideline',
        severity: 'info',
        title: 'No Alerts Found',
        description: 'No drug-allergy interactions, duplicate orders, or other concerns detected.',
      });
    }

    try {
      const rows = newAlerts
        .filter(a => a.severity !== 'info')
        .map(a => ({
          physician_id: user!.id,
          patient_id: selectedPatientId,
          rule_id: a.id,
          rule_title: a.title,
          severity: a.severity,
          status: 'fired',
        }));
      // fire-and-forget: a log of which alerts fired, not the alerts themselves; they are already on screen.
      if (rows.length) await supabase.from('cds_rule_fires').insert(rows);
    } catch { /* non-blocking */ }

    setAlerts(newAlerts);
    setLoading(false);
  };

  const dismissAlert = async (alert: CDSAlert, reason: string) => {
    if (!user || !selectedPatientId) return;
    try {
      const { error } = await supabase.from('cds_rule_fires').insert({
        physician_id: user.id,
        patient_id: selectedPatientId,
        rule_id: alert.id,
        rule_title: alert.title,
        severity: alert.severity,
        status: 'dismissed',
        dismissed_reason: reason,
        dismissed_by: user.id,
        dismissed_at: new Date().toISOString(),
      });
      if (error) throw error;
      setAlerts(prev => prev.filter(a => a.id !== alert.id));
      toast.success(`Dismissed: ${reason}`);
    } catch {
      toast.error('Failed to dismiss alert');
    }
  };

  const runDrugInteractionCheck = async () => {
    if (!drug1 || !drug2) {
      toast.error('Please enter both medications');
      return;
    }
    setLoading(true);
    try {
      const { data, error } = await supabase.functions.invoke('drug-interaction', {
        body: { drug1, drug2 },
      });
      if (error) throw error;
      const result = data?.result || data?.interaction || 'No interaction data available.';
      setAlerts([{
        id: 'interaction-check',
        type: 'drug-drug',
        severity: result.toLowerCase().includes('no significant') ? 'info' : 'warning',
        title: `${drug1} ↔ ${drug2}`,
        description: typeof result === 'string' ? result : JSON.stringify(result),
      }]);
    } catch (err) {
      toast.error('Failed to check drug interaction');
    }
    setLoading(false);
  };

  const getGuidelineRecommendations = async () => {
    if (!selectedPatient) {
      toast.error('Select a patient first');
      return;
    }
    setGuidelineLoading(true);
    try {
      const { data, error } = await supabase.functions.invoke('clinical-decision-support', {
        body: {
          patientContext: {
            // id is not used in the prompt — it names the patient in the PHI
            // disclosure the edge function records before sending.
            id: selectedPatient.id,
            name: `${selectedPatient.first_name} ${selectedPatient.last_name}`,
            allergies: selectedPatient.allergies || [],
            medications: selectedPatient.current_medications || [],
          },
          extraContext: evidenceSnippet ? formatSnippetForPrompt(evidenceSnippet) : undefined,
        },
      });
      if (error) throw error;
      setGuidelineRecommendations(data?.recommendations || 'No recommendations generated.');
      void receiveGuidelineCitations(Array.isArray(data?.citations) ? data.citations : []);
      setUsedSnippet(evidenceSnippet);
    } catch (err) {
      toast.error('Failed to get guideline recommendations');
    }
    setGuidelineLoading(false);
  };

  const severityIcon = (severity: string) => {
    switch (severity) {
      case 'critical': return <ShieldAlert className="h-5 w-5 text-destructive" />;
      case 'warning': return <AlertTriangle className="h-5 w-5 text-warning" />;
      default: return <Info className="h-5 w-5 text-info" />;
    }
  };

  const severityBadge = (severity: string) => {
    switch (severity) {
      case 'critical': return <Badge variant="destructive">Critical</Badge>;
      case 'warning': return <Badge className="bg-warning text-primary-foreground">Warning</Badge>;
      default: return <Badge variant="secondary">Info</Badge>;
    }
  };

  return (
    <ScrollArea className="flex-1">
      <div className="p-4 md:p-6 space-y-6 max-w-6xl mx-auto">
        <div>
          <h1 className="text-2xl font-bold text-foreground flex items-center gap-2">
            <ShieldAlert className="h-6 w-6 text-primary" />
            Clinical Decision Support
          </h1>
          <p className="text-muted-foreground">Drug-allergy checks, duplicate detection, and guideline recommendations</p>
        </div>

        <Tabs defaultValue="patient-check">
          <TabsList>
            <TabsTrigger value="patient-check">Patient Safety Check</TabsTrigger>
            <TabsTrigger value="drug-interaction">Drug Interaction</TabsTrigger>
            <TabsTrigger value="guidelines">AI Guidelines</TabsTrigger>
          </TabsList>

          <TabsContent value="patient-check" className="space-y-4">
            <Card>
              <CardHeader>
                <CardTitle className="text-lg">Patient Safety Analysis</CardTitle>
                <CardDescription>Check for drug-allergy interactions, duplicate orders, and safety concerns</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="flex gap-4 items-end">
                  <div className="flex-1">
                    <Label>Select Patient</Label>
                    <Select value={selectedPatientId} onValueChange={setSelectedPatientId}>
                      <SelectTrigger><SelectValue placeholder="Choose a patient..." /></SelectTrigger>
                      <SelectContent>
                        {patients.map(p => (
                          <SelectItem key={p.id} value={p.id}>
                            {p.last_name}, {p.first_name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <Button onClick={runDrugAllergyCheck} disabled={!selectedPatientId || loading}>
                    {loading ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <Search className="h-4 w-4 mr-2" />}
                    Run Check
                  </Button>
                </div>

                {selectedPatient && (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="p-3 rounded-lg bg-muted/50">
                      <p className="text-sm font-medium flex items-center gap-1"><AlertCircle className="h-4 w-4" /> Allergies</p>
                      <div className="flex flex-wrap gap-1 mt-1">
                        {(selectedPatient.allergies || []).length > 0
                          ? selectedPatient.allergies.map((a: string) => <Badge key={a} variant="destructive" className="text-xs">{a}</Badge>)
                          : <span className="text-xs text-muted-foreground">None documented</span>
                        }
                      </div>
                    </div>
                    <div className="p-3 rounded-lg bg-muted/50">
                      <p className="text-sm font-medium flex items-center gap-1"><Pill className="h-4 w-4" /> Current Medications</p>
                      <div className="flex flex-wrap gap-1 mt-1">
                        {(selectedPatient.current_medications || []).length > 0
                          ? selectedPatient.current_medications.map((m: string) => <Badge key={m} variant="outline" className="text-xs">{m}</Badge>)
                          : <span className="text-xs text-muted-foreground">None documented</span>
                        }
                      </div>
                    </div>
                  </div>
                )}
              </CardContent>
            </Card>

            {alerts.length > 0 && (
              <div className="space-y-3">
                <h3 className="font-semibold text-foreground">Alerts ({alerts.length})</h3>
                {alerts.map(alert => (
                  <Card key={alert.id} className={alert.severity === 'critical' ? 'border-destructive' : ''}>
                    <CardContent className="py-4">
                      <div className="flex items-start gap-3">
                        {severityIcon(alert.severity)}
                        <div className="flex-1">
                          <div className="flex items-center gap-2 mb-1">
                            <span className="font-medium text-foreground">{alert.title}</span>
                            {severityBadge(alert.severity)}
                          </div>
                          <p className="text-sm text-muted-foreground">{alert.description}</p>
                          {alert.recommendation && (
                            <p className="text-sm text-primary mt-1">💡 {alert.recommendation}</p>
                          )}
                          {alert.severity !== 'info' && (
                            <div className="mt-2 flex flex-wrap gap-2">
                              {['Not clinically relevant', 'Patient declined', 'Already addressed', 'Other'].map(reason => (
                                <Button key={reason} variant="outline" size="sm" onClick={() => dismissAlert(alert, reason)}>
                                  Dismiss: {reason}
                                </Button>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                    </CardContent>
                  </Card>
                ))}
              </div>
            )}
          </TabsContent>

          <TabsContent value="drug-interaction" className="space-y-4">
            <Card>
              <CardHeader>
                <CardTitle className="text-lg">Drug-Drug Interaction Checker</CardTitle>
                <CardDescription>Check for interactions between two medications</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <Label>Medication 1</Label>
                    <Input value={drug1} onChange={e => setDrug1(e.target.value)} placeholder="e.g. Warfarin" />
                  </div>
                  <div>
                    <Label>Medication 2</Label>
                    <Input value={drug2} onChange={e => setDrug2(e.target.value)} placeholder="e.g. Aspirin" />
                  </div>
                </div>
                <Button onClick={runDrugInteractionCheck} disabled={loading}>
                  {loading ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <FlaskConical className="h-4 w-4 mr-2" />}
                  Check Interaction
                </Button>
              </CardContent>
            </Card>

            {alerts.length > 0 && alerts[0].type === 'drug-drug' && (
              <Card>
                <CardContent className="py-4">
                  <div className="flex items-start gap-3">
                    {severityIcon(alerts[0].severity)}
                    <div>
                      <p className="font-medium text-foreground">{alerts[0].title}</p>
                      <p className="text-sm text-muted-foreground mt-1 whitespace-pre-wrap">{alerts[0].description}</p>
                    </div>
                  </div>
                </CardContent>
              </Card>
            )}
          </TabsContent>

          <TabsContent value="guidelines" className="space-y-4">
            <Card>
              <CardHeader>
                <CardTitle className="text-lg">AI Guideline Recommendations</CardTitle>
                <CardDescription>Get evidence-based recommendations for the selected patient</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                {evidenceSnippet && (
                  <div className="p-3 rounded-lg border border-primary/30 bg-primary/5 text-xs space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium flex items-center gap-1 text-primary">
                        <BookOpen className="w-3 h-3" /> Evidence snippet attached
                      </span>
                      <Button variant="ghost" size="sm" className="h-6 px-2" onClick={() => clearEvidenceSnippet('cds')}>
                        <X className="w-3 h-3" />
                      </Button>
                    </div>
                    <p className="text-muted-foreground line-clamp-3 whitespace-pre-wrap">{evidenceSnippet.text}</p>
                  </div>
                )}
                <div className="flex gap-4 items-end">
                  <div className="flex-1">
                    <Label>Select Patient</Label>
                    <Select value={selectedPatientId} onValueChange={setSelectedPatientId}>
                      <SelectTrigger><SelectValue placeholder="Choose a patient..." /></SelectTrigger>
                      <SelectContent>
                        {patients.map(p => (
                          <SelectItem key={p.id} value={p.id}>
                            {p.last_name}, {p.first_name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <Button onClick={getGuidelineRecommendations} disabled={!selectedPatientId || guidelineLoading}>
                    {guidelineLoading ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <Brain className="h-4 w-4 mr-2" />}
                    Get Recommendations
                  </Button>
                </div>

                {guidelineRecommendations && (
                  <div className="p-4 rounded-lg bg-muted/50 whitespace-pre-wrap text-sm text-foreground">
                    {guidelineRecommendations}
                    <CitationList citations={guidelineCitations} verifying={verifyingGuidelineCitations} />
                    {usedSnippet?.citations && usedSnippet.citations.length > 0 && (
                      <CitationList
                        citations={usedSnippet.citations}
                        title={`From attached Evidence snippet${usedSnippet.question ? ` — "${usedSnippet.question}"` : ''}`}
                      />
                    )}
                  </div>
                )}
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>
      </div>
    </ScrollArea>
  );
}
