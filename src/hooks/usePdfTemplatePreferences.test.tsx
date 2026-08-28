// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { CLINICAL_PDF_TEMPLATES } from '@/utils/pdfGenerator';

const maybeSingle = vi.fn();
const update = vi.fn();

vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle }) }),
      update: (row: unknown) => ({ eq: () => update(row) }),
    }),
  },
}));

const USER = { id: 'phys-1' };
vi.mock('./useAuth', () => ({ useAuth: () => ({ user: USER }) }));

const {
  usePdfTemplatePreferences,
  DEFAULT_PDF_TEMPLATE,
  LEGACY_DEFAULT_PDF_TEMPLATE_KEY,
  LEGACY_FAVORITE_PDF_TEMPLATES_KEY,
  parseFavoritePdfTemplates,
} = await import('./usePdfTemplatePreferences');

beforeEach(() => {
  localStorage.clear();
  maybeSingle.mockReset();
  update.mockReset();
  update.mockResolvedValue({ error: null });
});

describe('parseFavoritePdfTemplates', () => {
  it('keeps known formats and drops the rest', () => {
    expect(
      parseFavoritePdfTemplates(['soap-note', 'not-a-format', 3, 'referral-letter']),
    ).toEqual(['soap-note', 'referral-letter']);
  });

  it('returns nothing for a non-array', () => {
    expect(parseFavoritePdfTemplates('["soap-note"]')).toEqual([]);
    expect(parseFavoritePdfTemplates(null)).toEqual([]);
  });
});

describe('the migration and the generator agree on the format ids', () => {
  it('lists every built-in template in the CHECK constraints', () => {
    // A new format in the picker that is not in the CHECK is rejected on
    // save, which looks like "could not save" with no explanation the
    // clinician can act on. The two lists have to move together.
    const sql = readFileSync(
      'supabase/migrations/20260828010000_pdf-template-preferences.sql',
      'utf8',
    );
    expect(CLINICAL_PDF_TEMPLATES.length).toBe(7);
    for (const template of CLINICAL_PDF_TEMPLATES) {
      expect(sql, `${template.id} is missing from the CHECK`).toContain(`'${template.id}'`);
    }
  });
});

describe('usePdfTemplatePreferences', () => {
  it('reads stored preferences', async () => {
    maybeSingle.mockResolvedValue({
      data: {
        default_pdf_template: 'soap-note',
        favorite_pdf_templates: ['referral-letter', 'soap-note'],
      },
    });

    const { result } = renderHook(() => usePdfTemplatePreferences());
    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(result.current.defaultTemplate).toBe('soap-note');
    expect(result.current.favorites).toEqual(['soap-note', 'referral-letter']);
  });

  it('falls back to the application default when the row is empty', async () => {
    maybeSingle.mockResolvedValue({ data: null });

    const { result } = renderHook(() => usePdfTemplatePreferences());
    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(result.current.defaultTemplate).toBe(DEFAULT_PDF_TEMPLATE);
    expect(result.current.favorites).toEqual([]);
  });

  it('imports a leftover browser copy when the profile is still the default', async () => {
    maybeSingle.mockResolvedValue({
      data: { default_pdf_template: 'clinical-summary', favorite_pdf_templates: [] },
    });
    localStorage.setItem(LEGACY_DEFAULT_PDF_TEMPLATE_KEY, 'after-visit-summary');
    localStorage.setItem(
      LEGACY_FAVORITE_PDF_TEMPLATES_KEY,
      JSON.stringify(['soap-note', 'garbage']),
    );

    const { result } = renderHook(() => usePdfTemplatePreferences());
    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(update).toHaveBeenCalledWith({
      default_pdf_template: 'after-visit-summary',
      favorite_pdf_templates: ['soap-note'],
    });
    expect(result.current.defaultTemplate).toBe('after-visit-summary');
    expect(result.current.favorites).toEqual(['soap-note']);
    expect(localStorage.getItem(LEGACY_DEFAULT_PDF_TEMPLATE_KEY)).toBeNull();
    expect(localStorage.getItem(LEGACY_FAVORITE_PDF_TEMPLATES_KEY)).toBeNull();
  });

  it('does not overwrite a profile that already has a choice', async () => {
    maybeSingle.mockResolvedValue({
      data: { default_pdf_template: 'soap-note', favorite_pdf_templates: ['referral-letter'] },
    });
    localStorage.setItem(LEGACY_DEFAULT_PDF_TEMPLATE_KEY, 'after-visit-summary');

    const { result } = renderHook(() => usePdfTemplatePreferences());
    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(update).not.toHaveBeenCalled();
    expect(result.current.defaultTemplate).toBe('soap-note');
    expect(localStorage.getItem(LEGACY_DEFAULT_PDF_TEMPLATE_KEY)).toBeNull();
  });

  it('leaves the browser copy when the import write fails', async () => {
    maybeSingle.mockResolvedValue({
      data: { default_pdf_template: 'clinical-summary', favorite_pdf_templates: [] },
    });
    update.mockResolvedValue({ error: { message: 'denied' } });
    localStorage.setItem(LEGACY_DEFAULT_PDF_TEMPLATE_KEY, 'soap-note');

    const { result } = renderHook(() => usePdfTemplatePreferences());
    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(result.current.defaultTemplate).toBe(DEFAULT_PDF_TEMPLATE);
    expect(localStorage.getItem(LEGACY_DEFAULT_PDF_TEMPLATE_KEY)).toBe('soap-note');
  });

  it('writes only the preference being changed', async () => {
    maybeSingle.mockResolvedValue({
      data: { default_pdf_template: 'clinical-summary', favorite_pdf_templates: ['soap-note'] },
    });
    const { result } = renderHook(() => usePdfTemplatePreferences());
    await waitFor(() => expect(result.current.loading).toBe(false));

    await act(async () => {
      await result.current.save({ defaultTemplate: 'medication-plan' });
    });

    expect(update).toHaveBeenCalledWith({ default_pdf_template: 'medication-plan' });
    expect(result.current.defaultTemplate).toBe('medication-plan');
    expect(result.current.favorites).toEqual(['soap-note']);
  });

  it('does not report a value as saved when the write failed', async () => {
    maybeSingle.mockResolvedValue({
      data: { default_pdf_template: 'clinical-summary', favorite_pdf_templates: [] },
    });
    update.mockResolvedValue({ error: { message: 'denied' } });

    const { result } = renderHook(() => usePdfTemplatePreferences());
    await waitFor(() => expect(result.current.loading).toBe(false));

    let outcome: { error: unknown } | undefined;
    await act(async () => {
      outcome = await result.current.save({ defaultTemplate: 'soap-note' });
    });

    expect(outcome!.error).toBeTruthy();
    expect(result.current.defaultTemplate).toBe(DEFAULT_PDF_TEMPLATE);
  });
});
