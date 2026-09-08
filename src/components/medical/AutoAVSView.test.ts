import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

/**
 * Source-level check, same reasoning as BatchPrintView.test.ts. avsContent is
 * assembled from patient/note/lab fields — including lab test names, which
 * can arrive via inbound HL7 with no character restriction
 * (server/src/interop/routes.ts) — and is written into a same-origin
 * document.write popup.
 */
describe('AutoAVSView — printed HTML', () => {
  it('imports escapeHtml and escapes avsContent before writing it', () => {
    const src = readFileSync(new URL('./AutoAVSView.tsx', import.meta.url), 'utf8');
    expect(src).toMatch(/import\s*\{\s*escapeHtml\s*\}\s*from\s*["']@\/lib\/htmlEscape["']/);

    const handlePrint = src.match(/const handlePrint = \(\) => \{[\s\S]*?\n {2}\};/);
    expect(handlePrint, 'handlePrint has moved or been reworded').toBeTruthy();
    expect(handlePrint![0]).toMatch(/escapeHtml\(avsContent\)/);
  });
});
