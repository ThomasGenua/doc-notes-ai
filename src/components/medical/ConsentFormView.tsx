import { useState, useEffect, useRef } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { 
  FileSignature, Plus, Send, CheckCircle, Clock, 
  XCircle, Download, Eye, Trash2, PenTool 
} from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { toast } from 'sonner';
import { format } from 'date-fns';

interface ConsentForm {
  id: string;
  patient_id: string;
  form_type: string;
  form_version: string;
  form_content: string;
  signature_data: string | null;
  signed_at: string | null;
  signed_by_name: string | null;
  witness_name: string | null;
  status: string;
  created_at: string;
}

interface Patient {
  id: string;
  first_name: string;
  last_name: string;
}

const CONSENT_TEMPLATES = {
  'general-consent': {
    name: 'General Consent to Treatment',
    content: `CONSENT TO TREATMENT

I, the undersigned, hereby consent to receive medical care and treatment from the healthcare providers at this practice.

I understand that:
1. The practice of medicine is not an exact science and that no guarantees have been made to me concerning the results of any examination, treatment, or procedure.
2. I have the right to ask questions about any proposed treatment and to have those questions answered before treatment begins.
3. I have the right to refuse any treatment or procedure at any time.
4. I am responsible for providing accurate and complete information about my health history.

By signing below, I acknowledge that I have read and understand this consent form.`
  },
  'hipaa-consent': {
    name: 'HIPAA Acknowledgement',
    content: `NOTICE OF PRIVACY PRACTICES ACKNOWLEDGEMENT

I acknowledge that I have been provided with a copy of this practice's Notice of Privacy Practices.

The Notice of Privacy Practices describes how my health information may be used and disclosed, and how I can access this information.

I understand that:
1. The practice may use and disclose my health information for treatment, payment, and healthcare operations.
2. I have the right to request restrictions on certain uses and disclosures of my health information.
3. I have the right to access and obtain copies of my health records.
4. I have the right to request amendments to my health information.

By signing below, I acknowledge receipt of the Notice of Privacy Practices.`
  },
  'procedure-consent': {
    name: 'Procedure Consent',
    content: `INFORMED CONSENT FOR PROCEDURE

I hereby consent to the following procedure: [PROCEDURE NAME]

My healthcare provider has explained:
1. The nature and purpose of the procedure
2. The expected benefits and risks
3. Alternative treatments available
4. The risks of not having the procedure

I have had the opportunity to ask questions and all my questions have been answered to my satisfaction.

I understand that during the procedure, unforeseen conditions may arise that necessitate procedures different from those planned.

By signing below, I consent to the procedure described above.`
  },
  'telehealth-consent': {
    name: 'Telehealth Consent',
    content: `TELEHEALTH INFORMED CONSENT

I understand that telehealth involves the use of electronic communications to enable healthcare providers to evaluate, diagnose, and treat patients at a distance.

I understand that:
1. Telehealth consultations are conducted using secure video technology.
2. There are potential risks including technology failures and limitations in the ability to perform physical examinations.
3. I have the right to refuse or discontinue telehealth services at any time.
4. I will not record any telehealth sessions without prior consent.

By signing below, I consent to receive healthcare services via telehealth.`
  }
};

interface ConsentFormViewProps {
  patientId?: string;
  practiceId?: string;
}

