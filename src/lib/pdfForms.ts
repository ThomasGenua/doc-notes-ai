export interface PdfPlacement { page: number; x: number; y: number; width: number; height: number; multiline: boolean }
export interface PdfField { name: string; label: string; answerKind: 'factual'|'judgment'; required: boolean; type?: 'text'|'checkbox'|'choice'; options?: string[]; placement?: PdfPlacement }
export interface PdfTemplate { id: string; name: string; fields: PdfField[] }
export interface PdfDraft { id: string; template_id: string; patient_id: string; answers: Record<string,string>; reviewed: string[]; state: 'draft'|'discarded'; version: number }
export interface PdfDraftVersion { version: number; answers: Record<string,string>; reviewed: string[]; state: string; created_at: string }
export interface OpenPdfDraft { item: PdfDraft; template: PdfTemplate; versions: PdfDraftVersion[]; historyBefore: number|null }
export function movePdfField(p: PdfPlacement, dx: number, dy: number, page: { width: number; height: number }): PdfPlacement {
  return { ...p, x: Math.max(0,Math.min(page.width-p.width,p.x+dx)), y: Math.max(0,Math.min(page.height-p.height,p.y-dy)) };
}
