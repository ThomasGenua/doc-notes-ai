// @vitest-environment node
import { afterEach, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { preserveBrowserArtifacts } from '../../scripts/preserve-browser-artifacts.mjs';
const folders: string[] = [];
afterEach(() => { for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true }); });
it('preserves nested traces and a hash manifest outside the disposable checkout', () => {
  const folder = mkdtempSync(join(tmpdir(), 'gptdoc-artifacts-')); folders.push(folder);
  const tree = join(folder, 'tree'); mkdirSync(join(tree, 'test-results', 'failure'), { recursive: true });
  writeFileSync(join(tree, 'test-results', 'failure', 'trace.zip'), 'synthetic trace');
  const target = join(folder, 'retained'); const entries = preserveBrowserArtifacts(tree, target);
  expect(entries).toHaveLength(1); expect(entries[0].sha256).toMatch(/^[a-f0-9]{64}$/);
  rmSync(tree, { recursive: true }); expect(readFileSync(join(target, 'test-results', 'failure', 'trace.zip'), 'utf8')).toBe('synthetic trace');
  expect(JSON.parse(readFileSync(join(target, 'manifest.json'), 'utf8')).files).toEqual(entries);
});
it('refuses a destination inside the tree and refuses overwriting prior evidence', () => {
  const tree = mkdtempSync(join(tmpdir(), 'gptdoc-artifacts-')); folders.push(tree);
  expect(() => preserveBrowserArtifacts(tree, join(tree, 'nested'))).toThrow();
});
