import { afterAll, describe, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { prerenderPreviewPath } from './prerenderPreviewPlugin';

const output = mkdtempSync(join(tmpdir(), 'gptdoc-preview-'));
for (const name of ['pricing', 'practice']) {
  mkdirSync(join(output, name));
  writeFileSync(join(output, name, 'index.html'), '<h1>' + name + '</h1>');
}
afterAll(() => rmSync(output, { recursive: true, force: true }));

describe('prerendered public routes in local preview', () => {
  it.each(['/pricing', '/pricing/', '/practice', '/practice/'])('serves the generated page for %s', url => {
    expect(prerenderPreviewPath(url, output)).toBe(url.replace(/\/$/, '') + '/index.html');
  });
  it('preserves query strings', () => {
    expect(prerenderPreviewPath('/pricing?from=home?variant', output)).toBe('/pricing/index.html?from=home?variant');
  });
  it.each(['/', '/app', '/practice/unknown', '/missing', '/assets/logo.png', '/../pricing', '/%2e%2e/pricing', '//pricing', '/pricing/index.html'])('does not rewrite %s', url => {
    expect(prerenderPreviewPath(url, output)).toBeNull();
  });
});
