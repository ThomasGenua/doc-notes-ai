import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

/**
 * Source-level check, same reasoning as BatchPrintView.test.ts. Three
 * functions here write to a same-origin document.write popup: printLabResults
 * (lab fields, some HL7-inbound), generatePrescriptionPrintHTML/printPrescription
 * (prescription free text — no live caller today, but exported and operating
 * on real clinical data), and printContent (the generic title wrapper).
 */
describe('printUtils — printed HTML', () => {
  const src = () => readFileSync(new URL('./printUtils.ts', import.meta.url), 'utf8');

  it('imports escapeHtml', () => {
    expect(src()).toMatch(/import\s*\{\s*escapeHtml\s*\}\s*from\s*["']@\/lib\/htmlEscape["']/);
  });

  it('escapes lab result fields in printLabResults', () => {
    const tableRows = src().match(/const tableRows = labs\.map\(lab => `[\s\S]*?`\)\.join\(''\);/);
    expect(tableRows, 'printLabResults\' row template has moved or been reworded').toBeTruthy();
    const body = tableRows![0];
    expect(body).toMatch(/escapeHtml\(lab\.patientName\)/);
    expect(body).toMatch(/escapeHtml\(lab\.testName\)/);
    expect(body).toMatch(/escapeHtml\(lab\.testCategory \|\| '-'\)/);
    expect(body).toMatch(/escapeHtml\(lab\.unit \|\| ''\)/);
    expect(body).toMatch(/escapeHtml\(lab\.referenceRange \|\| '-'\)/);
  });

  it('escapes prescription fields in generatePrescriptionPrintHTML', () => {
    const fn = src().match(/export function generatePrescriptionPrintHTML[\s\S]*?\n\}/);
    expect(fn, 'generatePrescriptionPrintHTML has moved or been reworded').toBeTruthy();
    const body = fn![0];
    expect(body).toMatch(/escapeHtml\(rx\.patientName\)/);
    expect(body).toMatch(/escapeHtml\(rx\.medicationName\)/);
    expect(body).toMatch(/escapeHtml\(rx\.frequency\)/);
    expect(body).toMatch(/escapeHtml\(rx\.instructions\)/);
    expect(body).toMatch(/escapeHtml\(w\)/);
    expect(body).toMatch(/escapeHtml\(physicianName\)/);
  });

  it('escapes the title in printContent', () => {
    const fn = src().match(/export function printContent[\s\S]*?\n\}/);
    expect(fn, 'printContent has moved or been reworded').toBeTruthy();
    expect(fn![0]).toMatch(/escapeHtml\(title\)/);
  });
});
