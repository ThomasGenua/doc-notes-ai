import type { Express } from 'express';
import { getBuildInfo } from './build-info.js';

export function publicRevision(value: unknown): string | null {
  return typeof value === 'string' && value.length === 40 && /^[a-f0-9]{40}$/.test(value) ? value : null;
}
export function versionRoutes(app: Express, readCommit = () => getBuildInfo().commit): void {
  // Build identity is immutable until restart; avoid synchronous disk IO per GET.
  const revision = publicRevision(readCommit());
  app.get('/version', (_req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json({ schemaVersion: 1, revision });
  });
}
