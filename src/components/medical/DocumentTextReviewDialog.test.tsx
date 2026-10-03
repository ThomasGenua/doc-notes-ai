// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { DocumentReviewResponse, DocumentTextReview } from '@/lib/documentTextReview';
import { LanguageContext } from '@/lib/uiLanguageContext';
import { UI_LANGUAGES, type Language } from '@/lib/uiLanguage';
import { translatorFor } from '@/lib/uiMessages';

const request = vi.hoisted(() => vi.fn());
const signedUrl = vi.hoisted(() => vi.fn());
const pagePreview = vi.hoisted(() => vi.fn());
const createPreviewUrl = vi.hoisted(() => vi.fn());
const revokePreviewUrl = vi.hoisted(() => vi.fn());
vi.mock('@/lib/documentTextReview', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/documentTextReview')>(),
  documentTextRequest: (...args: unknown[]) => request(...args),
  documentPagePreview: (...args: unknown[]) => pagePreview(...args),
}));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: { storage: { from: () => ({ createSignedUrl: signedUrl }) } },
}));
import { DocumentTextReviewDialog } from './DocumentTextReviewDialog';

type Result = { data: DocumentReviewResponse | null; error: { message: string; status?: number } | null };
function fixture(patch: Partial<DocumentTextReview> = {}): DocumentTextReview {
  return {
    id: 'review-a', documentId: 'document-a', patientId: 'patient-a', state: 'draft', version: 3,
    pages: [
      { page: 1, method: 'ocr', text: 'No dyspnea. BP 120/80.', reviewed: false, included: true },
      { page: 2, method: 'embedded', text: 'Review on 8 October.', reviewed: false, included: true },
    ],
    language: 'en', extractionMode: 'auto', sourceHash: 'synthetic-hash', reviewedAt: null,
    updatedAt: '2026-10-02T12:00:00Z', failure: null,
    ...patch,
  };
}
const success = (review: DocumentTextReview | null, sourceChanged = false): Result => ({
  data: { review, sourceChanged, originalPath: 'patient-a/original-a.pdf' }, error: null,
});
const acknowledgement = 'I compared this page with the original, including doses, dates and negation.';
const buttonDisabled = (name: string) => (screen.getByRole('button', { name }) as HTMLButtonElement).disabled;
function mount(onReviewed = vi.fn(), language: Language = 'en') {
  const ui = translatorFor(language);
  return {
    onReviewed,
    ...render(<LanguageContext.Provider value={{ language, setLanguage: () => undefined, t: value => value, ui }}>
      <DocumentTextReviewDialog patientId="patient-a" documentId="document-a" fileName="Synthetic referral.pdf"
        filePath="unverified-caller-path.pdf" onClose={() => undefined} onReviewed={onReviewed} />
    </LanguageContext.Provider>),
  };
}
beforeEach(() => {
  request.mockReset(); signedUrl.mockReset(); pagePreview.mockReset(); createPreviewUrl.mockReset(); revokePreviewUrl.mockReset();
  createPreviewUrl.mockReturnValue('blob:synthetic-original-page');
  vi.stubGlobal('URL', Object.assign(class extends URL {}, { createObjectURL: createPreviewUrl, revokeObjectURL: revokePreviewUrl }));
  signedUrl.mockResolvedValue({ data: { signedUrl: 'https://example.test/synthetic-original.pdf' }, error: null });
  vi.spyOn(window, 'confirm').mockReturnValue(true);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('page-by-page document text review', () => {
  it('requests a chart-scoped raster of the exact original page and releases it on close', async () => {
    request.mockResolvedValue(success(fixture()));
    pagePreview.mockResolvedValue({ data: new Blob(['synthetic raster'], { type: 'image/png' }), error: null });
    const view = mount();
    await screen.findByRole('textbox', { name: 'Reviewed text for page 1' });
    fireEvent.click(screen.getAllByRole('button', { name: 'Compare with original page' })[1]);
    const image = await screen.findByRole('img', { name: 'Original document page 2' });
    expect(image.getAttribute('src')).toBe('blob:synthetic-original-page');
    expect(image.getAttribute('data-page')).toBe('2');
    expect(pagePreview).toHaveBeenCalledWith({ patientId: 'patient-a', documentId: 'document-a', reviewId: 'review-a', version: 3, page: 2 }, expect.any(AbortSignal));
    expect(document.querySelector('iframe')).toBeNull();
    expect(signedUrl).not.toHaveBeenCalled();
    view.unmount();
    expect(revokePreviewUrl).toHaveBeenCalledWith('blob:synthetic-original-page');
  });

  it('does not render an old pending preview over a newer page or after unmounting', async () => {
    request.mockResolvedValue(success(fixture()));
    let resolveOld!: (result: { data: Blob; error: null }) => void;
    pagePreview.mockReturnValueOnce(new Promise(resolve => { resolveOld = resolve; }))
      .mockResolvedValueOnce({ data: new Blob(['page two'], { type: 'image/png' }), error: null });
    const view = mount();
    await screen.findByRole('textbox', { name: 'Reviewed text for page 1' });
    const buttons = screen.getAllByRole('button', { name: 'Compare with original page' });
    fireEvent.click(buttons[0]);
    fireEvent.click(buttons[1]);
    await screen.findByRole('img', { name: 'Original document page 2' });
    expect((pagePreview.mock.calls[0][1] as AbortSignal).aborted).toBe(true);
    await act(async () => resolveOld({ data: new Blob(['page one'], { type: 'image/png' }), error: null }));
    expect(screen.queryByRole('img', { name: 'Original document page 1' })).toBeNull();
    expect(createPreviewUrl).toHaveBeenCalledTimes(1);
    let resolveLate!: (result: { data: Blob; error: null }) => void;
    pagePreview.mockReturnValueOnce(new Promise(resolve => { resolveLate = resolve; }));
    fireEvent.click(buttons[0]);
    view.unmount();
    await act(async () => resolveLate({ data: new Blob(['late page'], { type: 'image/png' }), error: null }));
    expect(createPreviewUrl).toHaveBeenCalledTimes(1);
    expect(revokePreviewUrl).toHaveBeenCalledWith('blob:synthetic-original-page');
  });

  it('keeps edits unapproved when the original page cannot be verified', async () => {
    request.mockResolvedValue(success(fixture()));
    pagePreview.mockResolvedValue({ data: null, error: { status: 409, message: 'Synthetic source change' } });
    mount();
    const text = await screen.findByRole('textbox', { name: 'Reviewed text for page 1' });
    fireEvent.change(text, { target: { value: 'My unsaved correction.' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Compare with original page' })[0]);
    await screen.findByText('The original document could not be opened.');
    expect((text as HTMLTextAreaElement).value).toBe('My unsaved correction.');
    expect(buttonDisabled('Approve reviewed text')).toBe(true);
    expect(createPreviewUrl).not.toHaveBeenCalled();
    expect(screen.queryByRole('img')).toBeNull();
  });

  it('refuses the unverified caller path when loading fails and disables original access', async () => {
    request.mockResolvedValue({ data: null, error: { message: 'Load failed', status: 500 } });
    mount();
    await screen.findByText('Document review could not be loaded. Try again.');
    expect(buttonDisabled('Open original document')).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Open original document' }));
    expect(signedUrl).not.toHaveBeenCalled();
    expect(request).toHaveBeenCalledWith('get', { patientId: 'patient-a', documentId: 'document-a' });
  });

  it('resets only the corrected page acknowledgement and blocks approval until it is checked again', async () => {
    const review = fixture();
    review.pages = review.pages.map(page => ({ ...page, reviewed: true }));
    request.mockResolvedValue(success(review));
    mount();
    const firstPage = await screen.findByRole('textbox', { name: 'Reviewed text for page 1' });
    expect(buttonDisabled('Approve reviewed text')).toBe(false);
    fireEvent.change(firstPage, { target: { value: 'No dyspnea. BP 118/78.' } });
    const acknowledgements = screen.getAllByRole('checkbox', { name: acknowledgement });
    expect(acknowledgements.map(item => item.getAttribute('aria-checked'))).toEqual(['false', 'true']);
    expect(buttonDisabled('Approve reviewed text')).toBe(true);
    fireEvent.click(acknowledgements[0]);
    expect(buttonDisabled('Approve reviewed text')).toBe(false);
  });

  it('requires each page acknowledgement, including a page excluded as a source', async () => {
    request.mockResolvedValueOnce(success(fixture())).mockResolvedValueOnce(success(fixture({ state: 'approved', version: 4 })));
    mount();
    await screen.findByRole('textbox', { name: 'Reviewed text for page 1' });
    expect(buttonDisabled('Approve reviewed text')).toBe(true);
    fireEvent.click(screen.getAllByRole('checkbox', { name: 'Include this page as a source' })[1]);
    const acknowledgements = screen.getAllByRole('checkbox', { name: acknowledgement });
    fireEvent.click(acknowledgements[0]);
    expect(buttonDisabled('Approve reviewed text')).toBe(true);
    fireEvent.click(acknowledgements[1]);
    expect(buttonDisabled('Approve reviewed text')).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Approve reviewed text' }));
    await waitFor(() => expect(request).toHaveBeenCalledWith('approve', expect.objectContaining({
      patientId: 'patient-a', documentId: 'document-a', reviewId: 'review-a', version: 3,
      pages: [
        { page: 1, text: 'No dyspnea. BP 120/80.', included: true, reviewed: true },
        { page: 2, text: 'Review on 8 October.', included: false, reviewed: true },
      ],
    })));
  });

  it.each([500, 409])('keeps corrections and their unsaved state after a %s save failure', async status => {
    request.mockResolvedValueOnce(success(fixture())).mockResolvedValueOnce({ data: null, error: { message: 'Synthetic save failure', status } });
    mount();
    const firstPage = await screen.findByRole('textbox', { name: 'Reviewed text for page 1' });
    fireEvent.change(firstPage, { target: { value: 'Corrected date 2 October. No dyspnea.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save corrections' }));
    await screen.findByRole('alert');
    expect((screen.getByRole('textbox', { name: 'Reviewed text for page 1' }) as HTMLTextAreaElement).value).toBe('Corrected date 2 October. No dyspnea.');
    expect(buttonDisabled('Save corrections')).toBe(false);
    expect(buttonDisabled('Approve reviewed text')).toBe(true);
    expect(screen.getAllByRole('checkbox', { name: acknowledgement })[0].getAttribute('aria-checked')).toBe('false');
    expect(request.mock.calls[1][1]).toMatchObject({ reviewId: 'review-a', version: 3, pages: [
      { page: 1, text: 'Corrected date 2 October. No dyspnea.', reviewed: false, included: true },
      { page: 2, text: 'Review on 8 October.', reviewed: false, included: true },
    ] });
  });

  it('ignores a delayed load after the dialog unmounts', async () => {
    let resolve!: (value: Result) => void;
    request.mockReturnValueOnce(new Promise<Result>(r => { resolve = r; }));
    const view = mount();
    view.unmount();
    await act(async () => resolve(success(fixture({ state: 'approved' }))));
    expect(view.onReviewed).not.toHaveBeenCalled();
    expect(signedUrl).not.toHaveBeenCalled();
  });

  it('ignores a delayed approval callback after unmounting', async () => {
    const review = fixture(); review.pages = review.pages.map(page => ({ ...page, reviewed: true }));
    let resolve!: (value: Result) => void;
    request.mockResolvedValueOnce(success(review)).mockReturnValueOnce(new Promise<Result>(r => { resolve = r; }));
    const view = mount();
    await screen.findByRole('textbox', { name: 'Reviewed text for page 1' });
    view.onReviewed.mockClear();
    fireEvent.click(screen.getByRole('button', { name: 'Approve reviewed text' }));
    view.unmount();
    await act(async () => resolve(success(fixture({ state: 'approved', version: 4 }))));
    expect(view.onReviewed).not.toHaveBeenCalled();
  });

  it('keeps approved text read-only and discards extracted text while preserving the original', async () => {
    request.mockResolvedValueOnce(success(fixture({ state: 'approved', version: 4 }))).mockResolvedValueOnce(success(null));
    const view = mount();
    await screen.findByText('Approved extracted text is available for explicitly selected form sources. This is not a signed note or a chart update.');
    expect((screen.getByRole('textbox', { name: 'Reviewed text for page 1' }) as HTMLTextAreaElement).disabled).toBe(true);
    expect(screen.queryByRole('button', { name: 'Approve reviewed text' })).toBeNull();
    expect(view.onReviewed).toHaveBeenCalledWith(4);
    fireEvent.click(screen.getByRole('button', { name: 'Discard extracted text' }));
    await screen.findByRole('button', { name: 'Extract text for review' });
    expect(window.confirm).toHaveBeenCalledWith('Discard extracted text and its approval? The original file will be kept.');
    expect(view.onReviewed).toHaveBeenLastCalledWith(null);
    expect(screen.queryByRole('textbox', { name: 'Reviewed text for page 1' })).toBeNull();
    expect(buttonDisabled('Open original document')).toBe(false);
    expect(request.mock.calls[1][0]).toBe('discard');
    expect(request.mock.calls[1][1]).toEqual({ patientId: 'patient-a', documentId: 'document-a', reviewId: 'review-a', version: 4 });
  });

  it('invalidates approval when the stored extraction belongs to a changed original', async () => {
    request.mockResolvedValueOnce(success(fixture({ state: 'approved', version: 4 }), true));
    const view = mount();
    await screen.findByText('The original changed. This extracted text cannot be used until the current original is reviewed.');
    expect(view.onReviewed).toHaveBeenCalledWith(null);
    expect(screen.queryByRole('button', { name: 'Approve reviewed text' })).toBeNull();
    expect((screen.getByRole('textbox', { name: 'Reviewed text for page 1' }) as HTMLTextAreaElement).disabled).toBe(true);
  });

  it('binds same-version mutations to the current immutable review after discard and re-extraction', async () => {
    const approved = fixture({ state: 'approved', version: 3 });
    const next = fixture({ id: 'review-b', version: 3 });
    request.mockResolvedValueOnce(success(approved)).mockResolvedValueOnce(success(null))
      .mockResolvedValueOnce(success(next)).mockResolvedValueOnce({ data: null, error: { message: 'Conflict', status: 409 } });
    mount();
    await screen.findByRole('button', { name: 'Discard extracted text' });
    fireEvent.click(screen.getByRole('button', { name: 'Discard extracted text' }));
    await screen.findByRole('button', { name: 'Extract text for review' });
    expect(request.mock.calls[1][1]).toMatchObject({ reviewId: 'review-a', version: 3 });
    fireEvent.click(screen.getByRole('button', { name: 'Extract text for review' }));
    await screen.findByRole('textbox', { name: 'Reviewed text for page 1' });
    expect(request.mock.calls[2][1]).not.toHaveProperty('reviewId');
    fireEvent.click(screen.getAllByRole('checkbox', { name: acknowledgement })[0]);
    fireEvent.click(screen.getAllByRole('checkbox', { name: acknowledgement })[1]);
    fireEvent.click(screen.getByRole('button', { name: 'Approve reviewed text' }));
    await screen.findByRole('alert');
    expect(request.mock.calls[3][1]).toMatchObject({ reviewId: 'review-b', version: 3 });
    expect(screen.getAllByRole('checkbox', { name: acknowledgement })[0].getAttribute('aria-checked')).toBe('true');
    expect((screen.getByRole('textbox', { name: 'Reviewed text for page 1' }) as HTMLTextAreaElement).value).toBe(next.pages[0].text);
  });
});

describe('document review interface languages', () => {
  it.each(UI_LANGUAGES.filter(option => option.code !== 'en'))('renders $label controls without translating extracted clinical text', async ({ code }) => {
    request.mockResolvedValue(success(fixture()));
    mount(vi.fn(), code);
    const ui = translatorFor(code);
    await screen.findByRole('textbox', { name: ui('Reviewed text for page {number}', { number: 1 }) });
    expect(screen.getByRole('heading', { name: ui('Document text review') })).toBeTruthy();
    expect(ui('Document text review')).not.toBe('Document text review');
    expect(screen.getByRole('button', { name: ui('Approve reviewed text') })).toBeTruthy();
    expect((screen.getByRole('textbox', { name: ui('Reviewed text for page {number}', { number: 1 }) }) as HTMLTextAreaElement).value).toBe('No dyspnea. BP 120/80.');
  });
});
