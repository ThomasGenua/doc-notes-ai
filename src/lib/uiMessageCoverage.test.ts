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

/** The strings an argument can be, when every branch of it is a literal; null when any is not. */
function literalChoices(e: ts.Expression): string[] | null {
  if (ts.isParenthesizedExpression(e)) return literalChoices(e.expression);
  if (ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e)) return [e.text];
  if (ts.isConditionalExpression(e)) {
    const a = literalChoices(e.whenTrue);
    const b = literalChoices(e.whenFalse);
    return a && b ? [...a, ...b] : null;
  }
  return null;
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
        // `ui(saving ? 'Saving…' : 'Save')` asks for two literals; each is
        // checked, rather than the call being written off as unreadable.
        const choices = arg ? literalChoices(arg) : null;
        if (arg) {
          if (choices) {
            for (const text of choices) {
              result.literal++;
              if (!catalog.has(text)) {
                const files = result.missing.get(text) ?? new Set<string>();
                files.add(rel);
                result.missing.set(text, files);
              }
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
 * See the test above before changing this. 103 when it was pinned; 76 once a
 * conditional between literals — `ui(saving ? 'Saving…' : 'Save')` — was read
 * as the literals it can be, each checked against the catalog like any other.
 * What remains is mostly label maps passed through by key (sidebar items,
 * speaker roles, closure vocabulary, close-out stages, note-style options),
 * the translator wrappers themselves, and error strings held in state — a few
 * of which can still carry a server message (EmrHandoffCard, NoteStyleSettings).
 */
// Four new dynamic sites in TaskLifecycleControls reuse the already-tested
// lifecycle vocabulary: submitIssue, lifecycleErrorMessage, CONFIRMATION and
// ACTION_LABELS. catalogSources() and followUpLifecycle.test.ts hold those
// maps against all six locales; TasksView.test.tsx exercises their decisions.
// No clinical record text is sent to the translator by these controls.
const DYNAMIC_ALLOWANCE = 80;

/**
 * One source string, one entry.
 *
 * UI_MESSAGES is built by spreading the catalog files into one object, so a
 * key defined in two of them silently takes the translation from whichever is
 * spread later. Fifteen keys were, including "Dismiss", which had different
 * French in each file: the facts tray showed the clinic-day wording, not its
 * own. Read from source, because the merged object can no longer tell.
 */
describe('the interface catalog', () => {
  it('defines each source string in exactly one place', () => {
    const catalogs = readdirSync(join(SRC, 'lib')).filter((name) => /Messages\.ts$/.test(name) || name === 'uiMessages.ts');
    const defined = new Map<string, string[]>();
    for (const name of catalogs) {
      const sf = ts.createSourceFile(name, readFileSync(join(SRC, 'lib', name), 'utf8'), ts.ScriptTarget.Latest, true);
      const visit = (node: ts.Node) => {
        if (
          ts.isPropertyAssignment(node) &&
          ts.isArrayLiteralExpression(node.initializer) &&
          (ts.isStringLiteral(node.name) || ts.isIdentifier(node.name))
        ) {
          defined.set(node.name.text, [...(defined.get(node.name.text) ?? []), name]);
        }
        ts.forEachChild(node, visit);
      };
      visit(sf);
    }
    const twice = [...defined].filter(([, files]) => files.length > 1).map(([key, files]) => `${JSON.stringify(key)}: ${files.join(', ')}`);
    expect(twice, `defined in more than one catalog file; only the last spread takes effect:\n  ${twice.join('\n  ')}`).toEqual([]);
  });
});
