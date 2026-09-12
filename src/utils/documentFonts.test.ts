import { it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createClinicalNotePdf } from './pdfGenerator';
import { documentFontFor, type DocumentFont } from './documentFonts';
import { UI_LANGUAGES } from '@/lib/uiLanguage';
import type { PatientNote } from '@/types/medical';

const load = async (kind: DocumentFont) => readFileSync('public/fonts/ClinicalDocument' + kind + '-Regular.ttf').toString('base64');
const note = { id: 'synthetic', patientId: 'synthetic', patientName: 'Fictional Élodie', chiefComplaint: 'Synthetic review', notes: 'Original text is unchanged: 5 mg. No chest pain.', createdAt: new Date('2026-09-12T12:00:00Z'), updatedAt: new Date('2026-09-12T12:00:00Z') } as PatientNote;
it('loads only the required font and detects mixed Japanese/Chinese clinical text', () => {
  expect(documentFontFor('en', '日本語')).toBe('SC');
  expect(documentFontFor('en', 'かな')).toBe('JP');
  expect(documentFontFor('ja', 'English')).toBe('JP');
  expect(documentFontFor('fr', 'Élodie')).toBe('Latin');
});
it('bundled fonts match their provenance manifest', () => {
  const manifest = JSON.parse(readFileSync('public/fonts/manifest.json', 'utf8')) as Array<{ file: string; sha256: string }>;
  expect(manifest).toHaveLength(3);
  for (const font of manifest) expect(createHash('sha256').update(readFileSync('public/fonts/' + font.file)).digest('hex')).toBe(font.sha256);
});
for (const language of UI_LANGUAGES) {
  it('creates a paginated Unicode document for ' + language.code, async () => {
    const text = language.code === 'ja' ? '患者は胸痛を否定。用量5 mg。2週間後に確認。' : language.code === 'zh-Hans' ? '患者否认胸痛。剂量5毫克。2周后复诊。' : note.notes;
    const { doc, record } = await createClinicalNotePdf({ note: { ...note, notes: Array(75).fill(text).join('\n') }, documentLanguage: language.code }, load);
    expect(doc.getNumberOfPages()).toBeGreaterThan(1);
    expect(doc.output('arraybuffer').byteLength).toBeGreaterThan(5000);
    expect(record.fileName).toContain('Élodie');
  });
}
it('refuses unsupported supplementary characters instead of silently dropping them', async () => {
  await expect(createClinicalNotePdf({ note: { ...note, notes: 'Unsupported 🩺' } }, load)).rejects.toThrow('Some characters are not supported');
});
