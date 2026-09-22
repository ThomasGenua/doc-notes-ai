import { describe, expect, it } from 'vitest';
import ts from 'typescript';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { UI_MESSAGES } from './uiMessages';

/**
 * Every string the interface asks to have translated must actually be in the
 * catalog, in all six languages.
 *
 * `uiMessage` falls back to the English source when a key is missing. That is
 * the right runtime behaviour — a clinician should never see a blank label —
 * and it is also why nothing noticed the gap: a `ui('Withdraw')` with no entry
 * renders "Withdraw" in Japanese mode and looks, to anyone not reading
 * Japanese, exactly like a translated one. The catalog-shape test in
 * uiLanguage.test.ts checks every entry that exists; this checks that the
 * entries the code needs exist at all.
 *
 * Source is read as syntax, not executed, so a call site inside a component
 * that needs a provider or a DOM is still counted. A dynamic argument —
 * `ui(label)` — cannot be checked from the syntax and is reported as a count
 * rather than silently skipped, for the same reason check-queries prints its
 * unverifiable references: a checker that quietly covers less than it appears
 * to is the defect it exists to catch.
 */

const SRC = fileURLToPath(new URL('..', import.meta.url));

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...sourceFiles(path));
    else if (/\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name) && !name.endsWith('.d.ts')) out.push(path);
  }
  return out;
}

interface Inventory {
  /** source string -> files that ask for it */
  missing: Map<string, Set<string>>;
  literal: number;
  dynamic: Array<{ file: string; line: number }>;
}

function inventory(): Inventory {
  const catalog = new Set(Object.keys(UI_MESSAGES));
  const result: Inventory = { missing: new Map(), literal: 0, dynamic: [] };
  for (const file of sourceFiles(SRC)) {
    const rel = relative(SRC, file);
    const sf = ts.createSourceFile(
      file,
      readFileSync(file, 'utf8'),
      ts.ScriptTarget.Latest,
      true,
      file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
    );
    const visit = (node: ts.Node) => {
      if (ts.isCallExpression(node)) {
        const callee = node.expression;
        const name = ts.isIdentifier(callee)
          ? callee.text
          : ts.isPropertyAccessExpression(callee)
            ? callee.name.text
            : '';
        // `ui(source)` from useUiTranslation, and `uiMessage(language, source)`.
        const arg = name === 'ui' ? node.arguments[0] : name === 'uiMessage' ? node.arguments[1] : undefined;
        if (arg) {
          if (ts.isStringLiteral(arg) || ts.isNoSubstitutionTemplateLiteral(arg)) {
            result.literal++;
            if (!catalog.has(arg.text)) {
              const files = result.missing.get(arg.text) ?? new Set<string>();
              files.add(rel);
              result.missing.set(arg.text, files);
            }
          } else {
            const { line } = sf.getLineAndCharacterOfPosition(arg.getStart(sf));
            result.dynamic.push({ file: rel, line: line + 1 });
          }
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);
  }
  return result;
}

describe('interface strings asked for by the code', () => {
  const found = inventory();

  it('found the call sites at all', () => {
    // The guard on the guard: if a refactor renamed the hook, "nothing
    // missing" would pass while checking nothing.
    expect(found.literal).toBeGreaterThan(200);
  });

  it('are every one of them in the catalog, so no language silently shows English', () => {
    const report = [...found.missing]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([source, files]) => `  ${JSON.stringify(source)}\n      ${[...files].join(', ')}`)
      .join('\n');
    expect(
      found.missing.size,
      `${found.missing.size} interface string(s) have no catalog entry and fall back to English in every other language:\n${report}\n`,
    ).toBe(0);
  });

  it('reports what it could not read rather than skipping it', () => {
    // Dynamic arguments are allowed — a label chosen from a typed map is a
    // legitimate pattern — but each one is a place this check does not reach,
    // and the number should only ever go down. Raise this deliberately, with
    // the call site's own justification, not by accident.
    const where = found.dynamic.map((d) => `${d.file}:${d.line}`).sort();
    expect(where.length, `dynamic ui() arguments this check cannot verify:\n  ${where.join('\n  ')}`).toBeLessThanOrEqual(DYNAMIC_ALLOWANCE);
  });
});

/**
 * See the test above before changing this. 103 when it was pinned: label maps
 * (sidebar items, speaker roles, closure vocabulary), and conditionals that
 * choose between literals. No stored text — the four sites that passed an API
 * error message through ui() were removed when this was written.
 */
const DYNAMIC_ALLOWANCE = 103;
