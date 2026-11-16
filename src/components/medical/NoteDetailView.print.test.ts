import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

/**
 * Source-level check, same reasoning as BatchPrintView.test.ts. The note's
 * patient name, chief complaint, SOAP text and the AI-generated after-visit
 * summary are written into a same-origin document.write popup via
 * printContent (src/utils/printUtils.ts), so each must be escaped first.
 */
describe('NoteDetailView — printed HTML', () => {
  const src = () => readFileSync(new URL('./NoteDetailView.tsx', import.meta.url), 'utf8');

  it('imports escapeHtml', () => {
    expect(src()).toMatch(/import\s*\{\s*escapeHtml\s*\}\s*from\s*["']@\/lib\/htmlEscape["']/);
  });

  it('escapes note fields before printing the clinical note', () => {
    const fn = src().match(/const handlePrint = \(\) => \{[\s\S]*?printContent\('Clinical Note'/);
    expect(fn, 'handlePrint has moved or been reworded').toBeTruthy();
    expect(fn![0]).toMatch(/escapeHtml\(formData\.patientName\)/);
    expect(fn![0]).toMatch(/escapeHtml\(formData\.chiefComplaint\)/);
    expect(fn![0]).toMatch(/escapeHtml\(formData\.notes\)/);
  });

  it('escapes the after-visit summary before printing it', () => {
    const fn = src().match(/const printAVS = \(\) => \{[\s\S]*?printContent\('After-Visit Summary'/);
    expect(fn, 'printAVS has moved or been reworded').toBeTruthy();
    expect(fn![0]).toMatch(/escapeHtml\(formData\.patientName\)/);
    expect(fn![0]).toMatch(/escapeHtml\(avsContent\)/);
  });
});
