import { describe, expect, it } from 'vitest';
import ts from 'typescript';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { VIEW_READINESS } from './viewReadiness';
import { UI_MESSAGES } from './uiMessages';

/**
 * The screens the pilot ships must ask for every visible string through the
 * interface catalog.
 *
 * Whether a screen is "in the pilot" is read from viewReadiness.ts, so a
 * screen promoted to the pilot surface is held to this on the same commit.
 * The catalog-coverage test next door checks that everything asked for
 * exists in six languages; this checks that the pilot asks at all — a JSX
 * text node written straight into the tree renders English in every
 * language and no test that mounts the component can tell.
 *
 * What counts as visible: JSX text with letters in it, a literal that a JSX
 * expression renders (either branch of `{cond ? 'A' : 'B'}`), string values
 * of the attributes a browser or screen reader shows (placeholder, title, alt,
 * aria-label, aria-description), the message argument of a toast, and a
 * string literal assigned to a `label`, `title`, `description`, `text`,
 * `heading`, `message` or `subtitle` property — the dashboard's stat tiles
 * and quick actions were built that way and rendered `{stat.title}` raw,
 * which the first three rules could not see. Clinical content never appears
 * as a literal in a component, so nothing here can mistake a patient's words
 * for interface copy.
 */

const SRC = fileURLToPath(new URL('..', import.meta.url));
const SHOWN_ATTRIBUTES = new Set(['placeholder', 'title', 'alt', 'aria-label', 'aria-description']);
/**
 * Object properties that carry copy rendered later, e.g. `{ label: 'New Note' }`.
 *
 * A literal here is flagged only when it has no catalog entry. The recommended
 * pattern — a constant map whose values are catalog source strings, passed
 * through `ui()` where they are rendered — puts literals in exactly these
 * properties, and the syntax cannot show whether `{item.label}` is wrapped
 * three hundred lines later. A literal that IS in the catalog is presumed to
 * be; one that is not is untranslated whichever way it is rendered.
 */
const LABEL_PROPERTIES = new Set(['label', 'title', 'description', 'text', 'heading', 'message', 'subtitle']);
const CATALOGUED = new Set(Object.keys(UI_MESSAGES));
/** Proper nouns that are the same in every language and must not be translated. */
// Machine values shown verbatim: the product name, a word to type, a URL
// pattern, the source site's domain, a shortcut trigger the doctor types, and
// the appointment-type codes the import file must contain exactly.
const NOT_TRANSLATED = new Set([
  'GPTDoc',
  'DELETE',
  'https://...',
  '· www.canada.ca',
  '.copd',
  'new-patient, follow-up, urgent, telehealth, annual-physical',
]);

/**
 * Rendered on the dashboard without any interaction — what a clinician sees
 * the instant the language changes, on a phone, before touching anything.
 * Dialogs opened on demand are measured separately below.
 */
const FIRST_PAINT = [
  'components/medical/OnboardingChecklist.tsx',
  'components/medical/ClinicalAlertsWidget.tsx',
  'components/medical/PrescriptionRenewalQueue.tsx',
  'components/medical/AbnormalLabsWidget.tsx',
  'components/medical/PinnedPatientsWidget.tsx',
  'components/auth/TwoFactorNudge.tsx',
  // On the note screen without interaction, above the patient's details.
  'components/medical/MedReconciliationBanner.tsx',
];

function pilotComponentFiles(): string[] {
  const names = Object.values(VIEW_READINESS)
    .filter((v) => v.status === 'pilot')
    .map((v) => v.component);
  // The shell around the screens is on every one of them, so it is held to
  // the same rule: the phone tab bar, the sidebar and the language selector.
  const shell = ['MobileClinicNav', 'Sidebar'];
  return [
    ...[...new Set([...names, ...shell])].map((name) => `${SRC}components/medical/${name}.tsx`),
    ...FIRST_PAINT.map((rel) => `${SRC}${rel}`),
  ];
}

