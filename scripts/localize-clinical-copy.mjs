import fs from 'node:fs';
import ts from 'typescript';

// Bounded mechanical migration: only catalogued presentation literals inside
// these components. Never changes persistence values, chart data, comparisons,
// prompts or arbitrary string literals. Run audit-ui-copy separately afterwards.
const catalogFiles = ['uiMessages', 'workflowMessages', 'authMessages', 'clinicalMessages'];
const known = new Set();
for (const file of catalogFiles) {
  const source = ts.createSourceFile(file, fs.readFileSync(`src/lib/${file}.ts`, 'utf8'), ts.ScriptTarget.Latest, true);
  const visit = node => { if (ts.isPropertyAssignment(node) && ts.isStringLiteral(node.name)) known.add(node.name.text); ts.forEachChild(node, visit); };
  visit(source);
}
const targets = ['VoiceNoteGenerator', 'NoteDetailView', 'PatientsListView', 'DailyScheduleView', 'PatientDetailView', 'CheckInDialog', 'BookAppointmentDialog', 'NotesListView'];
for (const name of targets) {
  const file = `src/components/medical/${name}.tsx`;
  let text = fs.readFileSync(file, 'utf8');
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const component = source.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === name);
  if (!component?.body) throw new Error(`Missing component ${name}`);
  const edits = new Map();
  const add = (node, value) => edits.set(node.getStart(source), { end: node.end, value });
  const wrap = node => { if (ts.isStringLiteral(node) && known.has(node.text)) add(node, `ui(${JSON.stringify(node.text)})`); };
  const presentation = node => {
    if (ts.isStringLiteral(node)) wrap(node);
    else if (ts.isConditionalExpression(node)) { presentation(node.whenTrue); presentation(node.whenFalse); }
    else if (ts.isParenthesizedExpression(node)) presentation(node.expression);
  };
  const visit = node => {
    if (ts.isJsxText(node)) {
      const key = node.text.replace(/\s+/g, ' ').trim().replaceAll('&apos;', "'").replaceAll('&amp;', '&');
      if (known.has(key)) {
        // Preserve inline spaces, but discard indentation-only line breaks.
        const before = /^ +\S/.test(node.text) ? ' ' : '';
        const after = /\S +$/.test(node.text) ? ' ' : '';
        edits.set(node.pos, { end: node.end, value: `${before}{ui(${JSON.stringify(key)})}${after}` });
      }
    }
    if (ts.isJsxAttribute(node) && ['aria-label', 'placeholder', 'title', 'label', 'description'].includes(node.name.getText(source)) && node.initializer && ts.isStringLiteral(node.initializer) && known.has(node.initializer.text)) add(node.initializer, `{ui(${JSON.stringify(node.initializer.text)})}`);
    if (ts.isJsxExpression(node) && node.expression) presentation(node.expression);
    if (ts.isPropertyAssignment(node) && ['title', 'description'].includes(node.name.getText(source))) presentation(node.initializer);
    if (ts.isCallExpression(node) && /^toast\.(success|error|info|warning)$/.test(node.expression.getText(source)) && node.arguments[0]) presentation(node.arguments[0]);
    ts.forEachChild(node, visit);
  };
  visit(component.body);
  if (!text.includes('const ui = useUiTranslation()')) {
    edits.set(component.body.getStart(source) + 1, { end: component.body.getStart(source) + 1, value: '\n  const ui = useUiTranslation();' });
    edits.set(0, { end: 0, value: "import { useUiTranslation } from '@/hooks/useUiTranslation';\n" });
  }
  for (const [start, edit] of [...edits].sort(([a], [b]) => b - a)) text = text.slice(0, start) + edit.value + text.slice(edit.end);
  if (edits.size) fs.writeFileSync(file, text);
  console.log(`${name}: ${edits.size} presentation changes`);
}
