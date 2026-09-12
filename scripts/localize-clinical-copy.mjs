import fs from 'node:fs';
import ts from 'typescript';

// Bounded mechanical migration: only catalogued presentation literals inside
// these components. Never changes persistence values, chart data, comparisons,
// prompts or arbitrary string literals. Run audit-ui-copy separately afterwards.
const catalogFiles = ['uiMessages', 'workflowMessages', 'authMessages', 'clinicalMessages', 'continuationMessages', 'reviewMessages', 'emrMessages'];
const known = new Set();
for (const file of catalogFiles) {
  const source = ts.createSourceFile(file, fs.readFileSync(`src/lib/${file}.ts`, 'utf8'), ts.ScriptTarget.Latest, true);
  const visit = node => { if (ts.isPropertyAssignment(node) && ts.isStringLiteral(node.name)) known.add(node.name.text); ts.forEachChild(node, visit); };
  visit(source);
}
const targets = ['VoiceNoteGenerator', 'NoteDetailView', 'PatientsListView', 'DailyScheduleView', 'PatientDetailView', 'CheckInDialog', 'BookAppointmentDialog', 'NotesListView', 'ScribeTemplateEditor', 'NoteStyleSettings', 'NoteGroundingPanel', 'NoteRefineDialog', 'DictationSupplementDialog', 'CriticalFactsTray', 'EmrHandoffCard'];
const rephrase = new Map([
  ['The headings here are what the scribe is asked to write. Archived templates stop appearing as choices; notes already written with them are unchanged.', 'Templates define requested note headings. Archiving hides a template; existing notes remain unchanged.'],
  ['Presentation only. Whatever you choose, the note keeps every finding, dose, allergy, pertinent negative and expression of uncertainty the encounter supports — if a fact will not fit, the fact stays and the note runs long. Applies to drafts; a signed note keeps the text that was signed.', 'Style affects drafts only. Documented findings, doses, allergies, negatives and uncertainty must remain, even when a brief note runs long.'],
  ['Nothing generated yet. The sample encounter is sent to the same model that writes your notes, so this is what the setting actually does — not a mock-up.', 'Nothing generated yet. Preview uses a fictional encounter and the configured model.'],
  ['Checks every assertion in the note against what was actually said, the chart material it was generated from, and anything you dictated afterwards — and shows you the passage behind each one. Advisory: it can miss things, and it does not replace reading the note.', 'Checks note assertions against the transcript, chart sources and later dictation. Advisory only; read the note yourself.'],
  ['The note changed while the check was running, so its result was discarded rather than shown against text it never read. Check again when you are ready.', 'The note changed during the check. The result was discarded; check the current version again.'],
  ['Nothing about the note has changed, and reading it yourself is the check that counts. Anything already reviewed below is still here.', 'The note is unchanged. Review it yourself; previously reviewed findings remain below.'],
  ['The note has changed since this check ran, so what is below describes an earlier version. Check again to see the note as it stands.', 'These findings describe an earlier version. Check the current note again.'],
  ['The rest of the note is sent for context but should come back unchanged. If any of it moves, you will see which sections before you apply anything.', 'The rest of the note is sent as context. Review changes outside your selected section before applying.'],
  ['What should change? e.g. “shorten the history and add return precautions”', 'Describe the revision you want.'],
  ['e.g. “on examination there was swelling over the lateral malleolus, no bony tenderness”', 'Describe only findings or instructions you want documented.'],
  ['Pulls out allergies, medication changes, measurements, sides, timings, follow-up, safety-netting and referrals, and shows where each one ended up. Advisory — it can miss things, and it is not a check that the care was right.', 'Compare allergies, medications, measurements, laterality, timing, follow-up, safety-netting and referrals with the encounter. Advisory only; this does not validate clinical care.'],
]);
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
      const original = node.text.replace(/\s+/g, ' ').trim().replaceAll('&apos;', "'").replaceAll('&amp;', '&');
      const key = rephrase.get(original) ?? original;
      if (known.has(key)) {
        // Preserve inline spaces, but discard indentation-only line breaks.
        const before = /^ +\S/.test(node.text) ? ' ' : '';
        const after = /\S +$/.test(node.text) ? ' ' : '';
        edits.set(node.pos, { end: node.end, value: `${before}{ui(${JSON.stringify(key)})}${after}` });
      }
    }
    if (ts.isJsxAttribute(node) && ['aria-label', 'placeholder', 'title', 'label', 'description'].includes(node.name.getText(source)) && node.initializer && ts.isStringLiteral(node.initializer)) {
      const key = rephrase.get(node.initializer.text) ?? node.initializer.text;
      if (known.has(key)) add(node.initializer, `{ui(${JSON.stringify(key)})}`);
    }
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
