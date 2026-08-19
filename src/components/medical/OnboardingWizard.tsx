import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Checkbox } from '@/components/ui/checkbox';
import { 
  Building2, 
  Stethoscope, 
  ClipboardList, 
  Sparkles, 
  ChevronRight, 
  ChevronLeft,
  Users,
  Calendar,
  FileText,
  Pill,
  FlaskConical,
  CheckCircle
} from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/hooks/useAuth';
import { toast } from 'sonner';

interface OnboardingWizardProps {
  onComplete: () => void;
}

const SPECIALTIES = [
  'Family Medicine',
  'Internal Medicine',
  'Pediatrics',
  'Cardiology',
  'Dermatology',
  'Neurology',
  'Orthopedics',
  'Psychiatry',
  'General Surgery',
  'Other',
];

const FEATURES = [
  { id: 'patients', name: 'Patient Management', icon: Users, description: 'Add and manage patient records' },
  { id: 'appointments', name: 'Scheduling', icon: Calendar, description: 'Schedule and track appointments' },
  { id: 'notes', name: 'Clinical Notes', icon: FileText, description: 'Create SOAP notes with AI assistance' },
  { id: 'prescriptions', name: 'E-Prescribing', icon: Pill, description: 'Manage prescriptions and refills' },
  { id: 'labs', name: 'Lab Management', icon: FlaskConical, description: 'Order and review lab results' },
];

