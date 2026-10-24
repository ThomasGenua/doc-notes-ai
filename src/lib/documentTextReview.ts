import { apiPost, apiPostImage } from './api/client';

export type OcrLanguage = 'en' | 'fr' | 'es' | 'pt' | 'zh' | 'ja' | 'it';
export interface DocumentTextPage {
  page: number; method: 'embedded' | 'ocr'; text: string;
  reviewedText?: string; included?: boolean; reviewed?: boolean;
}
export interface DocumentTextReview {
  id: string; documentId: string; patientId: string; state: 'extracting' | 'draft' | 'approved' | 'failed';
  version: number; pages: DocumentTextPage[]; language: OcrLanguage;
  extractionMode: 'auto' | 'ocr';
  sourceHash: string | null; reviewedAt: string | null; updatedAt: string; failure: string | null;
}
export interface DocumentReviewResponse { review: DocumentTextReview | null; sourceChanged: boolean; originalPath?: string; originalType?: string | null }
interface DocumentReference { patientId: string; documentId: string }
interface ReviewMutationReference extends DocumentReference { reviewId: string; version: number }
export function documentPagePreview(body: ReviewMutationReference & { page: number }, signal?: AbortSignal) {
  return apiPostImage('/clinical/document-text/preview', body, signal);
}
export function documentTextRequest(action: 'get', body: DocumentReference): ReturnType<typeof apiPost<DocumentReviewResponse>>;
export function documentTextRequest(action: 'extract', body: DocumentReference & { language: OcrLanguage; extractionMode: 'auto' | 'ocr' }): ReturnType<typeof apiPost<DocumentReviewResponse>>;
export function documentTextRequest(action: 'save' | 'approve', body: ReviewMutationReference & { pages: readonly EditableDocumentPage[] }): ReturnType<typeof apiPost<DocumentReviewResponse>>;
export function documentTextRequest(action: 'discard', body: ReviewMutationReference): ReturnType<typeof apiPost<DocumentReviewResponse>>;
export function documentTextRequest(action: 'get' | 'extract' | 'save' | 'approve' | 'discard', body: DocumentReference) {
  return apiPost<DocumentReviewResponse>(`/clinical/document-text/${action}`, body);
}

export interface EditableDocumentPage { page: number; text: string; included: boolean; reviewed: boolean }
export const editableDocumentPages = (pages: readonly DocumentTextPage[]): EditableDocumentPage[] => pages.map(page => ({
  page: page.page, text: page.reviewedText ?? page.text, included: page.included ?? true, reviewed: page.reviewed ?? false,
}));
export const canApproveDocument = (pages: readonly EditableDocumentPage[]): boolean => pages.length > 0
  && pages.every(page => page.reviewed && page.text.length <= 12_000)
  && pages.some(page => page.included && page.text.trim().length > 0)
  && pages.reduce((sum, page) => sum + page.text.length, 0) <= 160_000;
