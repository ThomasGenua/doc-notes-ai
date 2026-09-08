import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

/**
 * A source-level check rather than a rendered one. BatchPrintView fetches
 * from Supabase, renders a selection table and a Select — rendering it just
 * to click Print would mean rebuilding most of that mock surface for a
 * property that does not depend on any of it.
 *
 * What matters is narrow and structural: the row values BatchPrintView
 * writes into a same-origin popup via document.write must not reach that
 * string unescaped. Every value comes from Object.entries(doc) — one of
 * "notes" | "prescriptions" | "lab_results" | "referrals" fetched straight
 * from the database, and for lab_results in particular, a field that can be
 * set by an inbound HL7 message (server/src/interop/routes.ts) with no
 * character restriction.
 */
describe('BatchPrintView — printed HTML', () => {
  it('escapes every row value before writing it into the print document', () => {
    const src = readFileSync(new URL('./BatchPrintView.tsx', import.meta.url), 'utf8');

    assert_imports_escapeHtml(src);

    const loop = src.match(/Object\.entries\(doc\)\.forEach\(\(\[k, v\]\) => \{[\s\S]*?\}\);/);
    expect(loop, 'the row-rendering loop has moved or been reworded').toBeTruthy();
    expect(loop![0]).toMatch(/escapeHtml\(v\)/);
  });
});

function assert_imports_escapeHtml(src: string) {
  expect(src).toMatch(/import\s*\{\s*escapeHtml\s*\}\s*from\s*["']@\/lib\/htmlEscape["']/);
}