export function OnboardingWizard({ onComplete }: OnboardingWizardProps) {
  const { user } = useAuth();
  const [step, setStep] = useState(1);
  const [loading, setLoading] = useState(false);
  const [formData, setFormData] = useState({
    practiceName: '',
    specialty: '',
    npi: '',
    licenseNumber: '',
    addSampleData: true,
  });

  const totalSteps = 3;

  const handleSaveProfile = async () => {
    if (!user) return;
    
    setLoading(true);
    try {
      // Update profile
      await supabase.from('profiles').upsert({
        user_id: user.id,
        specialty: formData.specialty,
        license_number: formData.licenseNumber,
      });

      // Create practice if name provided.
      //
      // The membership row is not optional bookkeeping: the SELECT policy on
      // `practices` requires an active `practice_members` row for the caller,
      // and no trigger creates one. Inserting the practice alone — which is
      // what this did — wrote a row the physician who had just named it could
      // not read, update or delete, so their own practice vanished the instant
      // setup finished. PracticeManagementView.handleCreatePractice has always
      // done both halves; this path simply omitted the second.
      if (formData.practiceName) {
        const { data: practice, error: practiceError } = await supabase
          .from('practices')
          .insert({
            name: formData.practiceName,
            npi: formData.npi || null,
            created_by: user!.id,
          })
          .select()
          .single();

        if (practiceError) throw practiceError;

        const { error: memberError } = await supabase.from('practice_members').insert({
          practice_id: practice.id,
          user_id: user.id,
          role: 'owner',
        });

        if (memberError) throw memberError;
      }

      // Add sample data if selected
      if (formData.addSampleData) {
        await addSampleData();
      }

      // Mark onboarding complete in localStorage
      localStorage.setItem(`onboarding_complete_${user.id}`, 'true');
      
      toast.success('Setup complete! Welcome to your EHR.');
      onComplete();
    } catch (error) {
      console.error('Error saving profile:', error);
      toast.error('Failed to save profile');
    }
    setLoading(false);
  };

  const addSampleData = async () => {
    if (!user) return;

    // Add sample patients
    const { data: patients } = await supabase.from('patients').insert([
      {
        physician_id: user.id,
        first_name: 'John',
        last_name: 'Smith',
        date_of_birth: '1985-03-15',
        gender: 'Male',
        phone: '555-0101',
        email: 'john.smith@email.com',
        allergies: ['Penicillin'],
        medical_history: ['Hypertension', 'Type 2 Diabetes'],
      },
      {
        physician_id: user.id,
        first_name: 'Sarah',
        last_name: 'Johnson',
        date_of_birth: '1990-07-22',
        gender: 'Female',
        phone: '555-0102',
        email: 'sarah.j@email.com',
        allergies: [],
        medical_history: ['Asthma'],
      },
      {
        physician_id: user.id,
        first_name: 'Michael',
        last_name: 'Williams',
        date_of_birth: '1978-11-08',
        gender: 'Male',
        phone: '555-0103',
        email: 'm.williams@email.com',
        allergies: ['Sulfa drugs', 'Aspirin'],
        medical_history: ['GERD', 'Anxiety'],
      },
    ]).select();

    // Add sample appointment
    if (patients && patients.length > 0) {
      const tomorrow = new Date();
      tomorrow.setDate(tomorrow.getDate() + 1);
      tomorrow.setHours(10, 0, 0, 0);

      await supabase.from('appointments').insert({
        physician_id: user.id,
        patient_id: patients[0].id,
        patient_name: `${patients[0].first_name} ${patients[0].last_name}`,
        scheduled_at: tomorrow.toISOString(),
        appointment_type: 'Follow-up',
        duration_minutes: 30,
        status: 'scheduled',
      });

      // Add sample task
      await supabase.from('tasks').insert({
        physician_id: user.id,
        patient_id: patients[0].id,
        patient_name: `${patients[0].first_name} ${patients[0].last_name}`,
        title: 'Review lab results',
        description: 'Review recent HbA1c and lipid panel results',
        priority: 'medium',
        status: 'pending',
        task_type: 'clinical',
      });
    }
  };

  const renderStep = () => {
    switch (step) {
      case 1:
        return (
          <div className="space-y-6">
            <div className="text-center mb-8">
              <div className="w-16 h-16 mx-auto bg-primary/10 rounded-2xl flex items-center justify-center mb-4">
                <Sparkles className="w-8 h-8 text-primary" />
              </div>
              <h2 className="text-2xl font-semibold text-foreground">Welcome to Your EHR</h2>
              <p className="text-muted-foreground mt-2">Let's set up your practice in just a few steps</p>
            </div>

            <div className="grid grid-cols-3 gap-4 mb-8">
              {[
                { icon: Building2, label: 'Practice Setup' },
                { icon: Stethoscope, label: 'Quick Tour' },
                { icon: ClipboardList, label: 'Get Started' },
              ].map((item, i) => (
                <div 
                  key={i} 
                  className={`flex flex-col items-center p-4 rounded-xl border ${
                    i === 0 ? 'border-primary bg-primary/5' : 'border-border'
                  }`}
                >
                  <item.icon className={`w-6 h-6 mb-2 ${i === 0 ? 'text-primary' : 'text-muted-foreground'}`} />
                  <span className={`text-sm ${i === 0 ? 'font-medium' : 'text-muted-foreground'}`}>{item.label}</span>
                </div>
              ))}
            </div>

            <div className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="practiceName">Practice Name (Optional)</Label>
                <Input
                  id="practiceName"
                  value={formData.practiceName}
                  onChange={(e) => setFormData({ ...formData, practiceName: e.target.value })}
                  placeholder="e.g., Sunrise Medical Clinic"
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="specialty">Specialty</Label>
                <Select value={formData.specialty} onValueChange={(v) => setFormData({ ...formData, specialty: v })}>
                  <SelectTrigger>
                    <SelectValue placeholder="Select your specialty" />
                  </SelectTrigger>
                  <SelectContent>
                    {SPECIALTIES.map((s) => (
                      <SelectItem key={s} value={s}>{s}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label htmlFor="npi">NPI Number (Optional)</Label>
                  <Input
                    id="npi"
                    value={formData.npi}
                    onChange={(e) => setFormData({ ...formData, npi: e.target.value })}
                    placeholder="1234567890"
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="license">License Number (Optional)</Label>
                  <Input
                    id="license"
                    value={formData.licenseNumber}
                    onChange={(e) => setFormData({ ...formData, licenseNumber: e.target.value })}
                    placeholder="MD12345"
                  />
                </div>
              </div>
            </div>
          </div>
        );

      case 2:
        return (
          <div className="space-y-6">
            <div className="text-center mb-8">
              <div className="w-16 h-16 mx-auto bg-primary/10 rounded-2xl flex items-center justify-center mb-4">
                <Stethoscope className="w-8 h-8 text-primary" />
              </div>
              <h2 className="text-2xl font-semibold text-foreground">Quick Feature Tour</h2>
              <p className="text-muted-foreground mt-2">Here's what you can do with your new EHR</p>
            </div>

            <div className="space-y-3">
              {FEATURES.map((feature) => (
                <div
                  key={feature.id}
                  className="flex items-center gap-4 p-4 border border-border rounded-xl hover:border-primary/30 transition-colors"
                >
                  <div className="w-12 h-12 bg-primary/10 rounded-xl flex items-center justify-center flex-shrink-0">
                    <feature.icon className="w-6 h-6 text-primary" />
                  </div>
                  <div>
                    <h3 className="font-medium text-foreground">{feature.name}</h3>
                    <p className="text-sm text-muted-foreground">{feature.description}</p>
                  </div>
                  <CheckCircle className="w-5 h-5 text-primary ml-auto" />
                </div>
              ))}
            </div>
          </div>
        );

      case 3:
        return (
          <div className="space-y-6">
            <div className="text-center mb-8">
              <div className="w-16 h-16 mx-auto bg-primary/10 rounded-2xl flex items-center justify-center mb-4">
                <ClipboardList className="w-8 h-8 text-primary" />
              </div>
              <h2 className="text-2xl font-semibold text-foreground">Ready to Go!</h2>
              <p className="text-muted-foreground mt-2">One last thing before we start</p>
            </div>

            <div className="p-6 bg-muted/50 rounded-xl">
              <div className="flex items-start gap-3">
                <Checkbox
                  id="sampleData"
                  checked={formData.addSampleData}
                  onCheckedChange={(checked) => setFormData({ ...formData, addSampleData: checked as boolean })}
                />
                <div>
                  <Label htmlFor="sampleData" className="font-medium cursor-pointer">
                    Add sample data to explore
                  </Label>
                  <p className="text-sm text-muted-foreground mt-1">
                    We'll add a few example patients and appointments so you can see how everything works. 
                    You can delete them anytime.
                  </p>
                </div>
              </div>
            </div>

            <div className="p-6 border border-primary/20 bg-primary/5 rounded-xl">
              <h3 className="font-medium text-foreground mb-2">Pro Tips</h3>
              <ul className="text-sm text-muted-foreground space-y-2">
                <li>• Press <kbd className="px-1.5 py-0.5 bg-muted rounded text-xs">⌘K</kbd> for quick search</li>
                <li>• Use the AI chat for clinical decision support</li>
                <li>• Pin frequently accessed patients for quick access</li>
              </ul>
            </div>
          </div>
        );

      default:
        return null;
    }
  };

  return (
    <div className="fixed inset-0 bg-background/80 backdrop-blur-sm z-50 flex items-center justify-center p-4">
      <Card className="w-full max-w-2xl max-h-[90vh] overflow-y-auto">
        <CardHeader>
          <div className="flex items-center justify-between">
            <div className="flex gap-2">
              {Array.from({ length: totalSteps }).map((_, i) => (
                <div
                  key={i}
                  className={`h-2 w-8 rounded-full transition-colors ${
                    i + 1 <= step ? 'bg-primary' : 'bg-muted'
                  }`}
                />
              ))}
            </div>
            <span className="text-sm text-muted-foreground">Step {step} of {totalSteps}</span>
          </div>
        </CardHeader>
        <CardContent>
          {renderStep()}

          <div className="flex justify-between mt-8 pt-6 border-t border-border">
            <Button
              variant="outline"
              onClick={() => setStep(step - 1)}
              disabled={step === 1}
            >
              <ChevronLeft className="w-4 h-4 mr-2" />
              Back
            </Button>

            {step < totalSteps ? (
              <Button onClick={() => setStep(step + 1)}>
                Next
                <ChevronRight className="w-4 h-4 ml-2" />
              </Button>
            ) : (
              <Button onClick={handleSaveProfile} disabled={loading}>
                {loading ? 'Setting up...' : 'Complete Setup'}
                <Sparkles className="w-4 h-4 ml-2" />
              </Button>
            )}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
