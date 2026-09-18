/**
 * OSCAR is self-hosted and the deployment context is part of its base URL.
 * `new URL('/ws/...', base)` would silently discard `/oscar` or `/kaiemr`, so
 * every endpoint is appended to the normalized base pathname instead.
 */
export function normalizeOscarBaseUrl(raw: string): string {
  const url = new URL(raw);
  if (url.protocol !== 'https:') throw new Error('OSCAR base URL must use HTTPS');
  if (url.username || url.password) throw new Error('OSCAR base URL must not contain credentials');
  if (url.search || url.hash) throw new Error('OSCAR base URL must not contain a query or fragment');

  url.pathname = url.pathname.replace(/\/+$/, '');
  return url.toString().replace(/\/$/, '');
}

export function oscarOAuthUrl(
  baseUrl: string,
  endpoint: 'initiate' | 'authorize' | 'token',
): URL {
  return appendOscarPath(baseUrl, ['ws', 'oauth', endpoint]);
}

export function oscarServiceUrl(baseUrl: string, ...segments: string[]): URL {
  return appendOscarPath(baseUrl, ['ws', 'services', ...segments]);
}

function appendOscarPath(baseUrl: string, segments: string[]): URL {
  const normalized = new URL(normalizeOscarBaseUrl(baseUrl));
  const basePath = normalized.pathname.replace(/\/+$/, '');
  const suffix = segments.map((part) => encodeURIComponent(pathSegment(part))).join('/');
  normalized.pathname = `${basePath}/${suffix}`.replace(/\/{2,}/g, '/');
  return normalized;
}

function pathSegment(value: string): string {
  const decoded = decodeURIComponent(value);
  if (!decoded || decoded === '.' || decoded === '..' || decoded.includes('/') || decoded.includes('\\')) {
    throw new Error('Invalid OSCAR endpoint path segment');
  }
  return decoded;
}

