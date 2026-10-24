import { useState, useEffect } from 'react';
import { Helmet } from "react-helmet-async";
import { useNavigate } from 'react-router-dom';
import { useAuth } from '@/hooks/useAuth';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useToast } from '@/hooks/use-toast';
import { Heart, Calendar, FileText, MessageSquare, Pill, TestTube, LogOut, ClipboardList, User, CalendarPlus, DollarSign, Star, Brain, Languages } from 'lucide-react';
import PatientScreenings from '@/components/portal/PatientScreenings';
import PatientPortalDashboard from '@/components/portal/PatientPortalDashboard';
import PatientPortalMessages from '@/components/portal/PatientPortalMessages';
import PatientPortalAppointments from '@/components/portal/PatientPortalAppointments';
import PatientPortalLabResults from '@/components/portal/PatientPortalLabResults';
import PatientPortalMedications from '@/components/portal/PatientPortalMedications';
import PatientPortalHealthSummary from '@/components/portal/PatientPortalHealthSummary';
import PatientIntakeForms from '@/components/portal/PatientIntakeForms';
import { VisitIntakeForm } from '@/components/portal/VisitIntakeForm';
import PatientSelfScheduling from '@/components/portal/PatientSelfScheduling';
import PatientPayments from '@/components/portal/PatientPayments';
import PatientPortalInstructions from '@/components/portal/PatientPortalInstructions';
import { PatientSatisfactionSurvey } from '@/components/portal/PatientSatisfactionSurvey';
import { ThemeToggle } from '@/components/ThemeToggle';
import { PracticeWorkPanel } from '@/components/medical/PracticeWorkPanel';
import { useUiTranslation } from '@/hooks/useUiTranslation';

