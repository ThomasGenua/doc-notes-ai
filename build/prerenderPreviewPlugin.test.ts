import { afterAll, describe, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { prerenderPreviewPath } from './prerenderPreviewPlugin';

const output = mkdtempSync(join(tmpdir(), 'gptdoc-preview-'));
mkdirSync(join(output, 'pricing'));
writeFileSync(join(output, 'pricing', 'index.html'), '<h1>Pricing</h1>');
afterAll(() => rmSync(output, { recursive: true, force: true }));

describe('prerendered public routes in local preview', () => {
  it.each(['/pricing', '/pricing/'])('serves the generated page for %s', url => {
    expect(prerenderPreviewPath(url, output)).toBe('/pricing/index.html');
  });
  it('preserves query strings', () => {
    expect(prerenderPreviewPath('/pricing?from=home?variant', output)).toBe('/pricing/index.html?from=home?variant');
  });
  it.each(['/', '/app', '/practice', '/missing', '/assets/logo.png', '/../pricing', '/%2e%2e/pricing', '//pricing', '/pricing/index.html'])('does not rewrite %s', url => {
    expect(prerenderPreviewPath(url, output)).toBeNull();
  });
});
