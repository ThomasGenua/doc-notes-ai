import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

/**
 * Source-level check, same reasoning as BatchPrintView.test.ts.
 * generateStatementHTML's whole body is one template literal written into a
 * same-origin document.write popup by printStatement.
 */
describe('generateStatementHTML — printed HTML', () => {
  const src = () => readFileSync(new URL('./statementGenerator.ts', import.meta.url), 'utf8');

  it('imports escapeHtml', () => {
    expect(src()).toMatch(/import\s*\{\s*escapeHtml\s*\}\s*from\s*["']@\/lib\/htmlEscape["']/);
  });

  it('escapes patient and practice free text, and statement line fields', () => {
    const fn = src().match(/export function generateStatementHTML[\s\S]*?\n\}/);
    expect(fn, 'generateStatementHTML has moved or been reworded').toBeTruthy();
    const body = fn![0];

    expect(body).toMatch(/escapeHtml\(statement\.patient\.name\)/);
    expect(body).toMatch(/escapeHtml\(statement\.patient\.address\)/);
    expect(body).toMatch(/escapeHtml\(statement\.patient\.phone\)/);
    expect(body).toMatch(/escapeHtml\(statement\.patient\.accountNumber\)/);
    expect(body).toMatch(/escapeHtml\(statement\.practice\.name\)/);
    expect(body).toMatch(/escapeHtml\(statement\.practice\.address\)/);
    expect(body).toMatch(/escapeHtml\(statement\.practice\.phone\)/);
    expect(body).toMatch(/escapeHtml\(line\.description\)/);
    expect(body).toMatch(/escapeHtml\(line\.cptCode \|\| '-'\)/);
    expect(body).toMatch(/escapeHtml\(statement\.paymentInstructions\)/);
  });
});
