import { lazy, Suspense, useEffect } from 'react';
import { BrowserRouter, Routes, Route, useLocation } from 'react-router-dom';
import { ThemeProvider } from 'next-themes';
import { DemoModeProvider } from '@/hooks/useDemoMode';
import Landing from '@/pages/Landing';
import NotFound from '@/pages/NotFound';

const Contact = lazy(() => import('@/pages/Contact'));
const Pricing = lazy(() => import('@/pages/Pricing'));
const FAQ = lazy(() => import('@/pages/FAQ'));
const Features = lazy(() => import('@/pages/Features'));
const HowItWorks = lazy(() => import('@/pages/HowItWorks'));
const Privacy = lazy(() => import('@/pages/Privacy'));
const Terms = lazy(() => import('@/pages/Terms'));

/** Cross the document boundary only when entering the authenticated app. */
function EnterApp() {
  const location = useLocation();
  useEffect(() => { window.location.replace(`${location.pathname}${location.search}${location.hash}`); }, [location]);
  return <p role="status" className="p-8">Opening GPTDoc…</p>;
}

export default function PublicApp() {
  return <ThemeProvider attribute="class" defaultTheme="light" enableSystem={false} storageKey="gptdoc-theme-v2">
    <DemoModeProvider><BrowserRouter><Suspense fallback={<p role="status" className="p-8">Loading page…</p>}>
      <Routes>
        <Route path="/" element={<Landing />} /><Route path="/landing" element={<Landing />} />
        <Route path="/contact" element={<Contact />} /><Route path="/pricing" element={<Pricing />} />
        <Route path="/faq" element={<FAQ />} /><Route path="/features" element={<Features />} />
        <Route path="/how-it-works" element={<HowItWorks />} />
        <Route path="/privacy" element={<Privacy />} /><Route path="/terms" element={<Terms />} />
        {['/app', '/setup', '/auth', '/portal', '/find-care', '/practice', '/admin/*', '/oscar/*'].map(path => <Route key={path} path={path} element={<EnterApp />} />)}
        <Route path="*" element={<NotFound />} />
      </Routes>
    </Suspense></BrowserRouter></DemoModeProvider>
  </ThemeProvider>;
}
