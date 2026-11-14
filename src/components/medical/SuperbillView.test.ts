import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

/**
 * Source-level check, same reasoning as BatchPrintView.test.ts: rendering
 * this view to click Print would mean rebuilding its Supabase fetch surface
 * for a property that doesn't depend on any of it. What matters is narrow —
 * the values handlePrint writes into a same-origin document.write popup must
 * route through escapeHtml before they get there.
 *
 * diagnosisCodes/procedureCodes round-trip through a JSONB column rather
 * than being re-validated against this file's own dropdown options at
 * render time, so they're treated as attacker-controlled the same as
 * patientName.
 */
describe('SuperbillView — printed HTML', () => {
  it('imports escapeHtml', () => {
    const src = readFileSync(new URL('./SuperbillView.tsx', import.meta.url), 'utf8');
    expect(src).toMatch(/import\s*\{\s*escapeHtml\s*\}\s*from\s*["']@\/lib\/htmlEscape["']/);
  });

  it('escapes patientName, diagnosis codes and procedure codes before writing them', () => {
    const src = readFileSync(new URL('./SuperbillView.tsx', import.meta.url), 'utf8');
    const handlePrint = src.match(/const handlePrint = \(superbill: Superbill\) => \{[\s\S]*?\n {2}\};/);
    expect(handlePrint, 'handlePrint has moved or been reworded').toBeTruthy();
    const body = handlePrint![0];

    expect(body).toMatch(/escapeHtml\(superbill\.patientName\)/);
    expect(body).toMatch(/escapeHtml\(d\.code\)/);
    expect(body).toMatch(/escapeHtml\(d\.description\)/);
    expect(body).toMatch(/escapeHtml\(p\.code\)/);
    expect(body).toMatch(/escapeHtml\(p\.description\)/);
  });
});
