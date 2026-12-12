import fs from 'node:fs';
import path from 'node:path';
import { checkUsClaims } from './us-claims.mjs';
import ts from 'typescript';

// Read-only inventory of literal presentation text. Does not rewrite DOM,
// patient data, field values, language codes, persistence keys or source text.
const files = process.argv.slice(2);
// Check literal text and static concatenations, including translated copy and JSX.
function auditSource(file) {
  const source = ts.createSourceFile(file, fs.readFileSync(file,'utf8'), ts.ScriptTarget.Latest, true,
    file.endsWith('tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  function literal(node) {
    if (ts.isStringLiteralLike(node) || ts.isJsxText(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) return node.text;
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) return literal(node.left) + literal(node.right);
    return '';
  }
  function visit(node) {
    const value = literal(node);
    if (value) checkUsClaims(value, file + ':' + (1 + source.getLineAndCharacterOfPosition(node.getStart(source)).line));
    ts.forEachChild(node,visit);
  }
  visit(source);
}
function auditDirectory(dir) {
  for (const item of fs.readdirSync(dir,{withFileTypes:true})) {
    const file = path.join(dir,item.name);
    if (item.isDirectory()) { if (item.name !== '_archive') auditDirectory(file); }
    else if (/\.tsx?$/.test(file) && !/\.(?:test|spec|d)\.tsx?$/.test(file)) auditSource(file);
  }
}
if (files.length) files.forEach(auditSource); else auditDirectory('src');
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
