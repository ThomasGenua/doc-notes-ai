import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * The public pages are rendered to HTML when the site is built, by loading
 * src/prerender.tsx in Node. Whatever those pages import is therefore run at
 * build time, outside a browser.
 *
 * The API client must not be among it. It opens a channel between browser
 * tabs as it loads, and in Node an open channel keeps the process alive: the
 * pages were written, and the build then never finished. Nothing failed and
 * no test noticed, because the unit tests never run the build.
 *
 * Read from the source, following the imports that survive compilation.
 */

const SRC = dirname(fileURLToPath(import.meta.url));
const FORBIDDEN = ['lib/api/client.ts', 'integrations/supabase/client.ts'];

function resolveImport(from: string, specifier: string): string | null {
  const base = specifier.startsWith('@/') ? join(SRC, specifier.slice(2)) : specifier.startsWith('.') ? resolve(dirname(from), specifier) : null;
  if (!base) return null; // a package
  for (const candidate of [base, `${base}.ts`, `${base}.tsx`, join(base, 'index.ts'), join(base, 'index.tsx')]) {
    if (existsSync(candidate) && statSync(candidate).isFile()) return /\.tsx?$/.test(candidate) ? candidate : null;
  }
  return null;
}

/** Static imports and re-exports that are not `import type`. A lazy `import()` is not loaded by the render. */
function importsOf(file: string): string[] {
  const text = readFileSync(file, 'utf8');
  const found: string[] = [];
  const pattern = /^\s*(?:import|export)\s+(type\s+)?(?:[^'"`;]*?\sfrom\s+)?['"]([^'"]+)['"]/gm;
  for (const match of text.matchAll(pattern)) {
    if (!match[1]) found.push(match[2]!);
  }
  return found;
}

function reach(entry: string): Map<string, string> {
  /** file -> the file that imported it, to report the path. */
  const seen = new Map<string, string>([[entry, '']]);
  const queue = [entry];
  while (queue.length) {
    const file = queue.shift()!;
    for (const specifier of importsOf(file)) {
      const target = resolveImport(file, specifier);
      if (target && !seen.has(target)) {
        seen.set(target, file);
        queue.push(target);
      }
    }
  }
  return seen;
}

describe('what the build-time render of the public pages loads', () => {
  const graph = reach(join(SRC, 'prerender.tsx'));
  const name = (file: string) => relative(SRC, file).split('\\').join('/');

  it('reads the pages it is meant to be checking', () => {
    const files = [...graph.keys()].map(name);
    for (const expected of ['pages/Landing.tsx', 'pages/Pricing.tsx', 'pages/FAQ.tsx', 'hooks/useTrialOffer.ts']) {
      expect(files, `${expected} is no longer reached from prerender.tsx`).toContain(expected);
    }
  });

  it('does not include the API client', () => {
    for (const forbidden of FORBIDDEN) {
      const hit = [...graph.keys()].find((file) => name(file) === forbidden);
      if (!hit) continue;
      const path: string[] = [];
      for (let at: string | undefined = hit; at; at = graph.get(at) || undefined) path.unshift(name(at));
      expect.fail(`${forbidden} is loaded when the site is built, through:\n  ${path.join('\n  -> ')}`);
    }
  });
});
