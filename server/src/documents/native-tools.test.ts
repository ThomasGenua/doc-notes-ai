import { it } from 'node:test';
import assert from 'node:assert/strict';
import { checkDocumentTools } from './native-tools.js';

it('checks every required parser and the requested OCR language packs', async () => {
  const checks = await checkDocumentTools(['en', 'fr'], async tool => tool === 'tesseract' ? 'List of available languages:\neng\nfra\n' : '');
  assert.deepEqual(checks.map(check => check.tool), ['pdfinfo', 'pdftotext', 'pdftoppm', 'tesseract']);
  assert.ok(checks.every(check => check.ready));
});
it('reports missing tools/languages without exposing native messages', async () => {
  const checks = await checkDocumentTools(['en', 'fr'], async tool => {
    if (tool === 'pdftotext') throw new Error('SYNTHETIC PRIVATE PATH');
    return 'eng';
  });
  assert.equal(checks.find(check => check.tool === 'pdftotext')?.ready, false);
  assert.deepEqual(checks.find(check => check.tool === 'tesseract')?.missingLanguages, ['fr']);
  assert.ok(!JSON.stringify(checks).includes('PRIVATE'));
});
