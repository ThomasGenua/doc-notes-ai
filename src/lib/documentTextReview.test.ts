import { describe, it, expect } from 'vitest';
import { canApproveDocument, editableDocumentPages } from './documentTextReview';

describe('document review approval', () => {
  it('never starts an OCR or embedded page as clinician reviewed', () => {
    const pages = editableDocumentPages([{ page: 1, method: 'ocr', text: 'No fever. Test tablet 5 mg.' }]);
    expect(pages[0]).toEqual({ page: 1, text: 'No fever. Test tablet 5 mg.', included: true, reviewed: false });
    expect(canApproveDocument(pages)).toBe(false);
    expect(canApproveDocument([{ ...pages[0], reviewed: true }])).toBe(true);
  });
  it('restores saved corrections and requires every page to be checked, even excluded ones', () => {
    const pages = editableDocumentPages([
      { page: 1, method: 'ocr', text: 'raw', reviewedText: 'Corrected', included: true, reviewed: true },
      { page: 2, method: 'embedded', text: '', included: false },
    ]);
    expect(pages[0].text).toBe('Corrected');
    expect(canApproveDocument(pages)).toBe(false);
    expect(canApproveDocument([pages[0], { ...pages[1], reviewed: true }])).toBe(true);
    expect(canApproveDocument([{ ...pages[0], text: '', reviewed: true }])).toBe(false);
    expect(canApproveDocument([{ ...pages[0], text: 'x'.repeat(12001) }])).toBe(false);
  });
});
