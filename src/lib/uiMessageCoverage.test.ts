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

function unwrap(e: ts.Expression): ts.Expression {
  return ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isSatisfiesExpression(e) || ts.isNonNullExpression(e)
    ? unwrap(e.expression)
    : e;
}

/** `export const NAME = …` initializers by name, across every file; null where two files export the name. */
type Exports = Map<string, ts.Expression | null>;

const ITERATORS = new Set(['map', 'flatMap', 'filter', 'forEach', 'find', 'some', 'every']);
type Step = number | string;

/** Where `name` sits inside a parameter: [] for `item`, [1] for `[id, title]`, ['label'] for `{ label }`. */
function pathTo(pattern: ts.BindingName, name: string): Step[] | null {
  if (ts.isIdentifier(pattern)) return pattern.text === name ? [] : null;
  for (const [index, element] of pattern.elements.entries()) {
    if (!ts.isBindingElement(element) || element.dotDotDotToken) continue;
    const inner = pathTo(element.name, name);
    if (!inner) continue;
    if (ts.isArrayBindingPattern(pattern)) return [index, ...inner];
    const key = element.propertyName ?? element.name;
    return ts.isIdentifier(key) || ts.isStringLiteral(key) ? [key.text, ...inner] : null;
  }
  return null;
}

/**
 * What an identifier stands for where it is used: the nearest `const` with that
 * name, or, as the item parameter of `LIST.map(item => …)`, each of the list's
 * elements. Any other binding (a prop, a state value, a function parameter)
 * is unknown, and the call stays dynamic.
 */
function binding(name: string, site: ts.Node, exports: Exports, depth: number): ts.Expression[] | null {
  for (let node: ts.Node | undefined = site.parent; node; node = node.parent) {
    if (ts.isArrowFunction(node) || ts.isFunctionExpression(node) || ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node)) {
      for (const [index, parameter] of node.parameters.entries()) {
        const path = pathTo(parameter.name, name);
        if (!path) continue;
        const call = node.parent;
        if (index !== 0 || !ts.isCallExpression(call) || call.arguments[0] !== node
          || !ts.isPropertyAccessExpression(call.expression) || !ITERATORS.has(call.expression.name.text)) return null;
        const lists = resolve(call.expression.expression, exports, depth + 1);
        if (!lists || !lists.every(ts.isArrayLiteralExpression)) return null;
        const items = lists.flatMap((list) => [...(list as ts.ArrayLiteralExpression).elements]);
        return follow(items, path, exports, depth + 1);
      }
    }
    const statements = ts.isSourceFile(node) || ts.isBlock(node) ? node.statements : [];
    for (const statement of statements) {
      if (!ts.isVariableStatement(statement) || !(statement.declarationList.flags & ts.NodeFlags.Const)) continue;
      for (const declaration of statement.declarationList.declarations) {
        if (ts.isIdentifier(declaration.name) && declaration.name.text === name && declaration.initializer) return [declaration.initializer];
      }
    }
  }
  const imported = exports.get(name);
  return imported ? [imported] : null;
}

function member(object: ts.ObjectLiteralExpression, key: string | null, exports: Exports, depth: number): ts.Expression[] | null {
  const out: ts.Expression[] = [];
  for (const property of object.properties) {
    if (!ts.isPropertyAssignment(property) && !ts.isShorthandPropertyAssignment(property)) return null;
    const name = ts.isIdentifier(property.name) || ts.isStringLiteral(property.name) || ts.isNumericLiteral(property.name) ? property.name.text : null;
    if (key !== null && name !== key) continue;
    const value = ts.isPropertyAssignment(property) ? [property.initializer] : binding(property.name.text, property, exports, depth + 1);
    if (!value) return null;
    out.push(...value);
  }
  return key !== null && out.length === 0 ? null : out;
}

function follow(items: ts.Expression[], path: Step[], exports: Exports, depth: number): ts.Expression[] | null {
  let current = items;
  for (const step of path) {
    const next: ts.Expression[] = [];
    for (const item of current) {
      for (const value of resolve(item, exports, depth + 1) ?? [null]) {
        if (value && typeof step === 'number' && ts.isArrayLiteralExpression(value) && value.elements[step]) next.push(value.elements[step]!);
        else if (value && typeof step === 'string' && ts.isObjectLiteralExpression(value)) {
          const found = member(value, step, exports, depth + 1);
          if (!found) return null;
          next.push(...found);
        } else return null;
      }
    }
    current = next;
  }
  return current;
}

