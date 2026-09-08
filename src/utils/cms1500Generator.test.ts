import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

/**
 * Source-level check, same reasoning as BatchPrintView.test.ts and
 * SuperbillView.test.ts. generateCMS1500Pdf's whole body is one template
 * literal written via document.write into a same-origin popup — every free
 * text field it interpolates (patient/insurance/provider free text, and
 * diagnosis/procedure code+description, which round-trip through a JSONB
 * column) must route through escapeHtml.
 */
describe('generateCMS1500Pdf — printed HTML', () => {
  it('imports escapeHtml', () => {
    const src = readFileSync(new URL('./cms1500Generator.ts', import.meta.url), 'utf8');
    expect(src).toMatch(/import\s*\{\s*escapeHtml\s*\}\s*from\s*["']@\/lib\/htmlEscape["']/);
  });

  it('escapes patient, insurance and provider free text', () => {
    const src = readFileSync(new URL('./cms1500Generator.ts', import.meta.url), 'utf8');

    for (const expr of [
      'escapeHtml(patientName)',
      'escapeHtml(insurance?.memberId || \'\')',
      'escapeHtml(insurance?.groupNumber || \'\')',
      'escapeHtml(insurance?.payerName || \'\')',
      'escapeHtml(patient.lastName)',
      'escapeHtml(patient?.address || \'\')',
      'escapeHtml(patient?.phone || \'\')',
      'escapeHtml(provider?.practiceName || \'\')',
      'escapeHtml(provider?.name || \'\')',
      'escapeHtml(provider?.npi || \'\')',
      'escapeHtml(provider?.taxId || \'\')',
    ]) {
      expect(src, `expected ${expr} in the template`).toContain(expr);
    }
  });

  it('escapes diagnosis and procedure code/description', () => {
    const src = readFileSync(new URL('./cms1500Generator.ts', import.meta.url), 'utf8');
    expect(src).toMatch(/escapeHtml\(dx\.code\)/);
    expect(src).toMatch(/escapeHtml\(dx\.description\.substring\(0, 30\)\)/);
    expect(src).toMatch(/escapeHtml\(proc\.code\)/);
    expect(src).toMatch(/escapeHtml\(proc\.description\.substring\(0, 25\)\)/);
  });
});
