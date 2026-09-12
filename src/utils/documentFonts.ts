import type { jsPDF } from 'jspdf';
import type { Language } from '@/lib/uiLanguage';

export type DocumentFont = 'Latin' | 'SC' | 'JP';
export const documentFontFor = (language: Language, content: string): DocumentFont => {
  if (language === 'ja' || /[\u3040-\u30ff]/u.test(content)) return 'JP';
  if (language === 'zh-Hans' || /[\u3400-\u9fff\uf900-\ufaff]/u.test(content)) return 'SC';
  return 'Latin';
};
const cache = new Map<DocumentFont, Promise<string>>();
export function loadDocumentFont(kind: DocumentFont): Promise<string> {
  if (!cache.has(kind)) {
    const pending = (async () => {
      const base = import.meta.env?.BASE_URL ?? '/';
      const response = await fetch(base + 'fonts/ClinicalDocument' + kind + '-Regular.ttf', { credentials: 'omit' });
      if (!response.ok) throw new Error('PDF font could not be loaded. No document was downloaded.');
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (bytes.length < 1000 || bytes[0] !== 0 || bytes[1] !== 1) throw new Error('PDF font could not be loaded. No document was downloaded.');
      let binary = '';
      for (let offset = 0; offset < bytes.length; offset += 16384) binary += String.fromCharCode(...bytes.subarray(offset, offset + 16384));
      return btoa(binary);
    })().catch(() => { cache.delete(kind); throw new Error('PDF font could not be loaded. No document was downloaded.'); });
    cache.set(kind, pending);
  }
  return cache.get(kind)!;
}

export function registerDocumentFont(doc: jsPDF, base64: string): void {
  doc.addFileToVFS('clinical.ttf', base64);
  doc.addFont('clinical.ttf', 'ClinicalDocument', 'normal');
  doc.setFont('ClinicalDocument', 'normal');
  const metadata = doc.getFont().metadata as { characterToGlyph?: (code: number) => number };
  if (typeof metadata.characterToGlyph !== 'function') throw new Error('PDF font could not be loaded. No document was downloaded.');
}

export function assertDocumentGlyphs(doc: jsPDF, text: string): void {
  const metadata = doc.getFont().metadata as { characterToGlyph?: (code: number) => number };
  for (const char of new Set(text)) {
    const code = char.codePointAt(0)!;
    if (/\s/u.test(char)) continue;
    // jsPDF uses UTF-16 code units. Never silently lose supplementary glyphs.
    if (code > 0xffff || !metadata.characterToGlyph?.(code)) throw new Error('Some characters are not supported by this PDF font. No document was downloaded.');
  }
}