export function ConsentFormView({ patientId, practiceId }: ConsentFormViewProps) {
  const [consentForms, setConsentForms] = useState<ConsentForm[]>([]);
  const [patients, setPatients] = useState<Patient[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [selectedForm, setSelectedForm] = useState<ConsentForm | null>(null);
  const [isSigningMode, setIsSigningMode] = useState(false);
  
  // Create form state
  const [selectedPatient, setSelectedPatient] = useState(patientId || '');
  const [selectedTemplate, setSelectedTemplate] = useState('');
  const [customContent, setCustomContent] = useState('');
  
  // Signature state
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [isDrawing, setIsDrawing] = useState(false);
  const [signedByName, setSignedByName] = useState('');
  const [witnessName, setWitnessName] = useState('');

  useEffect(() => {
    fetchConsentForms();
    if (!patientId) {
      fetchPatients();
    }
  }, [patientId]);

  const fetchConsentForms = async () => {
    setIsLoading(true);
    try {
      let query = supabase.from('consent_forms').select('*').order('created_at', { ascending: false });
      
      if (patientId) {
        query = query.eq('patient_id', patientId);
      }

      const { data, error } = await query;
      if (error) throw error;
      setConsentForms(data || []);
    } catch (error) {
      console.error('Error fetching consent forms:', error);
    } finally {
      setIsLoading(false);
    }
  };

  const fetchPatients = async () => {
    try {
      const { data, error } = await supabase
        .from('patients')
        .select('id, first_name, last_name')
        .order('last_name');

      if (error) throw error;
      setPatients(data || []);
    } catch (error) {
      console.error('Error fetching patients:', error);
    }
  };

  const createConsentForm = async () => {
    if (!selectedPatient || !selectedTemplate) {
      toast.error('Please select a patient and form type');
      return;
    }

    const template = CONSENT_TEMPLATES[selectedTemplate as keyof typeof CONSENT_TEMPLATES];
    
    try {
      const { error } = await supabase
        .from('consent_forms')
        .insert({
          patient_id: selectedPatient,
          practice_id: practiceId,
          form_type: template.name,
          form_content: customContent || template.content,
          status: 'pending'
        });

      if (error) throw error;

      toast.success('Consent form created');
      setIsCreateOpen(false);
      setSelectedPatient(patientId || '');
      setSelectedTemplate('');
      setCustomContent('');
      fetchConsentForms();
    } catch (error) {
      console.error('Error creating consent form:', error);
      toast.error('Failed to create consent form');
    }
  };

  const startDrawing = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    
    setIsDrawing(true);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    
    const rect = canvas.getBoundingClientRect();
    ctx.beginPath();
    ctx.moveTo(e.clientX - rect.left, e.clientY - rect.top);
  };

  const draw = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!isDrawing) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    
    const rect = canvas.getBoundingClientRect();
    ctx.lineTo(e.clientX - rect.left, e.clientY - rect.top);
    ctx.stroke();
  };

  const stopDrawing = () => {
    setIsDrawing(false);
  };

  const clearSignature = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    
    ctx.clearRect(0, 0, canvas.width, canvas.height);
  };

  const saveSignature = async () => {
    if (!selectedForm || !signedByName) {
      toast.error('Please enter the signer name');
      return;
    }

    const canvas = canvasRef.current;
    if (!canvas) return;

    const signatureData = canvas.toDataURL('image/png');

    try {
      const { error } = await supabase
        .from('consent_forms')
        .update({
          signature_data: signatureData,
          signed_at: new Date().toISOString(),
          signed_by_name: signedByName,
          witness_name: witnessName || null,
          status: 'signed'
        })
        .eq('id', selectedForm.id);

      if (error) throw error;

      toast.success('Consent form signed successfully');
      setIsSigningMode(false);
      setSelectedForm(null);
      setSignedByName('');
      setWitnessName('');
      fetchConsentForms();
    } catch (error) {
      console.error('Error saving signature:', error);
      toast.error('Failed to save signature');
    }
  };

  const getStatusBadge = (status: string) => {
    switch (status) {
      case 'signed':
        return <Badge className="bg-green-500"><CheckCircle className="h-3 w-3 mr-1" /> Signed</Badge>;
      case 'declined':
        return <Badge variant="destructive"><XCircle className="h-3 w-3 mr-1" /> Declined</Badge>;
      case 'expired':
        return <Badge variant="secondary">Expired</Badge>;
      default:
        return <Badge variant="outline"><Clock className="h-3 w-3 mr-1" /> Pending</Badge>;
    }
  };

  const getPatientName = (patientId: string) => {
    const patient = patients.find(p => p.id === patientId);
    return patient ? `${patient.first_name} ${patient.last_name}` : 'Unknown';
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <FileSignature className="h-6 w-6 text-primary" />
          <h2 className="text-2xl font-bold">Consent Forms</h2>
        </div>
        <Dialog open={isCreateOpen} onOpenChange={setIsCreateOpen}>
          <DialogTrigger asChild>
            <Button>
              <Plus className="h-4 w-4 mr-2" />
              New Consent Form
            </Button>
          </DialogTrigger>
          <DialogContent className="max-w-2xl">
            <DialogHeader>
              <DialogTitle>Create Consent Form</DialogTitle>
            </DialogHeader>
            <div className="space-y-4">
              {!patientId && (
                <div className="space-y-2">
                  <Label>Patient</Label>
                  <Select value={selectedPatient} onValueChange={setSelectedPatient}>
                    <SelectTrigger>
                      <SelectValue placeholder="Select patient" />
                    </SelectTrigger>
                    <SelectContent>
                      {patients.map(patient => (
                        <SelectItem key={patient.id} value={patient.id}>
                          {patient.first_name} {patient.last_name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}
              
              <div className="space-y-2">
                <Label>Form Type</Label>
                <Select value={selectedTemplate} onValueChange={(v) => {
                  setSelectedTemplate(v);
                  setCustomContent(CONSENT_TEMPLATES[v as keyof typeof CONSENT_TEMPLATES]?.content || '');
                }}>
                  <SelectTrigger>
                    <SelectValue placeholder="Select form type" />
                  </SelectTrigger>
                  <SelectContent>
                    {Object.entries(CONSENT_TEMPLATES).map(([key, template]) => (
                      <SelectItem key={key} value={key}>{template.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              {selectedTemplate && (
                <div className="space-y-2">
                  <Label>Form Content (editable)</Label>
                  <Textarea
                    value={customContent}
                    onChange={(e) => setCustomContent(e.target.value)}
                    className="min-h-[200px] font-mono text-sm"
                  />
                </div>
              )}

              <Button onClick={createConsentForm} className="w-full">
                <Send className="h-4 w-4 mr-2" />
                Create Form
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      </div>

      {/* Signing Dialog */}
      <Dialog open={isSigningMode} onOpenChange={setIsSigningMode}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Sign Consent Form</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2">
              <Label>Print Name</Label>
              <Input
                value={signedByName}
                onChange={(e) => setSignedByName(e.target.value)}
                placeholder="Enter your full name"
              />
            </div>
            
            <div className="space-y-2">
              <Label>Witness Name (optional)</Label>
              <Input
                value={witnessName}
                onChange={(e) => setWitnessName(e.target.value)}
                placeholder="Enter witness name"
              />
            </div>

            <div className="space-y-2">
              <Label>Signature</Label>
              <div className="border rounded p-2 bg-white">
                <canvas
                  ref={canvasRef}
                  width={400}
                  height={150}
                  className="border rounded cursor-crosshair w-full"
                  onMouseDown={startDrawing}
                  onMouseMove={draw}
                  onMouseUp={stopDrawing}
                  onMouseLeave={stopDrawing}
                />
              </div>
              <Button variant="outline" size="sm" onClick={clearSignature}>
                Clear Signature
              </Button>
            </div>

            <div className="flex gap-2">
              <Button variant="outline" onClick={() => setIsSigningMode(false)} className="flex-1">
                Cancel
              </Button>
              <Button onClick={saveSignature} className="flex-1">
                <PenTool className="h-4 w-4 mr-2" />
                Submit Signature
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Consent Forms List */}
      <Card>
        <CardHeader>
          <CardTitle className="text-lg">All Consent Forms</CardTitle>
        </CardHeader>
        <CardContent>
          <ScrollArea className="h-[500px]">
            <div className="space-y-3">
              {consentForms.map(form => (
                <Card key={form.id} className="p-4">
                  <div className="flex items-start justify-between">
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <h4 className="font-medium">{form.form_type}</h4>
                        {getStatusBadge(form.status)}
                      </div>
                      {!patientId && (
                        <p className="text-sm text-muted-foreground">
                          Patient: {getPatientName(form.patient_id)}
                        </p>
                      )}
                      <p className="text-xs text-muted-foreground">
                        Created: {format(new Date(form.created_at), 'MMM d, yyyy')}
                        {form.signed_at && ` • Signed: ${format(new Date(form.signed_at), 'MMM d, yyyy')}`}
                      </p>
                      {form.signed_by_name && (
                        <p className="text-xs text-muted-foreground">
                          Signed by: {form.signed_by_name}
                          {form.witness_name && ` • Witness: ${form.witness_name}`}
                        </p>
                      )}
                    </div>
                    <div className="flex gap-2">
                      <Dialog>
                        <DialogTrigger asChild>
                          <Button size="sm" variant="outline">
                            <Eye className="h-4 w-4" />
                          </Button>
                        </DialogTrigger>
                        <DialogContent className="max-w-2xl max-h-[80vh] overflow-y-auto">
                          <DialogHeader>
                            <DialogTitle>{form.form_type}</DialogTitle>
                          </DialogHeader>
                          <div className="whitespace-pre-wrap text-sm">
                            {form.form_content}
                          </div>
                          {form.signature_data && (
                            <div className="border-t pt-4">
                              <p className="text-sm font-medium mb-2">Signature:</p>
                              <img src={form.signature_data} alt="Signature" className="border rounded" />
                              <p className="text-xs text-muted-foreground mt-2">
                                Signed by {form.signed_by_name} on {format(new Date(form.signed_at!), 'PPpp')}
                              </p>
                            </div>
                          )}
                        </DialogContent>
                      </Dialog>
                      {form.status === 'pending' && (
                        <Button 
                          size="sm" 
                          onClick={() => {
                            setSelectedForm(form);
                            setIsSigningMode(true);
                          }}
                        >
                          <PenTool className="h-4 w-4 mr-1" />
                          Sign
                        </Button>
                      )}
                    </div>
                  </div>
                </Card>
              ))}
              {consentForms.length === 0 && (
                <p className="text-center text-muted-foreground py-8">
                  No consent forms found
                </p>
              )}
            </div>
          </ScrollArea>
        </CardContent>
      </Card>
    </div>
  );
}
