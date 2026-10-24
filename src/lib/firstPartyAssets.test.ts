import { describe, expect, it } from 'vitest';
import { globSync, readFileSync } from 'node:fs';

/**
 * Nothing the page loads by itself comes from someone else's server.
 *
 * The typeface came from fonts.googleapis.com: every visitor to a health-care
 * application, every clinician on every page load, had their address sent to
 * Google for a font. It is served from this site now (@fontsource-variable/dm-sans).
 * This fails if a stylesheet, script, font or preconnect to another origin is
 * added to the page shell or to a stylesheet — the places a browser fetches
 * from without the application asking.
 *
 * What it does not cover: requests the application makes on purpose (the API,
 * the storage bucket), which are configuration, and absolute URLs that are
 * never fetched (the canonical address, structured data), which are allowed.
 */

// <link> relations a browser acts on, and the elements that fetch.
const FETCHING_LINK = /<link\b[^>]*\brel=["'](?:stylesheet|preconnect|preload|prefetch|dns-prefetch|icon|apple-touch-icon|manifest|modulepreload)["'][^>]*>/gi;
const HREF = /\bhref=["']([^"']+)["']/i;
const SCRIPT_SRC = /<script\b[^>]*\bsrc=["']([^"']+)["']/gi;
const CSS_IMPORT = /@import\s+(?:url\()?\s*["']?([^"')\s;]+)/gi;
const CSS_URL = /url\(\s*["']?([^"')\s]+)/gi;

const external = (url: string) => /^(?:https?:)?\/\//i.test(url);

function fetchedFromHtml(html: string): string[] {
  const urls: string[] = [];
  for (const [tag] of html.matchAll(FETCHING_LINK)) {
    const href = tag.match(HREF)?.[1];
    if (href) urls.push(href);
  }
  for (const [, src] of html.matchAll(SCRIPT_SRC)) urls.push(src!);
  return urls;
}

function fetchedFromCss(css: string): string[] {
  // `@import url(...)` matches both patterns; each address counts once.
  return [...new Set([...css.matchAll(CSS_IMPORT), ...css.matchAll(CSS_URL)].map(([, url]) => url!))];
}

describe('assets the browser fetches on its own', () => {
  it('come from this site: the page shell', () => {
    const html = readFileSync('index.html', 'utf8');
    const fetched = fetchedFromHtml(html);
    // The guard on the guard: the shell does load its own icon and entry script.
    expect(fetched.length).toBeGreaterThan(1);
    expect(fetched.filter(external)).toEqual([]);
  });

  it('come from this site: every stylesheet', () => {
    const sheets = globSync('src/**/*.css');
    expect(sheets.length).toBeGreaterThan(0);
    const offenders = sheets.flatMap((file) =>
      fetchedFromCss(readFileSync(file, 'utf8')).filter(external).map((url) => `${file}: ${url}`),
    );
    expect(offenders).toEqual([]);
  });

  it('would catch the font this replaced', () => {
    expect(
      fetchedFromCss("@import url('https://fonts.googleapis.com/css2?family=DM+Sans&display=swap');").filter(external),
    ).toHaveLength(1);
    expect(
      fetchedFromHtml('<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>').filter(external),
    ).toHaveLength(1);
    // A package import resolved by the bundler is this site's.
    expect(fetchedFromCss("@import '@fontsource-variable/dm-sans/opsz.css';").filter(external)).toEqual([]);
  });

  it('includes the typeface itself, bundled', () => {
    const css = readFileSync('src/index.css', 'utf8');
    expect(css).toMatch(/@import '@fontsource-variable\/dm-sans\/opsz\.css'/);
  });
});
