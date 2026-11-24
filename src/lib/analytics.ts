/**
 * Google Analytics 4, on the public website only.
 *
 * GPTDoc's signed-in pages can show patient information, so Google must never
 * see them. Three things keep it that way:
 *
 *   1. The tag is loaded only in a production build served from gptdoc.ai,
 *      and only once a public marketing page has been opened.
 *   2. Google's own opt-out flag, `ga-disable-<ID>`, is a getter that reads the
 *      current path at the moment of every hit. On any page outside the
 *      allowlist (the app, sign-in, the portal, admin) every hit is dropped,
 *      including ones the tag would send by itself on a history change.
 *   3. Page views are sent by hand with the origin and path. gtag.js may still
 *      report the first page's full address, so a marketing query string such
 *      as ?utm_source= can reach Google from a public page. Reset and
 *      verification tokens only appear on /auth and similar private paths,
 *      where (2) drops every hit.
 *
 * Google signals and ad personalisation are off. VITE_GA_MEASUREMENT_ID
 * overrides the ID; an empty value turns analytics off.
 */

export const PUBLIC_ANALYTICS_PATHS: ReadonlySet<string> = new Set([
  '/',
  '/landing',
  '/features',
  '/how-it-works',
  '/faq',
  '/privacy',
  '/terms',
]);

const ANALYTICS_HOSTS = new Set(['gptdoc.ai', 'www.gptdoc.ai']);

type GtagWindow = Window & { dataLayer?: unknown[]; gtag?: (...args: unknown[]) => void };

let started = false;

function measurementId(): string {
  return (import.meta.env.VITE_GA_MEASUREMENT_ID ?? 'G-PCTRFTYNWW').trim();
}

function isPublicPath(pathname: string): boolean {
  return PUBLIC_ANALYTICS_PATHS.has(pathname);
}

function start(id: string): void {
  const w = window as GtagWindow;
  // Read by gtag.js for every hit, so leaving the public site stops collection
  // at once, whatever the tag would otherwise send on its own.
  Object.defineProperty(w, `ga-disable-${id}`, {
    configurable: true,
    get: () => !isPublicPath(w.location.pathname),
  });
  w.dataLayer = w.dataLayer || [];
  w.gtag = function gtag() {
    // gtag.js expects the Arguments object itself, not an array copy.
    // eslint-disable-next-line prefer-rest-params
    w.dataLayer!.push(arguments);
  };
  w.gtag('js', new Date());
  w.gtag('config', id, {
    send_page_view: false,
    allow_google_signals: false,
    allow_ad_personalization_signals: false,
  });

  const script = document.createElement('script');
  script.async = true;
  script.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(id)}`;
  document.head.appendChild(script);
  started = true;
}

/** Call on every route change. Does nothing outside the public website. */
export function trackPublicPageView(): void {
  const id = measurementId();
  if (!import.meta.env.PROD || !id) return;
  const { hostname, origin, pathname } = window.location;
  if (!ANALYTICS_HOSTS.has(hostname) || !isPublicPath(pathname)) return;

  if (!started) start(id);
  (window as GtagWindow).gtag?.('event', 'page_view', { page_location: origin + pathname });
}

/** Test hook: forget that the tag was started. */
export function resetAnalyticsForTests(): void {
  started = false;
}
