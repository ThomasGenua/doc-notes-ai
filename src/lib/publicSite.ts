/**
 * The public origin this deployment claims.
 *
 * Marketing pages, the sitemap and Open Graph tags used to point at a previous application platform
 * preview hostname. That URL is not the product. Production canonicals are
 * `https://gptdoc.ai` unless the operator overrides them at build time with
 * `VITE_PUBLIC_SITE_URL` (Compose passes it through from `.env`).
 */

export const DEFAULT_PUBLIC_SITE_ORIGIN = 'https://gptdoc.ai';

function fromVite(): string | undefined {
  try {
    const value = import.meta.env?.VITE_PUBLIC_SITE_URL;
    return typeof value === 'string' && value.trim() ? value.trim() : undefined;
  } catch {
    return undefined;
  }
}

function fromProcess(): string | undefined {
  if (typeof process === 'undefined' || !process.env) return undefined;
  const value = process.env.VITE_PUBLIC_SITE_URL;
  return value && value.trim() ? value.trim() : undefined;
}

export function publicSiteOrigin(): string {
  return (fromVite() || fromProcess() || DEFAULT_PUBLIC_SITE_ORIGIN).replace(/\/$/, '');
}

export function publicSiteUrl(path = '/'): string {
  const origin = publicSiteOrigin();
  if (!path || path === '/') return `${origin}/`;
  return `${origin}${path.startsWith('/') ? path : `/${path}`}`;
}
