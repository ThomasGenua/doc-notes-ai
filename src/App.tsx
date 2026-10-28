import { lazy, Suspense } from "react";
import { Toaster } from "@/components/ui/toaster";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createBrowserRouter, createRoutesFromElements, RouterProvider, Outlet, Route } from "react-router-dom";
import { UnsavedWorkGuard } from '@/components/UnsavedWorkGuard';
import { ThemeProvider } from "next-themes";
import { AuthProvider } from "@/hooks/useAuth";
import { DesktopProvider } from '@/components/DesktopProvider';
import { DemoModeProvider } from "@/hooks/useDemoMode";
import { CountryProvider } from "@/hooks/useCountry";
import { Loader2 } from "lucide-react";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { RateLimitNotice } from "@/components/RateLimitNotice";

const Landing = lazy(() => import("./pages/Landing"));
const ScribeAppGate = lazy(() => import("./components/medical/ScribeAppGate"));
const Auth = lazy(() => import("./pages/Auth"));
const PatientPortal = lazy(() => import("./pages/PatientPortal"));
const PhoneCompanion = lazy(() => import('./pages/PhoneCompanion'));
const Terms = lazy(() => import("./pages/Terms"));
const FindCare = lazy(() => import("./pages/FindCare"));
const Privacy = lazy(() => import("./pages/Privacy"));
const NotFound = lazy(() => import("./pages/NotFound"));

const queryClient = new QueryClient();

const AppLoader = () => (
  <div className="min-h-dvh flex items-center justify-center bg-background">
    <Loader2 className="w-8 h-8 animate-spin text-primary" />
  </div>
);

const router=createBrowserRouter(createRoutesFromElements(
  <Route element={<><UnsavedWorkGuard /><ErrorBoundary><Suspense fallback={<AppLoader />}><Outlet /></Suspense></ErrorBoundary></>}>
    <Route path="/" element={<Landing />} /><Route path="/landing" element={<Landing />} />
    <Route path="/app" element={<ScribeAppGate />} /><Route path="/setup" element={<ScribeAppGate revisit />} />
    <Route path="/auth" element={<Auth />} /><Route path="/portal" element={<PatientPortal />} />
    <Route path="/companion" element={<PhoneCompanion />} />
    <Route path="/terms" element={<Terms />} /><Route path="/find-care" element={<FindCare />} />
    <Route path="/privacy" element={<Privacy />} /><Route path="*" element={<NotFound />} />
  </Route>
));
const App = () => (
  <QueryClientProvider client={queryClient}>
    <ThemeProvider attribute="class" defaultTheme="light" enableSystem={false} storageKey="gptdoc-theme-v2">
      <AuthProvider>
        <DesktopProvider>
        <DemoModeProvider>
          <CountryProvider>
          <TooltipProvider>
            <Toaster />
            <Sonner />
            {/* Outside the router: a refused request is not tied to a route,
                and this must be visible on whichever screen was loading when
                it happened. */}
            <RateLimitNotice />
            <RouterProvider router={router} />
          </TooltipProvider>
          </CountryProvider>
        </DemoModeProvider>
        </DesktopProvider>
      </AuthProvider>
    </ThemeProvider>
  </QueryClientProvider>
);

export default App;
