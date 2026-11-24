// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetAnalyticsForTests, trackPublicPageView } from './analytics';

const ID = 'G-PCTRFTYNWW';
type W = Window & { dataLayer?: IArguments[] };

function go(url: string) {
  const u = new URL(url, 'https://gptdoc.ai');
  vi.stubGlobal('location', u);
  Object.defineProperty(window, 'location', { configurable: true, value: u });
}

function visit(url: string) {
  go(url);
  trackPublicPageView();
}

const scripts = () => document.head.querySelectorAll('script[src*="googletagmanager"]');
const commands = () => ((window as W).dataLayer ?? []).map((c) => Array.from(c));

beforeEach(() => {
  resetAnalyticsForTests();
  document.head.replaceChildren();
  delete (window as W).dataLayer;
  Reflect.deleteProperty(window, `ga-disable-${ID}`);
  vi.stubEnv('PROD', true);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('public website analytics', () => {
  it('does nothing outside a production build', () => {
    vi.stubEnv('PROD', false);
    visit('https://gptdoc.ai/features');
    expect(scripts()).toHaveLength(0);
  });

  it.each(['localhost', 'preview.gptdoc.ai', 'gptdoc.ai.example.org'])('does nothing on %s', (host) => {
    visit(`https://${host}/`);
    expect(scripts()).toHaveLength(0);
  });

  it('never starts on clinical, sign-in, admin or unknown paths', () => {
    for (const path of ['/app', '/auth?token=secret', '/portal', '/admin', '/admin/users',
      '/oscar/callback', '/features/', '/FAQ', '/nope']) {
      visit(path);
    }
    expect(scripts()).toHaveLength(0);
    expect(commands()).toHaveLength(0);
  });

  it('is off when the measurement ID is empty, and uses an override', () => {
    vi.stubEnv('VITE_GA_MEASUREMENT_ID', '');
    visit('/');
    expect(scripts()).toHaveLength(0);
    vi.stubEnv('VITE_GA_MEASUREMENT_ID', 'G-OVERRIDE');
    visit('https://www.gptdoc.ai/terms');
    expect((scripts()[0] as HTMLScriptElement).src).toBe('https://www.googletagmanager.com/gtag/js?id=G-OVERRIDE');
  });

  it('loads the tag once and sends page views with the path only', () => {
    visit('/?reset=secret#verification');
    visit('/features?token=secret');
    visit('/faq#x');
    expect(scripts()).toHaveLength(1);
    expect(commands()).toEqual([
      ['js', expect.any(Date)],
      ['config', ID, { send_page_view: false, allow_google_signals: false, allow_ad_personalization_signals: false }],
      ['event', 'page_view', { page_location: 'https://gptdoc.ai/' }],
      ['event', 'page_view', { page_location: 'https://gptdoc.ai/features' }],
      ['event', 'page_view', { page_location: 'https://gptdoc.ai/faq' }],
    ]);
    expect(JSON.stringify(commands())).not.toContain('secret');
  });

  it('disables every hit as soon as the browser leaves the public site', () => {
    visit('/');
    const disabled = () => Reflect.get(window, `ga-disable-${ID}`);
    expect(disabled()).toBe(false);
    visit('/app?patient=secret');
    expect(disabled()).toBe(true);
    expect(commands()).toHaveLength(3);
    visit('/auth');
    expect(disabled()).toBe(true);
    visit('/privacy');
    expect(disabled()).toBe(false);
    expect(scripts()).toHaveLength(1);
  });
});
