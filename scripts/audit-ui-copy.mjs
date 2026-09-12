import fs from 'node:fs';
import ts from 'typescript';

// Read-only inventory of literal presentation text. Does not rewrite DOM,
// patient data, field values, language codes, persistence keys or source text.
const files = process.argv.slice(2);
const catalogFiles = ['uiMessages', 'workflowMessages', 'authMessages', 'clinicalMessages', 'continuationMessages', 'reviewMessages', 'emrMessages'].map(name => 'src/lib/' + name + '.ts');
const known = new Set();
for (const file of catalogFiles.filter(file => fs.existsSync(file))) {
  const source = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
  const visit = node => { if (ts.isPropertyAssignment(node) && ts.isStringLiteral(node.name)) known.add(node.name.text); ts.forEachChild(node, visit); };
  visit(source);
}
for (const file of files) {
  const source = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const found = new Set();
  const add = text => { text = text.replace(/\s+/g, ' ').trim(); if (/[A-Za-z]{3}/.test(text) && !known.has(text)) found.add(text); };
  const visit = node => {
    if (ts.isJsxText(node)) add(node.text);
    if (ts.isJsxAttribute(node) && ['aria-label', 'placeholder', 'title', 'label', 'description'].includes(node.name.getText(source)) && node.initializer && ts.isStringLiteral(node.initializer)) add(node.initializer.text);
    if (ts.isPropertyAssignment(node) && ['title', 'description'].includes(node.name.getText(source)) && ts.isStringLiteral(node.initializer)) add(node.initializer.text);
    if (ts.isCallExpression(node) && node.expression.getText(source) === 'ui' && node.arguments[0] && ts.isStringLiteral(node.arguments[0])) add(node.arguments[0].text);
    ts.forEachChild(node, visit);
  };
  visit(source);
  process.stdout.write(JSON.stringify({ file, missing: [...found], count: found.size }) + '\n');
}
