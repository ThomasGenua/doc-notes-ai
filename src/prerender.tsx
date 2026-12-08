import { renderToString } from 'react-dom/server';
import { StaticRouter } from 'react-router-dom';
import { Helmet, HelmetProvider, type HelmetServerState } from 'react-helmet-async';
import { ThemeProvider } from 'next-themes';
import { LanguageProvider } from './hooks/useLanguage';
import { DemoModeProvider } from './hooks/useDemoMode';
import Landing from './pages/Landing';
import Features from './pages/Features';
import HowItWorks from './pages/HowItWorks';
import FAQ from './pages/FAQ';
import Pricing from './pages/Pricing';
import PracticeEncounter from './pages/PracticeEncounter';
import Contact from './pages/Contact';
import Privacy from './pages/Privacy';
import Terms from './pages/Terms';
import NotFound from './pages/NotFound';

const pages = { '/': Landing, '/landing': Landing, '/features': Features, '/how-it-works': HowItWorks,
  '/faq': FAQ, '/pricing': Pricing, '/practice': PracticeEncounter, '/contact': Contact, '/privacy': Privacy, '/terms': Terms, '/404': NotFound };
export const paths = Object.keys(pages);
export function render(path: keyof typeof pages) {
  const Page = pages[path];
  const context = {} as { helmet: HelmetServerState };
  const body = renderToString(<HelmetProvider context={context}><ThemeProvider attribute="class" defaultTheme="light" enableSystem={false}>
    <LanguageProvider>{path === '/practice'
      ? <><Helmet><title>Sample visit — GPTDoc</title><meta name="robots" content="noindex, follow" /></Helmet>
        <noscript>Enable JavaScript to try the sample visit. No account or microphone is needed.</noscript><PracticeEncounter staticPreview /></>
      : <DemoModeProvider><StaticRouter location={path}><Page /></StaticRouter></DemoModeProvider>}</LanguageProvider>
  </ThemeProvider></HelmetProvider>);
  const { helmet } = context;
  return { body, head: helmet.title.toString() + helmet.meta.toString() + helmet.link.toString() };
}
