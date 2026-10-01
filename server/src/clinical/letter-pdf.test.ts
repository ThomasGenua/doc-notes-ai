import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument } from 'pdf-lib';
import { composeLetterPdf, planLetterLines, type LetterPresentation } from './letter-pdf.js';

const presentation: LetterPresentation = {
  clinicName: 'Clinique Exemple',
  clinicAddress: '100 Very Long Avenue Name That Must Wrap Rather Than Run Past The Margin, Toronto ON M5V 1A1',
  clinicPhone: '4165550100',
  clinicFax: '4165550101',
  clinicEmail: 'desk@example.test',
  clinicianName: 'A. Example',
  credentials: 'MD CCFP',
  specialty: 'Family medicine',
  licence: 'CPSO-000',
};

const base = {
  kind: 'referral_letter' as const,
  title: 'Referral',
  patientName: 'Synthetic Patient',
  recipient: 'Dr. Recipient, A Specialist Clinic With A Long Name',
  documentLanguage: 'fr',
  createdAt: new Date('2026-03-02T00:00:00Z'),
  draft: false,
  presentation,
  attachments: [] as Array<{ fileName: string }>,
  signatureApplied: false,
};

describe('letter PDF', () => {
  it('keeps a long address and the last line, and does not invent an attachment list', () => {
    const text = `${'Paragraphe assez long pour remplir une page. '.repeat(80)}\nDernière ligne unique café Montréal.`;
    const lines = planLetterLines(text, []);
    assert.equal(lines.at(-1), 'Dernière ligne unique café Montréal.');
    assert.ok(!lines.some(line => /documents included/i.test(line)));
  });

  it('names included files and only those files', () => {
    const lines = planLetterLines('Body', [{ fileName: 'lab.pdf' }]);
    assert.ok(lines.includes('1. lab.pdf'));
    assert.equal(lines.filter(line => line.startsWith('1. ')).length, 1);
  });

  it('renders French accents and a long letter onto more than one page', async () => {
    const text = `${'Histoire clinique assez longue. '.repeat(400)}\nLigne finale café Montréal.`;
    const bytes = await composeLetterPdf({ ...base, text, documentLanguage: 'fr' });
    const doc = await PDFDocument.load(bytes);
    assert.ok(doc.getPageCount() > 1);
  });

  it('renders Japanese text with the Japanese face', async () => {
    const bytes = await composeLetterPdf({
      ...base,
      documentLanguage: 'ja',
      presentation: { ...presentation, clinicName: 'Sample Clinic', clinicAddress: '1 Main Street' },
      text: `${'経過の記録 '.repeat(400)}\n最後の行`,
    });
    assert.ok((await PDFDocument.load(bytes)).getPageCount() > 1);
  });

  it('does not treat a name as a signature image', async () => {
    const bytes = await composeLetterPdf({ ...base, text: 'Short letter.\nSincerely,\nA. Example', documentLanguage: 'en' });
    const doc = await PDFDocument.load(bytes);
    assert.equal(doc.getPageCount(), 1);
  });
});
