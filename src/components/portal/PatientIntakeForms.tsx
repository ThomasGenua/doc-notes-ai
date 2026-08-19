import { useState, useEffect } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Checkbox } from '@/components/ui/checkbox';
import { FileText, CheckCircle, Clock, Send } from 'lucide-react';
import { format } from 'date-fns';
import { useToast } from '@/hooks/use-toast';

interface PatientIntakeFormsProps {
  patientId: string;
}

interface IntakeForm {
  id: string;
  title: string;
  description: string | null;
  form_type: string;
  questions: any[];
}

interface IntakeResponse {
  id: string;
  form_id: string;
  submitted_at: string | null;
  responses: Record<string, any>;
}

export default function PatientIntakeForms({ patientId }: PatientIntakeFormsProps) {
  const [forms, setForms] = useState<IntakeForm[]>([]);
  const [responses, setResponses] = useState<IntakeResponse[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeForm, setActiveForm] = useState<IntakeForm | null>(null);
  const [formResponses, setFormResponses] = useState<Record<string, any>>({});
  const [submitting, setSubmitting] = useState(false);
  const { toast } = useToast();

  useEffect(() => {
    fetchData();
  }, [patientId]);

  const fetchData = async () => {
    setLoading(true);
    
    // Fetch available intake forms
    const { data: formsData } = await supabase
      .from('intake_forms')
      .select('*')
      .eq('is_active', true)
      .order('created_at', { ascending: false });

    // Fetch patient's responses
    const { data: responsesData } = await supabase
      .from('intake_responses')
      .select('*')
      .eq('patient_id', patientId)
      .order('created_at', { ascending: false });

    setForms((formsData as IntakeForm[]) || []);
    setResponses((responsesData as IntakeResponse[]) || []);
    setLoading(false);
  };

  const getFormStatus = (formId: string) => {
    const response = responses.find(r => r.form_id === formId);
    if (!response) return 'pending';
    if (response.submitted_at) return 'completed';
    return 'in-progress';
  };

  const handleStartForm = (form: IntakeForm) => {
    const existingResponse = responses.find(r => r.form_id === form.id);
    if (existingResponse?.responses) {
      setFormResponses(existingResponse.responses);
    } else {
      setFormResponses({});
    }
    setActiveForm(form);
  };

  const handleSubmitForm = async () => {
    if (!activeForm) return;
    setSubmitting(true);

    const existingResponse = responses.find(r => r.form_id === activeForm.id);

    // A patient filling in their own history, allergies and medications. Told
    // it was submitted while nothing was stored, they arrive believing the
    // clinic has information it has never seen — and the clinician sees an
    // empty intake and has no reason to ask again.
    let error = null;
    if (existingResponse) {
      ({ error } = await supabase.from('intake_responses').update({
        responses: formResponses,
        submitted_at: new Date().toISOString(),
      }).eq('id', existingResponse.id));
    } else {
      ({ error } = await supabase.from('intake_responses').insert({
        form_id: activeForm.id,
        patient_id: patientId,
        responses: formResponses,
        submitted_at: new Date().toISOString(),
      }));
    }

    if (error) {
      toast({
        title: "Could not submit this form",
        description: `${error.message}. Nothing has been sent to your clinic — please try again.`,
        variant: "destructive",
      });
      setSubmitting(false);
      return;
    }

    toast({
      title: 'Form Submitted',
      description: 'Your intake form has been submitted successfully.',
    });

    setActiveForm(null);
    setFormResponses({});
    setSubmitting(false);
    fetchData();
  };

  const renderQuestion = (question: any, index: number) => {
    const questionId = `q${index}`;
    const value = formResponses[questionId] || '';

    switch (question.type) {
      case 'text':
        return (
          <Input
            value={value}
            onChange={(e) => setFormResponses({ ...formResponses, [questionId]: e.target.value })}
            placeholder="Your answer..."
          />
        );
      case 'textarea':
        return (
          <Textarea
            value={value}
            onChange={(e) => setFormResponses({ ...formResponses, [questionId]: e.target.value })}
            placeholder="Your answer..."
          />
        );
      case 'radio':
        return (
          <RadioGroup
            value={value}
            onValueChange={(v) => setFormResponses({ ...formResponses, [questionId]: v })}
          >
            {question.options?.map((option: string, optIdx: number) => (
              <div key={optIdx} className="flex items-center space-x-2">
                <RadioGroupItem value={option} id={`${questionId}-${optIdx}`} />
                <Label htmlFor={`${questionId}-${optIdx}`}>{option}</Label>
              </div>
            ))}
          </RadioGroup>
        );
      case 'checkbox':
        const selectedOptions = value ? (Array.isArray(value) ? value : [value]) : [];
        return (
          <div className="space-y-2">
            {question.options?.map((option: string, optIdx: number) => (
              <div key={optIdx} className="flex items-center space-x-2">
                <Checkbox
                  id={`${questionId}-${optIdx}`}
                  checked={selectedOptions.includes(option)}
                  onCheckedChange={(checked) => {
                    const newOptions = checked
                      ? [...selectedOptions, option]
                      : selectedOptions.filter((o: string) => o !== option);
                    setFormResponses({ ...formResponses, [questionId]: newOptions });
                  }}
                />
                <Label htmlFor={`${questionId}-${optIdx}`}>{option}</Label>
              </div>
            ))}
          </div>
        );
      default:
        return (
          <Input
            value={value}
            onChange={(e) => setFormResponses({ ...formResponses, [questionId]: e.target.value })}
            placeholder="Your answer..."
          />
        );
    }
  };

  if (loading) {
    return <div className="text-center py-8 text-muted-foreground">Loading forms...</div>;
  }

  // Show active form
  if (activeForm) {
    return (
      <div className="space-y-6">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-xl font-semibold">{activeForm.title}</h2>
            {activeForm.description && (
              <p className="text-muted-foreground mt-1">{activeForm.description}</p>
            )}
          </div>
          <Button variant="outline" onClick={() => setActiveForm(null)}>
            Cancel
          </Button>
        </div>

        <Card>
          <CardContent className="p-6 space-y-6">
            {activeForm.questions?.map((question, index) => (
              <div key={index} className="space-y-2">
                <Label className="text-base">
                  {index + 1}. {question.question}
                  {question.required && <span className="text-destructive">*</span>}
                </Label>
                {renderQuestion(question, index)}
              </div>
            ))}

            <Button 
              onClick={handleSubmitForm} 
              disabled={submitting}
              className="w-full"
            >
              <Send className="w-4 h-4 mr-2" />
              {submitting ? 'Submitting...' : 'Submit Form'}
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <h2 className="text-lg font-semibold">Pre-Visit Questionnaires</h2>

      {forms.length === 0 ? (
        <Card>
          <CardContent className="py-8 text-center">
            <FileText className="w-12 h-12 mx-auto text-muted-foreground mb-4" />
            <p className="text-muted-foreground">No intake forms available</p>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-4">
          {forms.map((form) => {
            const status = getFormStatus(form.id);
            const response = responses.find(r => r.form_id === form.id);

            return (
              <Card key={form.id}>
                <CardContent className="p-4">
                  <div className="flex items-start justify-between">
                    <div className="flex gap-4">
                      <div className={`w-12 h-12 rounded-xl flex items-center justify-center ${
                        status === 'completed' ? 'bg-success/10' : 'bg-primary/10'
                      }`}>
                        {status === 'completed' ? (
                          <CheckCircle className="w-6 h-6 text-success" />
                        ) : (
                          <FileText className="w-6 h-6 text-primary" />
                        )}
                      </div>
                      <div>
                        <h3 className="font-medium">{form.title}</h3>
                        {form.description && (
                          <p className="text-sm text-muted-foreground">{form.description}</p>
                        )}
                        <div className="flex gap-2 mt-2">
                          <Badge variant="outline">{form.form_type}</Badge>
                          {status === 'completed' && response?.submitted_at && (
                            <Badge variant="secondary">
                              Completed {format(new Date(response.submitted_at), 'MMM d, yyyy')}
                            </Badge>
                          )}
                          {status === 'in-progress' && (
                            <Badge variant="outline" className="text-warning">In Progress</Badge>
                          )}
                        </div>
                      </div>
                    </div>
                    <Button
                      variant={status === 'completed' ? 'outline' : 'default'}
                      size="sm"
                      onClick={() => handleStartForm(form)}
                    >
                      {status === 'completed' ? 'View' : status === 'in-progress' ? 'Continue' : 'Start'}
                    </Button>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
