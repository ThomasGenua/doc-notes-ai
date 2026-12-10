import { lazy, Suspense } from 'react';
import { createBrowserRouter, createRoutesFromElements, RouterProvider, Outlet, Route } from 'react-router-dom';
import { ThemeProvider } from 'next-themes';
import { DemoModeProvider } from '@/hooks/useDemoMode';
import { ErrorBoundary } from '@/components/ErrorBoundary';

const ClinicalProviders = lazy(() => import('./components/ClinicalProviders'));
const Landing = lazy(() => import('./pages/Landing'));
const Features = lazy(() => import('./pages/Features'));
const HowItWorks = lazy(() => import('./pages/HowItWorks'));
const FAQ = lazy(() => import('./pages/FAQ'));
const Pricing = lazy(() => import('./pages/Pricing'));
const Contact = lazy(() => import('./pages/Contact'));
const ScribeAppGate = lazy(() => import('./components/medical/ScribeAppGate'));
const Auth = lazy(() => import('./pages/Auth'));
const PatientPortal = lazy(() => import('./pages/PatientPortal'));
const OscarCallback = lazy(() => import('./pages/OscarCallback'));
const OscarFiling = lazy(() => import('./pages/OscarFiling'));
const MobileTransfer = lazy(() => import('./pages/MobileTransfer'));
const PhoneCompanion = lazy(() => import('./pages/PhoneCompanion'));
// The operator's console. Its own chunk: no clinician's browser downloads it.
const AdminConsole = lazy(() => import('./pages/admin/AdminPortal'));
// A clinic's office staff, on the schedules of the clinicians who opened them.
const FrontDesk = lazy(() => import('./pages/FrontDesk'));
const Terms = lazy(() => import('./pages/Terms'));
const FindCare = lazy(() => import('./pages/FindCare'));
const Privacy = lazy(() => import('./pages/Privacy'));
const NotFound = lazy(() => import('./pages/NotFound'));
const AppLoader = () => <p role="status" className="p-8">Loading GPTDoc…</p>;

const router = createBrowserRouter(createRoutesFromElements(
  <Route element={<ErrorBoundary><Suspense fallback={<AppLoader />}><Outlet /></Suspense></ErrorBoundary>}>
    <Route path="/" element={<Landing />} /><Route path="/landing" element={<Landing />} />
    <Route path="/features" element={<Features />} /><Route path="/how-it-works" element={<HowItWorks />} />
    <Route path="/faq" element={<FAQ />} /><Route path="/pricing" element={<Pricing />} /><Route path="/contact" element={<Contact />} />
    <Route path="/terms" element={<Terms />} /><Route path="/privacy" element={<Privacy />} />
    <Route path="/find-care" element={<FindCare />} />
    <Route element={<ClinicalProviders />}>
      <Route path="/app" element={<ScribeAppGate />} /><Route path="/setup" element={<ScribeAppGate revisit />} />
      <Route path="/auth" element={<Auth />} /><Route path="/portal" element={<PatientPortal />} />
      {import.meta.env.VITE_OSCAR_TEST_MODE_ENABLED === 'true' && <>
        <Route path="/oscar/callback" element={<OscarCallback />} />
        <Route path="/oscar/filing" element={<OscarFiling />} />
      </>}
      <Route path="/mobile-transfer" element={<MobileTransfer />} />
      <Route path="/companion" element={<PhoneCompanion />} />
      <Route path="/admin" element={<AdminConsole />} />
      <Route path="/front-desk" element={<FrontDesk />} />
    </Route>
    <Route path="*" element={<NotFound />} />
  </Route>
));
export default function App() {
  return <ThemeProvider attribute="class" defaultTheme="light" enableSystem={false} storageKey="gptdoc-theme-v2">
    <DemoModeProvider><RouterProvider router={router} /></DemoModeProvider>
  </ThemeProvider>;
}