/** Every component a pilot screen can render, by following its imports. */
function reachableComponents(roots: string[]): string[] {
  const seen = new Set<string>();
  const queue = [...roots];
  while (queue.length > 0) {
    const file = queue.shift()!;
    if (seen.has(file)) continue;
    seen.add(file);
    const sf = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    // Static imports, and `lazy(() => import('./Panel'))`: the clinical
    // workflow tabs are all loaded that way, and are just as visible.
    const specifiers: string[] = [];
    const collect = (node: ts.Node) => {
      if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) specifiers.push(node.moduleSpecifier.text);
      if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword && node.arguments[0] && ts.isStringLiteral(node.arguments[0])) {
        specifiers.push(node.arguments[0].text);
      }
      ts.forEachChild(node, collect);
    };
    collect(sf);
    for (const spec of specifiers) {
      let base: string | null = null;
      if (spec.startsWith('@/components/')) base = join(SRC, spec.slice(2));
      else if (spec.startsWith('./') || spec.startsWith('../')) base = resolve(dirname(file), spec);
      // The ui/ primitives are chrome, not copy.
      if (!base || base.replace(/\\/g, '/').includes('/components/ui/')) continue;
      for (const candidate of [`${base}.tsx`, join(base, 'index.tsx')]) {
        if (existsSync(candidate)) queue.push(candidate);
      }
    }
  }
  return [...seen].filter((f) => !roots.includes(f));
}

/**
 * A label on a navigation item for a screen the pilot does not ship.
 *
 * The sidebar lists every tool the application has and filters the list by
 * viewReadiness at render, so the build a clinic receives never shows these.
 * Translating copy for a screen that is not enabled would be work nobody can
 * see; judged by the `id`/`view` the item points at, not by exempting a file.
 */
function pointsOutsidePilot(property: ts.PropertyAssignment): boolean {
  const object = property.parent;
  if (!ts.isObjectLiteralExpression(object)) return false;
  for (const sibling of object.properties) {
    if (!ts.isPropertyAssignment(sibling)) continue;
    const name = sibling.name.getText(property.getSourceFile());
    if (name !== 'id' && name !== 'view') continue;
    // `"worklist" as ViewType` — look through the assertion.
    const value = ts.isAsExpression(sibling.initializer) ? sibling.initializer.expression : sibling.initializer;
    if (!ts.isStringLiteral(value)) continue;
    const entry = (VIEW_READINESS as Record<string, { status: string } | undefined>)[value.text];
    return entry !== undefined && entry.status !== 'pilot';
  }
  return false;
}

/** The values a JSX expression can put on screen: each branch of a conditional, the right of `&&`/`||`/`??`. */
function renderedBranches(e: ts.Expression): ts.Expression[] {
  if (ts.isParenthesizedExpression(e)) return renderedBranches(e.expression);
  if (ts.isConditionalExpression(e)) return [...renderedBranches(e.whenTrue), ...renderedBranches(e.whenFalse)];
  if (
    ts.isBinaryExpression(e) &&
    [ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken].includes(
      e.operatorToken.kind,
    )
  ) {
    return renderedBranches(e.right);
  }
  return [e];
}

/** `className={a ? "x" : "y"}`: an attribute nobody reads, unlike the SHOWN_ATTRIBUTES. */
function isHiddenAttribute(node: ts.JsxExpression, sf: ts.SourceFile): boolean {
  return ts.isJsxAttribute(node.parent) && !SHOWN_ATTRIBUTES.has(node.parent.name.getText(sf));
}

