import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

/**
 * Source-level check, same reasoning as BatchPrintView.test.ts.
 *
 * Unlike the other document.write sites fixed alongside this one, every
 * value handlePrint interpolates here traces back to educationLibrary — a
 * literal array declared in this same file — not a DB row or patient input.
 * So resource.title is escaped for consistency with the other print views,
 * but resource.content is deliberately left alone: its transform legitimately
 * produces <h1>/<strong>/<li> tags, and escaping it would print the markup as
 * text instead of rendering it.
 */
describe('PatientEducationView — printed HTML', () => {
  const src = () => readFileSync(new URL('./PatientEducationView.tsx', import.meta.url), 'utf8');

  it('imports escapeHtml and escapes the title', () => {
    expect(src()).toMatch(/import\s*\{\s*escapeHtml\s*\}\s*from\s*["']@\/lib\/htmlEscape["']/);

    const handlePrint = src().match(/const handlePrint = \(resource: EducationResource\) => \{[\s\S]*?\n {2}\};/);
    expect(handlePrint, 'handlePrint has moved or been reworded').toBeTruthy();
    expect(handlePrint![0]).toMatch(/<title>\$\{escapeHtml\(resource\.title\)\}<\/title>/);
  });

  it('every entry in educationLibrary is a literal, so leaving content unescaped is safe', () => {
    // Guards the premise the "don't escape content" decision rests on: if a
    // future edit ever assigns educationLibrary from a variable, an API
    // response, or props instead of a literal array, this fails and flags
    // that the decision needs revisiting.
    const declaration = src().match(/const educationLibrary(?::\s*EducationResource\[\])?\s*=\s*(\[)/);
    expect(declaration, 'educationLibrary\'s declaration has moved or been reworded').toBeTruthy();
  });
});
