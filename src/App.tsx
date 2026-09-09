import { lazy, Suspense } from "react";
import { Toaster } from "@/components/ui/toaster";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Routes, Route } from "react-router-dom";
import { ThemeProvider } from "next-themes";
import { AuthProvider } from "@/hooks/useAuth";
import { DemoModeProvider } from "@/hooks/useDemoMode";
import { LanguageProvider } from "@/hooks/useLanguage";
import { CountryProvider } from "@/hooks/useCountry";
import { Loader2 } from "lucide-react";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { RateLimitNotice } from "@/components/RateLimitNotice";

const Landing = lazy(() => import("./pages/Landing"));
const ScribeAppGate = lazy(() => import("./components/medical/ScribeAppGate"));
const Auth = lazy(() => import("./pages/Auth"));
const PatientPortal = lazy(() => import("./pages/PatientPortal"));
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

const App = () => (
  <QueryClientProvider client={queryClient}>
    <ThemeProvider attribute="class" defaultTheme="light" enableSystem={false} storageKey="gptdoc-theme-v2">
      <LanguageProvider>
      <AuthProvider>
        <DemoModeProvider>
          <CountryProvider>
          <TooltipProvider>
            <Toaster />
            <Sonner />
            {/* Outside the router: a refused request is not tied to a route,
                and this must be visible on whichever screen was loading when
                it happened. */}
            <RateLimitNotice />
            <BrowserRouter>
              <ErrorBoundary>
              <Suspense fallback={<AppLoader />}>
                <Routes>
                  <Route path="/" element={<Landing />} />
                  <Route path="/landing" element={<Landing />} />
                  <Route path="/app" element={<ScribeAppGate />} />
                  <Route path="/setup" element={<ScribeAppGate revisit />} />
                  <Route path="/auth" element={<Auth />} />
                  <Route path="/portal" element={<PatientPortal />} />
                  <Route path="/terms" element={<Terms />} />
                  <Route path="/find-care" element={<FindCare />} />
                  <Route path="/privacy" element={<Privacy />} />
                  {/* ADD ALL CUSTOM ROUTES ABOVE THE CATCH-ALL "*" ROUTE */}
                  <Route path="*" element={<NotFound />} />
                </Routes>
              </Suspense>
              </ErrorBoundary>
            </BrowserRouter>
          </TooltipProvider>
          </CountryProvider>
        </DemoModeProvider>
      </AuthProvider>
      </LanguageProvider>
    </ThemeProvider>
  </QueryClientProvider>
);

export default App;