export default function PatientPortal() {
  const ui = useUiTranslation();
  const { user, loading, signIn, signOut } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [isPatient, setIsPatient] = useState<boolean | null>(null);
  const [patientData, setPatientData] = useState<any>(null);
  const { toast } = useToast();
  const navigate = useNavigate();

  useEffect(() => {
    if (user) {
      checkPatientAccess();
    }
  }, [user]);

  const checkPatientAccess = async () => {
    if (!user) return;

    // RLS resolves the caller to their own patient row via their active
    // patient_portal_accounts entry, so no client-side email filter is needed
    // here — and adding one would break access whenever a patient's chart email
    // differs from the email their portal account was issued under.
    const { data: patient } = await supabase
      .from('patients')
      .select('*')
      .maybeSingle();

    if (patient) {
      setPatientData(patient);
      setIsPatient(true);
    } else {
      setIsPatient(false);
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsLoading(true);

    const { error } = await signIn(email, password);

    if (error) {
      toast({
        title: "Login failed",
        description: error.message,
        variant: "destructive",
      });
    }

    setIsLoading(false);
  };

  const handleLogout = async () => {
    await signOut();
    setIsPatient(null);
    setPatientData(null);
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <div className="animate-pulse text-muted-foreground">Loading...</div>
      </div>
    );
  }

  // Not logged in - show login form
  if (!user) {
    return (
      <div className="min-h-screen bg-gradient-to-br from-primary/5 via-background to-secondary/5 flex items-center justify-center p-4">
        <Card className="w-full max-w-md">
          <CardHeader className="text-center">
            <div className="mx-auto w-12 h-12 bg-primary/10 rounded-full flex items-center justify-center mb-4">
              <Heart className="w-6 h-6 text-primary" />
            </div>
            <CardTitle className="text-2xl">Patient Portal</CardTitle>
            <CardDescription>
              Sign in to view your health records and communicate with your care team
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleLogin} className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="email">Email</Label>
                <Input
                  id="email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="your.email@example.com"
                  required
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="password">Password</Label>
                <Input
                  id="password"
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  required
                />
              </div>
              <Button type="submit" className="w-full" disabled={isLoading}>
                {isLoading ? 'Signing in...' : 'Sign In'}
              </Button>
            </form>
            <div className="mt-6 text-center text-sm text-muted-foreground">
              <p>Don't have an account? Contact your healthcare provider to set up portal access.</p>
            </div>
            <div className="mt-4 text-center">
              <Button variant="link" onClick={() => navigate('/auth')}>
                Healthcare Provider Login →
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>
    );
  }

  // Logged in but checking access
  if (isPatient === null) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <div className="animate-pulse text-muted-foreground">Checking access...</div>
      </div>
    );
  }

  // Logged in but not a patient
  if (!isPatient) {
    return (
      <div className="min-h-screen bg-background flex flex-col items-center justify-center gap-4 p-4">
        <PracticeWorkPanel />
        <Card className="w-full max-w-md text-center">
          <CardHeader>
            <CardTitle>{ui('Shared access only')}</CardTitle>
            <CardDescription>
              {ui('Your account has no linked patient chart. Caregiver invitations and explicitly shared work appear above.')}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <p className="text-sm text-muted-foreground">
              Logged in as: {user.email}
            </p>
            <div className="flex gap-2 justify-center">
              <Button variant="outline" onClick={handleLogout}>
                <LogOut className="w-4 h-4 mr-2" />
                Sign Out
              </Button>
              <Button onClick={() => navigate('/auth')}>
                Provider Login
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>
    );
  }

  // Patient portal dashboard
  return (
    <>
      <Helmet>
        <title>Patient Portal — GPTDoc</title>
        <meta name="description" content="View your records, appointments, messages, lab results and complete screenings in the GPTDoc patient portal." />
        <meta name="robots" content="noindex, nofollow" />
        <meta property="og:title" content="Patient Portal — GPTDoc" />
        <meta property="og:type" content="website" />
      </Helmet>
      <div className="min-h-screen bg-background">
      {/* Header */}
      <header className="border-b bg-card">
        <div className="container mx-auto px-4 py-4 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 bg-primary/10 rounded-full flex items-center justify-center">
              <Heart className="w-5 h-5 text-primary" />
            </div>
            <div>
              <h1 className="font-semibold">Patient Portal</h1>
              <p className="text-sm text-muted-foreground">
                Welcome, {patientData?.first_name} {patientData?.last_name}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <ThemeToggle />
            <Button variant="outline" size="sm" onClick={handleLogout}>
              <LogOut className="w-4 h-4 mr-2" />
              Sign Out
            </Button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="container mx-auto px-4 py-6">
        <PracticeWorkPanel />
        <Tabs defaultValue="dashboard" className="space-y-6">
          <TabsList className="grid w-full grid-cols-12 lg:w-auto lg:inline-grid">
            <TabsTrigger value="dashboard" className="gap-2">
              <FileText className="w-4 h-4" />
              <span className="hidden sm:inline">Dashboard</span>
            </TabsTrigger>
            <TabsTrigger value="appointments" className="gap-2">
              <Calendar className="w-4 h-4" />
              <span className="hidden sm:inline">Appointments</span>
            </TabsTrigger>
            <TabsTrigger value="schedule" className="gap-2">
              <CalendarPlus className="w-4 h-4" />
              <span className="hidden sm:inline">Schedule</span>
            </TabsTrigger>
            <TabsTrigger value="medications" className="gap-2">
              <Pill className="w-4 h-4" />
              <span className="hidden sm:inline">Medications</span>
            </TabsTrigger>
            <TabsTrigger value="labs" className="gap-2">
              <TestTube className="w-4 h-4" />
              <span className="hidden sm:inline">Lab Results</span>
            </TabsTrigger>
            <TabsTrigger value="health" className="gap-2">
              <User className="w-4 h-4" />
              <span className="hidden sm:inline">Health Summary</span>
            </TabsTrigger>
            <TabsTrigger value="forms" className="gap-2">
              <ClipboardList className="w-4 h-4" />
              <span className="hidden sm:inline">Forms</span>
            </TabsTrigger>
            <TabsTrigger value="payments" className="gap-2">
              <DollarSign className="w-4 h-4" />
              <span className="hidden sm:inline">Payments</span>
            </TabsTrigger>
            <TabsTrigger value="messages" className="gap-2">
              <MessageSquare className="w-4 h-4" />
              <span className="hidden sm:inline">Messages</span>
            </TabsTrigger>
            <TabsTrigger value="screenings" className="gap-2">
              <Brain className="w-4 h-4" />
              <span className="hidden sm:inline">Screenings</span>
            </TabsTrigger>
            <TabsTrigger value="feedback" className="gap-2">
              <Star className="w-4 h-4" />
              <span className="hidden sm:inline">Feedback</span>
            </TabsTrigger>
            <TabsTrigger value="instructions" className="gap-2">
              <Languages className="w-4 h-4" />
              <span className="hidden sm:inline">Instructions</span>
            </TabsTrigger>
          </TabsList>

          <TabsContent value="dashboard">
            <PatientPortalDashboard patient={patientData} />
          </TabsContent>

          <TabsContent value="appointments">
            <PatientPortalAppointments patientId={patientData?.id} />
          </TabsContent>

          <TabsContent value="medications">
            <PatientPortalMedications patientId={patientData?.id} />
          </TabsContent>

          <TabsContent value="labs">
            <PatientPortalLabResults patientId={patientData?.id} />
          </TabsContent>

          <TabsContent value="health">
            <PatientPortalHealthSummary patient={patientData} />
          </TabsContent>

          <TabsContent value="schedule">
            <PatientSelfScheduling patientId={patientData?.id} patientName={`${patientData?.first_name} ${patientData?.last_name}`} />
          </TabsContent>

          <TabsContent value="forms">
            {patientData?.id && <VisitIntakeForm key={patientData.id} patientId={patientData.id} />}
            <PatientIntakeForms patientId={patientData?.id} />
          </TabsContent>

          <TabsContent value="payments">
            <PatientPayments patientId={patientData?.id} />
          </TabsContent>

          <TabsContent value="messages">
            <PatientPortalMessages patientId={patientData?.id} />
          </TabsContent>

          <TabsContent value="screenings">
            <PatientScreenings patientId={patientData?.id} />
          </TabsContent>

          <TabsContent value="feedback">
            <PatientSatisfactionSurvey patientId={patientData?.id} practiceId={patientData?.physician_id || ''} />
          </TabsContent>

          <TabsContent value="instructions">
            <PatientPortalInstructions patientId={patientData?.id} />
          </TabsContent>
        </Tabs>
      </main>
    </div>
    </>
  );
}
