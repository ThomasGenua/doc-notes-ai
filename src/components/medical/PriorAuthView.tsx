import { useState, useEffect } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { FileText, Plus, Search, Clock, CheckCircle, XCircle, AlertCircle, Brain, Copy } from 'lucide-react';
import { useAuth } from '@/hooks/useAuth';
import { supabase } from '@/integrations/supabase/client';
import { format } from 'date-fns';
import { useToast } from '@/hooks/use-toast';
import { ScribeConsent } from './ScribeConsent';
import { TableSkeleton } from "@/components/TableSkeleton";

interface PriorAuth {
  id: string;
  patient_name: string;
  medication_name: string;
  status: string;
  notes: string | null;
  submitted_at: string | null;
  created_at: string;
  denial_reason?: string | null;
  appeal_notes?: string | null;
  response_at?: string | null;
}

export function PriorAuthView() {
  const { user } = useAuth();
  const { toast } = useToast();
  const [priorAuths, setPriorAuths] = useState<PriorAuth[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [showNewDialog, setShowNewDialog] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [selectedAuth, setSelectedAuth] = useState<PriorAuth | null>(null);

  const [patients, setPatients] = useState<Array<{ id: string; first_name: string; last_name: string }>>([]);
  const [aiConsented, setAiConsented] = useState(false);
  const [newAuth, setNewAuth] = useState({
    patientId: '',
    patientName: '',
    medicationName: '',
    diagnosisCode: '',
    diagnosisDescription: '',
    insuranceName: '',
    policyNumber: '',
    justification: '',
  });

  useEffect(() => {
    if (user) {
      void fetchPriorAuths();
      void supabase.from('patients').select('id,first_name,last_name').eq('physician_id', user.id).is('archived_at', null).order('last_name').then(({ data, error }) => {
        if (error) toast({ title: 'Could not load patients', variant: 'destructive' });
        setPatients(data ?? []);
      });
    }
  }, [user]);

  const fetchPriorAuths = async () => {
    if (!user) return;
    setLoading(true);

    const { data } = await supabase
      .from('prior_authorizations')
      .select('*')
      .eq('physician_id', user.id)
      .order('created_at', { ascending: false });

    setPriorAuths((data as PriorAuth[]) || []);
    setLoading(false);
  };

  const generateAILetter = async () => {
    if (!newAuth.patientId || !aiConsented || generating) return;
    setGenerating(true);

    try {
      // A dedicated, non-streaming function — not 'medical-chat', which
      // expects a single `message` string and streams its answer as
      // server-sent events rather than the JSON `{ content }` this reads.
      // Drafting a letter from fields already filled in on this form is
      // documentation, not decision support, so it carries none of
      // medical-chat's clinical gate either.
      const { data, error } = await supabase.functions.invoke('prior-auth-letter', {
        body: {
          patientId: newAuth.patientId,
          aiConsent: true,
          patientName: newAuth.patientName,
          medicationName: newAuth.medicationName,
          diagnosisCode: newAuth.diagnosisCode,
          diagnosisDescription: newAuth.diagnosisDescription,
          insuranceName: newAuth.insuranceName,
          policyNumber: newAuth.policyNumber,
          justification: newAuth.justification,
        },
      });

      if (error) throw error;
      if (!data?.content) throw new Error('AI returned nothing to use');

      setNewAuth({ ...newAuth, justification: data.content });
      toast({ title: 'Letter Generated', description: 'AI-generated prior auth letter is ready.' });
    } catch (error) {
      toast({
        title: 'Error',
        description: error instanceof Error ? error.message : 'Failed to generate letter.',
        variant: 'destructive',
      });
    }

    setGenerating(false);
  };

  const handleCreateAuth = async () => {
    if (!user || !newAuth.patientId || !newAuth.medicationName || generating) return;

    // The form's diagnosis, insurance and justification fields were being
    // written to columns `prior_authorizations` does not have, so the whole
    // insert failed and no request was ever created. They go into `notes`,
    // which is the column this screen actually reads back and offers to copy.
    const notes = [
      newAuth.diagnosisCode && `Diagnosis code: ${newAuth.diagnosisCode}`,
      newAuth.diagnosisDescription && `Diagnosis: ${newAuth.diagnosisDescription}`,
      newAuth.insuranceName && `Insurer: ${newAuth.insuranceName}`,
      newAuth.policyNumber && `Policy: ${newAuth.policyNumber}`,
      newAuth.justification && `\nClinical justification:\n${newAuth.justification}`,
    ]
      .filter(Boolean)
      .join('\n');

    const { error } = await supabase.from('prior_authorizations').insert({
      physician_id: user.id,
      patient_id: newAuth.patientId,
      patient_name: newAuth.patientName,
      medication_name: newAuth.medicationName,
      notes: notes || null,
      status: 'pending',
    });

    if (error) {
      toast({ title: 'Error', description: 'Failed to create prior authorization.', variant: 'destructive' });
    } else {
      toast({ title: 'Created', description: 'Prior authorization request created.' });
      setShowNewDialog(false);
      setAiConsented(false);
      setNewAuth({ patientId: '', patientName: '', medicationName: '', diagnosisCode: '', diagnosisDescription: '', insuranceName: '', policyNumber: '', justification: '' });
      fetchPriorAuths();
    }
  };

  const updateStatus = async (id: string, status: string) => {
    // `decision_at` does not exist; `response_at` is the column, and the one
    // this screen renders as "Response:".
    const { error } = await supabase.from('prior_authorizations').update({
      status,
      submitted_at: status === 'submitted' ? new Date().toISOString() : undefined,
      response_at: ['approved', 'denied'].includes(status) ? new Date().toISOString() : undefined,
    }).eq('id', id);

    if (error) {
      toast({ title: 'Error', description: `Could not mark this prior auth as ${status}.`, variant: 'destructive' });
      return;
    }

    toast({ title: 'Status Updated', description: `Prior auth marked as ${status}.` });
    fetchPriorAuths();
  };

  const getStatusIcon = (status: string) => {
    switch (status) {
      case 'approved': return <CheckCircle className="w-4 h-4 text-success" />;
      case 'denied': return <XCircle className="w-4 h-4 text-destructive" />;
      case 'submitted': return <Clock className="w-4 h-4 text-info" />;
      case 'appeal': return <AlertCircle className="w-4 h-4 text-warning" />;
      default: return <Clock className="w-4 h-4 text-muted-foreground" />;
    }
  };

  const getStatusColor = (status: string) => {
    switch (status) {
      case 'approved': return 'bg-success text-success dark:bg-success/10 dark:text-success';
      case 'denied': return 'bg-destructive/10 text-destructive';
      case 'submitted': return 'bg-info text-info dark:bg-info/10 dark:text-info';
      case 'appeal': return 'bg-warning text-warning dark:bg-warning/10 dark:text-warning';
      default: return 'bg-muted text-muted-foreground';
    }
  };

  const filteredAuths = priorAuths.filter(auth => {
    const matchesSearch = auth.patient_name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      auth.medication_name.toLowerCase().includes(searchQuery.toLowerCase());
    const matchesStatus = statusFilter === 'all' || auth.status === statusFilter;
    return matchesSearch && matchesStatus;
  });

  return (
    <div className="flex-1 p-6 space-y-6 overflow-auto">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-foreground flex items-center gap-2">
            <FileText className="w-6 h-6 text-primary" />
            Prior Authorizations
          </h1>
          <p className="text-muted-foreground mt-1">Manage medication and procedure prior auth requests</p>
        </div>
        <Dialog open={showNewDialog} onOpenChange={setShowNewDialog}>
          <DialogTrigger asChild>
            <Button>
              <Plus className="w-4 h-4 mr-2" />
              New Prior Auth
            </Button>
          </DialogTrigger>
          <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle>New Prior Authorization Request</DialogTitle>
            </DialogHeader>
            <div className="space-y-4 py-4">
              <p className="text-sm text-muted-foreground">AI drafting sends the selected patient's medication, diagnosis, insurer and justification to the configured AI service. Obtain consent for this purpose. Review the draft; nothing is sent to an insurer automatically.</p>
              <ScribeConsent key={newAuth.patientId} id="prior-auth-consent" patientId={newAuth.patientId || null} consented={aiConsented} onConsented={value => setAiConsented(value)} disabled={generating || !newAuth.patientId} />
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label htmlFor="prior-auth-patient">Patient *</Label>
                  <select id="prior-auth-patient" className="w-full rounded border bg-background p-2" value={newAuth.patientId} disabled={generating}
                    onChange={event => {
                      const patient = patients.find(p => p.id === event.target.value);
                      setAiConsented(false);
                      setNewAuth({ patientId: patient?.id ?? '', patientName: patient ? patient.first_name + ' ' + patient.last_name : '', medicationName: '', diagnosisCode: '', diagnosisDescription: '', insuranceName: '', policyNumber: '', justification: '' });
                    }}>
                    <option value="">Select patient</option>
                    {patients.map(patient => <option key={patient.id} value={patient.id}>{patient.last_name}, {patient.first_name}</option>)}
                  </select>
                </div>
                <div className="space-y-2">
                  <Label>Medication Name *</Label>
                  <Input
                    value={newAuth.medicationName}
                    disabled={generating}
                    onChange={(e) => setNewAuth({ ...newAuth, medicationName: e.target.value })}
                    placeholder="Medication name"
                  />
                </div>
                <div className="space-y-2">
                  <Label>Diagnosis Code (ICD-10)</Label>
                  <Input
                    value={newAuth.diagnosisCode}
                    disabled={generating}
                    onChange={(e) => setNewAuth({ ...newAuth, diagnosisCode: e.target.value })}
                    placeholder="E11.9"
                  />
                </div>
                <div className="space-y-2">
                  <Label>Diagnosis Description</Label>
                  <Input
                    value={newAuth.diagnosisDescription}
                    disabled={generating}
                    onChange={(e) => setNewAuth({ ...newAuth, diagnosisDescription: e.target.value })}
                    placeholder="Type 2 Diabetes Mellitus"
                  />
                </div>
                <div className="space-y-2">
                  <Label>Insurance Name</Label>
                  <Input
                    value={newAuth.insuranceName}
                    disabled={generating}
                    onChange={(e) => setNewAuth({ ...newAuth, insuranceName: e.target.value })}
                    placeholder="Blue Cross Blue Shield"
                  />
                </div>
                <div className="space-y-2">
                  <Label>Policy Number</Label>
                  <Input
                    value={newAuth.policyNumber}
                    disabled={generating}
                    onChange={(e) => setNewAuth({ ...newAuth, policyNumber: e.target.value })}
                    placeholder="ABC123456"
                  />
                </div>
              </div>
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <Label>Medical Justification / Letter</Label>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={generateAILetter}
                    disabled={generating || !aiConsented || !newAuth.patientId || !newAuth.medicationName}
                  >
                    <Brain className={`w-4 h-4 mr-2 ${generating ? 'animate-pulse' : ''}`} />
                    {generating ? 'Generating...' : 'Generate with AI'}
                  </Button>
                </div>
                <Textarea
                  value={newAuth.justification}
                  disabled={generating}
                  onChange={(e) => setNewAuth({ ...newAuth, justification: e.target.value })}
                  placeholder="Enter medical necessity justification or use AI to generate..."
                  className="min-h-[200px]"
                />
              </div>
              <div className="flex justify-end gap-2">
                <Button variant="outline" onClick={() => setShowNewDialog(false)}>Cancel</Button>
                <Button onClick={handleCreateAuth} disabled={generating || !newAuth.patientId || !newAuth.medicationName}>
                  Create Request
                </Button>
              </div>
            </div>
          </DialogContent>
        </Dialog>
      </div>

      {/* Filters */}
      <div className="flex gap-4">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
          <Input
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search by patient or medication..."
            className="pl-10"
          />
        </div>
        <Select value={statusFilter} onValueChange={setStatusFilter}>
          <SelectTrigger className="w-[180px]">
            <SelectValue placeholder="Filter by status" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Status</SelectItem>
            <SelectItem value="pending">Pending</SelectItem>
            <SelectItem value="submitted">Submitted</SelectItem>
            <SelectItem value="approved">Approved</SelectItem>
            <SelectItem value="denied">Denied</SelectItem>
            <SelectItem value="appeal">Appeal</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {/* Stats */}
      <div className="grid grid-cols-5 gap-4">
        {['pending', 'submitted', 'approved', 'denied', 'appeal'].map((status) => (
          <Card key={status}>
            <CardContent className="p-4">
              <div className="flex items-center gap-2">
                {getStatusIcon(status)}
                <div>
                  <p className="text-2xl font-bold">{priorAuths.filter(a => a.status === status).length}</p>
                  <p className="text-sm text-muted-foreground capitalize">{status}</p>
                </div>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      {/* List */}
      {loading ? (
        <TableSkeleton rows={5} />
      ) : filteredAuths.length === 0 ? (
        <Card>
          <CardContent className="py-8 text-center">
            <FileText className="w-12 h-12 mx-auto text-muted-foreground mb-4" />
            <p className="text-muted-foreground">No prior authorizations found</p>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-4">
          {filteredAuths.map((auth) => (
            <Card key={auth.id}>
              <CardContent className="p-4">
                <div className="flex items-start justify-between">
                  <div className="flex gap-4">
                    <div className="w-12 h-12 rounded-xl bg-primary/10 flex items-center justify-center">
                      <FileText className="w-6 h-6 text-primary" />
                    </div>
                    <div>
                      <div className="flex items-center gap-2 mb-1">
                        <h3 className="font-medium">{auth.medication_name}</h3>
                        <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium ${getStatusColor(auth.status)}`}>
                          {getStatusIcon(auth.status)}
                          {auth.status}
                        </span>
                      </div>
                      <p className="text-sm text-muted-foreground">Patient: {auth.patient_name}</p>
                      <p className="text-xs text-muted-foreground mt-1">
                        Created: {format(new Date(auth.created_at), 'MMM d, yyyy')}
                        {auth.submitted_at && ` • Submitted: ${format(new Date(auth.submitted_at), 'MMM d, yyyy')}`}
                        {auth.response_at && ` • Response: ${format(new Date(auth.response_at), 'MMM d, yyyy')}`}
                      </p>
                    </div>
                  </div>
                  <div className="flex gap-2">
                    {auth.notes && (
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          navigator.clipboard.writeText(auth.notes || '');
                          toast({ title: 'Copied', description: 'Notes copied to clipboard.' });
                        }}
                      >
                        <Copy className="w-4 h-4 mr-1" />
                        Copy Notes
                      </Button>
                    )}
                    {auth.status === 'pending' && (
                      <Button size="sm" onClick={() => updateStatus(auth.id, 'submitted')}>
                        Mark Submitted
                      </Button>
                    )}
                    {auth.status === 'submitted' && (
                      <>
                        <Button size="sm" variant="outline" onClick={() => updateStatus(auth.id, 'approved')}>
                          Approved
                        </Button>
                        <Button size="sm" variant="destructive" onClick={() => updateStatus(auth.id, 'denied')}>
                          Denied
                        </Button>
                      </>
                    )}
                    {auth.status === 'denied' && (
                      <Button size="sm" variant="outline" onClick={() => updateStatus(auth.id, 'appeal')}>
                        File Appeal
                      </Button>
                    )}
                  </div>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
