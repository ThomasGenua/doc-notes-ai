import { lazy, Suspense, useLayoutEffect } from "react";
import { Toaster } from "@/components/ui/toaster";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Routes, Route, useLocation } from "react-router-dom";
import { ThemeProvider } from "next-themes";
import { AuthProvider } from "@/hooks/useAuth";
import { LanguageProvider } from "@/hooks/useLanguage";
import { CountryProvider } from "@/hooks/useCountry";
import { Loader2 } from "lucide-react";
import { BusyServerMessage, ErrorBoundary } from "@/components/ErrorBoundary";
import { RateLimitNotice } from "@/components/RateLimitNotice";
import { RequireAuth } from "@/components/auth/RequireAuth";
import { trackPublicPageView } from "@/lib/analytics";

const Landing = lazy(() => import("./pages/Landing"));
const Index = lazy(() => import("./pages/Index"));
const Auth = lazy(() => import("./pages/Auth"));
const PatientPortal = lazy(() => import("./pages/PatientPortal"));
const Terms = lazy(() => import("./pages/Terms"));
const Privacy = lazy(() => import("./pages/Privacy"));
const FAQ = lazy(() => import("./pages/FAQ"));
const HowItWorks = lazy(() => import("./pages/HowItWorks"));
const Features = lazy(() => import("./pages/Features"));
const OscarCallback = lazy(() => import("./pages/OscarCallback"));
const AdminPortal = lazy(() => import("./pages/admin/AdminPortal"));
const NotFound = lazy(() => import("./pages/NotFound"));

const queryClient = new QueryClient();

function PublicPageAnalytics() {
  const { pathname } = useLocation();
  useLayoutEffect(trackPublicPageView, [pathname]);
  return null;
}

const AppLoader = () => (
  <div className="min-h-dvh flex items-center justify-center bg-background">
    <Loader2 className="w-8 h-8 animate-spin text-primary" />
  </div>
);

const App = () => (
  <QueryClientProvider client={queryClient}>
    <ThemeProvider attribute="class" defaultTheme="light" enableSystem={false} storageKey="gptdoc-theme-v2">
      <LanguageProvider>
      <AuthProvider>
          <CountryProvider>
          <TooltipProvider>
            <Toaster />
            <Sonner />
            {/* Outside the router: a refused request is not tied to a route,
                and this must be visible on whichever screen was loading when
                it happened. */}
            <RateLimitNotice />
            <BrowserRouter>
              <PublicPageAnalytics />
              <ErrorBoundary>
              <Suspense fallback={<AppLoader />}>
                <Routes>
                  <Route path="/" element={<Landing />} />
                  <Route path="/landing" element={<Landing />} />
                  <Route path="/auth" element={<Auth />} />
                  <Route path="/portal" element={<PatientPortal />} />
                  <Route path="/terms" element={<Terms />} />
                  <Route path="/privacy" element={<Privacy />} />
                  <Route path="/faq" element={<FAQ />} />
                  <Route path="/how-it-works" element={<HowItWorks />} />
                  <Route path="/features" element={<Features />} />
                  <Route element={<RequireAuth />}>
                    <Route path="/app" element={<Index />} />
                    <Route path="/oscar/callback" element={<OscarCallback />} />
                    <Route path="/admin" element={<AdminPortal section="dashboard" />} />
                    <Route path="/admin/dashboard" element={<AdminPortal section="dashboard" />} />
                    <Route path="/admin/users" element={<AdminPortal section="users" />} />
                    <Route path="/admin/verifications" element={<AdminPortal section="verifications" />} />
                    <Route path="/admin/organizations" element={<AdminPortal section="organizations" />} />
                    <Route path="/admin/integrations" element={<AdminPortal section="integrations" />} />
                    <Route path="/admin/subscriptions" element={<AdminPortal section="subscriptions" />} />
                    <Route path="/admin/system" element={<AdminPortal section="system" />} />
                    <Route path="/admin/audit" element={<AdminPortal section="audit" />} />
                    <Route path="/admin/settings" element={<AdminPortal section="settings" />} />
                  </Route>
                  {/* ADD ALL CUSTOM ROUTES ABOVE THE CATCH-ALL "*" ROUTE */}
                  <Route path="*" element={<NotFound />} />
                </Routes>
              </Suspense>
              </ErrorBoundary>
            </BrowserRouter>
          </TooltipProvider>
          </CountryProvider>
      </AuthProvider>
      </LanguageProvider>
    </ThemeProvider>
  </QueryClientProvider>
);

export default App;
