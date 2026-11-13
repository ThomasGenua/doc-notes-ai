// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { NoteSignBar } from './NoteSignBar';
import { PRODUCT_CLARITY_MESSAGES } from '@/lib/productClarityMessages';

vi.mock('@/hooks/useUiTranslation', () => ({ useUiTranslation: () => (text: string) => text }));
afterEach(cleanup);

it('explains save versus sign without changing either action', () => {
  const onSave = vi.fn(), onSign = vi.fn();
  render(<NoteSignBar patientName="Synthetic patient" blanks={0} wordCount={12} onSave={onSave} onSign={onSign} onGoToBlank={vi.fn()} />);
  expect(screen.getByText('Save keeps an unsigned draft. Signing locks the note; it does not file it in your EMR.')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  expect(onSave).toHaveBeenCalledOnce();
  expect(onSign).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Review & sign' }));
  expect(onSign).toHaveBeenCalledOnce();
});

it('provides all six supported translations for the workflow explanations', () => {
  for (const [english, translations] of Object.entries(PRODUCT_CLARITY_MESSAGES)) {
    expect(translations).toHaveLength(6);
    for (const translation of translations) {
      expect(translation.trim().length).toBeGreaterThan(0);
      expect(translation).not.toBe(english);
    }
  }
});