function unwrappedText(file: string): string[] {
  const sf = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const found: string[] = [];
  const at = (node: ts.Node) => `:${sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1}`;
  const visit = (node: ts.Node) => {
    if (ts.isJsxText(node)) {
      const text = node.text.replace(/\s+/g, ' ').trim();
      if (/\p{L}{2,}/u.test(text) && !NOT_TRANSLATED.has(text)) found.push(`${at(node)}  ${JSON.stringify(text)}`);
    } else if (ts.isJsxAttribute(node) && node.initializer && ts.isStringLiteral(node.initializer)) {
      const name = node.name.getText(sf);
      if (SHOWN_ATTRIBUTES.has(name) && /\p{L}{2,}/u.test(node.initializer.text) && !NOT_TRANSLATED.has(node.initializer.text)) {
        found.push(`${at(node)}  ${name}=${JSON.stringify(node.initializer.text)}`);
      }
    } else if (
      ts.isPropertyAssignment(node) &&
      ts.isStringLiteral(node.initializer) &&
      LABEL_PROPERTIES.has(node.name.getText(sf)) &&
      !pointsOutsidePilot(node) &&
      // A capital letter or a space: prose, not an identifier-like value such
      // as a CSS class, a route or an icon name.
      /\p{L}{2,}/u.test(node.initializer.text) &&
      /[A-Z]|\s/.test(node.initializer.text) &&
      !NOT_TRANSLATED.has(node.initializer.text) &&
      !CATALOGUED.has(node.initializer.text)
    ) {
      found.push(`${at(node)}  ${node.name.getText(sf)}: ${JSON.stringify(node.initializer.text)}`);
    } else if (ts.isJsxExpression(node) && node.expression && !isHiddenAttribute(node, sf)) {
      // `{saving ? "Saving..." : "Save"}` renders a literal as surely as JSX
      // text does, and the first rule cannot see it: the tree holds an
      // expression, not text. Settings, the vitals form and the 2FA status
      // all rendered English this way in every language.
      for (const e of renderedBranches(node.expression)) {
        if (
          (ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e)) &&
          /\p{L}{2,}/u.test(e.text) &&
          !NOT_TRANSLATED.has(e.text)
        ) {
          found.push(`${at(e)}  {${JSON.stringify(e.text)}}`);
        }
      }
    } else if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      ts.isIdentifier(node.expression.expression) &&
      node.expression.expression.text === 'toast'
    ) {
      const arg = node.arguments[0];
      if (arg && (ts.isStringLiteral(arg) || ts.isNoSubstitutionTemplateLiteral(arg))) {
        found.push(`${at(node)}  toast.${node.expression.name.text}(${JSON.stringify(arg.text)})`);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return found;
}

describe('pilot screens and the interface catalog', () => {
  const files = pilotComponentFiles();

  it('knows which screens the pilot ships', () => {
    expect(files.length).toBeGreaterThanOrEqual(12);
  });

  for (const file of files) {
    const name = file.slice(SRC.length);
    it(`${name} asks for every visible string through ui()`, () => {
      const found = unwrappedText(file);
      expect(
        found.length,
        `${found.length} visible string(s) in ${name} bypass the catalog and render English in every language:\n  ${found.join('\n  ')}\n`,
      ).toBe(0);
    });
  }
});

/**
 * The visit-workflow panels this branch translated.
 *
 * Most are outside the pilot's dispatch today (the kiosk and the documents
 * screen are not enabled in the launch surface), but they are the schedule,
 * check-in, document intake and scribe panels the French clinical experience
 * claims. Pinning them at zero means a new English string in any of them fails
 * here rather than shipping in a French clinic.
 */
const VISIT_WORKFLOW = [
  'components/medical/ScribeAppGate.tsx',
  'components/medical/NewConsultationDialog.tsx',
  'components/medical/AppointmentsListView.tsx',
  'components/medical/AppointmentRemindersView.tsx',
  'components/medical/CheckInDialog.tsx',
  'components/medical/CheckInKioskView.tsx',
  'components/medical/DocumentsView.tsx',
  'components/medical/DocumentIntakeWorkspace.tsx',
  'components/medical/DocumentReviewInbox.tsx',
  'components/medical/VisitIntakeReview.tsx',
  'components/medical/NoteIntakeInsert.tsx',
  'components/medical/NoteReviewQueue.tsx',
  'components/medical/NoteSignBar.tsx',
];

describe('visit workflow panels', () => {
  for (const rel of VISIT_WORKFLOW) {
    it(`${rel} asks for every visible string through ui()`, () => {
      const found = unwrappedText(`${SRC}${rel}`);
      expect(
        found.length,
        `${found.length} visible string(s) in ${rel} bypass the catalog and render English in every language:\n  ${found.join('\n  ')}\n`,
      ).toBe(0);
    });
  }
});

/**
 * The dialogs and widgets opened from the pilot screens. Pinned at 320 across
 * 27 components when first measured, and now at none: a string added to any
 * of them without a catalog entry fails here. Never raise it.
 */
const REACHABLE_ALLOWANCE = 0;

describe('components reached from the pilot screens', () => {
  it('carry no more untranslated strings than when this was pinned', () => {
    const files = reachableComponents(pilotComponentFiles());
    const perFile = files
      .map((file) => ({ file: file.slice(SRC.length), count: unwrappedText(file).length }))
      .filter((f) => f.count > 0)
      .sort((a, b) => b.count - a.count);
    const total = perFile.reduce((n, f) => n + f.count, 0);
    expect(
      total,
      `${total} untranslated string(s) in ${perFile.length} component(s) reached from the pilot (allowance ${REACHABLE_ALLOWANCE}):\n  ${perFile.map((f) => `${String(f.count).padStart(4)}  ${f.file}`).join('\n  ')}\n`,
    ).toBeLessThanOrEqual(REACHABLE_ALLOWANCE);
  }, 30_000);
});
