import { apiPost } from './api/client';
export interface DocumentQueueItem {
  id: string; patientId: string; patientName: string; fileName: string; uploadedAt: string;
  archived: boolean; reviewId: string | null; version: number | null;
  state: 'not_started' | 'draft' | 'extracting' | 'failed' | 'approved';
  sourceStatus: 'unchecked' | 'current' | 'changed' | 'unavailable'; abandoned: boolean;
}
export interface DocumentQueuePage {
  items: DocumentQueueItem[]; nextCursor: { id: string; uploadedAt: string } | null; verifiedAt: string | null;
}
export function loadDocumentQueue(filter: string, cursor?: DocumentQueuePage['nextCursor'], verifySources = false) {
  return apiPost<DocumentQueuePage>('/clinical/document-text/queue', { filter, ...(cursor ? { cursor } : {}), verifySources });
}