/** The literal expressions (strings, objects, arrays) an expression can evaluate to; null when any is unknown. */
function resolve(input: ts.Expression, exports: Exports, depth = 0): ts.Expression[] | null {
  if (depth > 12) return null;
  const e = unwrap(input);
  if (ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e) || ts.isObjectLiteralExpression(e) || ts.isArrayLiteralExpression(e)) return [e];
  const all = (parts: Array<ts.Expression[] | null>) => (parts.every(Boolean) ? (parts as ts.Expression[][]).flat() : null);
  if (ts.isConditionalExpression(e)) return all([resolve(e.whenTrue, exports, depth + 1), resolve(e.whenFalse, exports, depth + 1)]);
  // `LABELS[key] ?? 'Unknown'` is either side; a dynamic fallback keeps it unknown.
  if (ts.isBinaryExpression(e) && [ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.BarBarToken].includes(e.operatorToken.kind)) {
    return all([resolve(e.left, exports, depth + 1), resolve(e.right, exports, depth + 1)]);
  }
  // `PRESETS.find(p => p.id === id)` is one of the list's elements.
  if (ts.isCallExpression(e) && ts.isPropertyAccessExpression(e.expression) && e.expression.name.text === 'find') {
    const lists = resolve(e.expression.expression, exports, depth + 1);
    if (!lists || !lists.every(ts.isArrayLiteralExpression)) return null;
    return all(lists.flatMap((list) => [...(list as ts.ArrayLiteralExpression).elements].map((item) => resolve(item, exports, depth + 1))));
  }
  if (ts.isIdentifier(e)) {
    const bound = binding(e.text, e, exports, depth);
    return bound && all(bound.map((value) => resolve(value, exports, depth + 1)));
  }
  if (ts.isPropertyAccessExpression(e) || ts.isElementAccessExpression(e)) {
    const targets = resolve(e.expression, exports, depth + 1);
    if (!targets) return null;
    const key = ts.isPropertyAccessExpression(e) ? e.name.text
      : ts.isStringLiteral(e.argumentExpression) || ts.isNumericLiteral(e.argumentExpression) ? e.argumentExpression.text : null;
    return all(targets.map((target) => {
      if (ts.isObjectLiteralExpression(target)) {
        const values = member(target, key, exports, depth + 1);
        return values && all(values.map((value) => resolve(value, exports, depth + 1)));
      }
      // `LIST[i]` is any element; `LIST.length` and the like are not labels.
      if (ts.isArrayLiteralExpression(target) && ts.isElementAccessExpression(e) && key === null) {
        return all(target.elements.map((element) => resolve(element, exports, depth + 1)));
      }
      return null;
    }));
  }
  return null;
}

/**
 * The strings an argument can be, when every branch of it is a literal; null
 * when any is not. Follows constants and list items, so `ui(STAGE_LABELS[stage])`,
 * `ui({ saved: 'Saved', … }[status])` and `TABS.map(tab => ui(tab.label))` are
 * checked value by value instead of being written off as unreadable.
 */
function literalChoices(e: ts.Expression, exports: Exports): string[] | null {
  const values = resolve(e, exports);
  if (!values || !values.every((v) => ts.isStringLiteral(v) || ts.isNoSubstitutionTemplateLiteral(v))) return null;
  return values.map((v) => (v as ts.StringLiteral).text);
}

function parse(file: string): ts.SourceFile {
  return ts.createSourceFile(
    file,
    readFileSync(file, 'utf8'),
    ts.ScriptTarget.Latest,
    true,
    file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
}

function inventory(): Inventory {
  const catalog = new Set(Object.keys(UI_MESSAGES));
  const result: Inventory = { missing: new Map(), literal: 0, dynamic: [] };
  const files = sourceFiles(SRC);
  const parsed = new Map(files.map((file) => [file, parse(file)]));
  const exports: Exports = new Map();
  for (const sf of parsed.values()) {
    for (const statement of sf.statements) {
      if (!ts.isVariableStatement(statement) || !(statement.declarationList.flags & ts.NodeFlags.Const)
        || !statement.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)) continue;
      for (const declaration of statement.declarationList.declarations) {
        if (!ts.isIdentifier(declaration.name) || !declaration.initializer) continue;
        const name = declaration.name.text;
        exports.set(name, exports.has(name) ? null : declaration.initializer);
      }
    }
  }
  for (const file of files) {
    const rel = relative(SRC, file);
    const sf = parsed.get(file)!;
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
        const choices = arg ? literalChoices(arg, exports) : null;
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
 * New clinic screens took it to 112; following constants, label maps and list
 * items brought it to 73, and found 16 labels (export formats, visit presets,
 * the note-style preview caption) that had been English in every language.
 * What remains is mostly error and status strings held in state, some of them
 * server messages, labels chosen by helper functions, and the translator
 * wrappers themselves.
 */
// Four new dynamic sites in TaskLifecycleControls reuse the already-tested
// lifecycle vocabulary: submitIssue, lifecycleErrorMessage, CONFIRMATION and
// ACTION_LABELS. catalogSources() and followUpLifecycle.test.ts hold those
// maps against all six locales; TasksView.test.tsx exercises their decisions.
// No clinical record text is sent to the translator by these controls.
// +1 (74): ChartQuestionPanel now translates the server's fixed scope sentence
// under an answer, which it rendered raw; the sentence is catalogued.
// +4 (78): the clinic-action panels from #226. ReferralExceptionPanel,
// ClinicFormPacks and DocumentActionsPanel show the workflow client's error,
// as every connected-workflow panel does: one of its two catalogued fallbacks
// or a server message, most of which have no catalog entry yet.
// DocumentActionsPanel's status notice is one of four literals in that file,
// each catalogued in clinicActionMessages.ts.
const DYNAMIC_ALLOWANCE = 78;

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
