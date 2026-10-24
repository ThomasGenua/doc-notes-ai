import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { supabase } from '@/integrations/supabase/client';
import { UI_LANGUAGES } from '@/lib/uiLanguage';
import { DocumentActionsPanel } from './DocumentActionsPanel';
import { unsavedWork } from '@/lib/unsavedWork';
import { canApproveDocument, documentPagePreview, documentTextRequest, editableDocumentPages, type DocumentTextReview, type EditableDocumentPage, type OcrLanguage } from '@/lib/documentTextReview';

interface Props {
  patientId: string; documentId: string; fileName: string; filePath: string;
  onClose: () => void; onReviewed?: (version: number | null) => void;
}

/** Key this component by chart+document. No PHI or review edits in browser storage. */
export function DocumentTextReviewDialog({ patientId, documentId, fileName, onClose, onReviewed }: Props) {
  const ui = useUiTranslation();
  const [review, setReview] = useState<DocumentTextReview | null>(null);
  const [pages, setPages] = useState<EditableDocumentPage[]>([]);
  const [language, setLanguage] = useState<OcrLanguage>('en');
  const [forceOcr, setForceOcr] = useState(false);
  const [originalPath, setOriginalPath] = useState<string | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [previewBusy, setPreviewBusy] = useState(false);
  const [previewPage, setPreviewPage] = useState(1);
  const [busy, setBusy] = useState(true);
  const [dirty, setDirty] = useState(false);
  const [changed, setChanged] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const alive = useRef(false);
  const sequence = useRef(0);
  const previewSequence = useRef(0);
  const previewController = useRef<AbortController | null>(null);
  const previewUrl = useRef<string | null>(null);
  const reviewedCallback = useRef(onReviewed);
  useEffect(() => { reviewedCallback.current = onReviewed; }, [onReviewed]);

  const clearPreview = useCallback(() => {
    previewSequence.current++;
    previewController.current?.abort(); previewController.current = null;
    if (previewUrl.current) URL.revokeObjectURL(previewUrl.current);
    previewUrl.current = null; setPreview(null); setPreviewBusy(false);
  }, []);
  useEffect(() => {
    const requestSequence = previewSequence, controller = previewController, url = previewUrl;
    return () => {
      requestSequence.current++; controller.current?.abort();
      if (url.current) URL.revokeObjectURL(url.current);
      url.current = null;
    };
  }, []);

  const load = useCallback(async () => {
    const request = ++sequence.current;
    const result = await documentTextRequest('get', { patientId, documentId });
    if (!alive.current || request !== sequence.current) return;
    clearPreview();
    if (result.error) { setOriginalPath(null); setError(ui('Document review could not be loaded. Try again.')); }
    else if (result.data) {
      setReview(result.data.review); setPages(editableDocumentPages(result.data.review?.pages ?? []));
      setChanged(result.data.sourceChanged); setDirty(false); setError(null);
      if (result.data.review) setLanguage(result.data.review.language);
      if (result.data.review) setForceOcr(result.data.review.extractionMode === 'ocr');
      setOriginalPath(result.data.originalPath ?? null);
      reviewedCallback.current?.(result.data.review?.state === 'approved' && !result.data.sourceChanged ? result.data.review.version : null);
    }
    setBusy(false);
  }, [patientId, documentId, ui, clearPreview]);

  useEffect(() => {
    const requestSequence = sequence;
    alive.current = true;
    void load();
    return () => { alive.current = false; requestSequence.current++; };
  }, [load]);
  useEffect(() => {
    if (review?.state !== 'extracting' || error || busy) return;
    const timer = window.setTimeout(() => void load(), 3000);
    return () => window.clearTimeout(timer);
  }, [review, error, load, busy]);
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const act = async (action: 'extract' | 'save' | 'approve' | 'discard') => {
    if (action !== 'extract' && !review) return;
    clearPreview();
    const request = ++sequence.current; setBusy(true); setError(null);
    const result = action === 'extract'
      ? await documentTextRequest('extract', { patientId, documentId, language, extractionMode: forceOcr ? 'ocr' : 'auto' })
      : action === 'discard'
        ? await documentTextRequest('discard', { patientId, documentId, reviewId: review!.id, version: review!.version })
        : await documentTextRequest(action, { patientId, documentId, reviewId: review!.id, version: review!.version, pages });
    if (!alive.current || request !== sequence.current) return;
    if (result.error) {
      setError(result.error.status === 409 ? ui('Another tab or the original changed. Your corrections are still here; check them before reloading.') : ui('Document review could not be saved. Your corrections are still here.'));
    } else if (result.data) {
      setReview(result.data.review); setPages(editableDocumentPages(result.data.review?.pages ?? []));
      setChanged(result.data.sourceChanged); setDirty(false);
      reviewedCallback.current?.(result.data.review?.state === 'approved' && !result.data.sourceChanged ? result.data.review.version : null);
    }
    setBusy(false);
  };
  const edit = (page: number, value: Partial<EditableDocumentPage>) => {
    setPages(previous => previous.map(item => item.page === page ? { ...item, ...value, ...('text' in value || 'included' in value ? { reviewed: false } : {}) } : item));
    setDirty(true);
  };
  const close = () => {
    if (busy || (dirty && !window.confirm(ui('Unsaved document corrections will be lost. Close anyway?')))) return;
    void unsavedWork.request(onClose);
  };
  const original = async () => {
    if (!originalPath) return;
    const result = await supabase.storage.from('patient-documents').createSignedUrl(originalPath, 300);
    if (!alive.current) return;
    if (result.data?.signedUrl) window.open(result.data.signedUrl, '_blank', 'noopener,noreferrer');
    else setError(ui('The original document could not be opened.'));
  };
  const showPage = async (page: number) => {
    if (!review || changed || busy) return;
    clearPreview();
    const request = ++previewSequence.current;
    const controller = new AbortController(); previewController.current = controller;
    setPreviewPage(page); setPreviewBusy(true); setError(null);
    const result = await documentPagePreview({ patientId, documentId, reviewId: review.id, version: review.version, page }, controller.signal);
    if (!alive.current || request !== previewSequence.current) return;
    previewController.current = null; setPreviewBusy(false);
    if (result.data) {
      const url = URL.createObjectURL(result.data); previewUrl.current = url; setPreview(url);
    } else setError(ui('The original document could not be opened.'));
  };

  return <Dialog open onOpenChange={open => { if (!open) close(); }}>
    <DialogContent className="max-w-6xl max-h-[90vh] overflow-y-auto">
      <DialogHeader><DialogTitle>{ui('Document text review')}</DialogTitle></DialogHeader>
      <p className="text-sm font-medium break-all">{fileName}</p>
      <p className="text-sm text-muted-foreground">{ui('Extraction runs on this server. OCR can misread doses, dates and negation. Compare every page with the original; nothing updates the chart automatically.')}</p>
      <Button variant="outline" disabled={!originalPath} onClick={() => void original()}>{ui('Open original document')}</Button>
      {dirty && <p role="status" className="text-sm text-warning">{ui('Corrections are not saved yet. Save them before leaving this chart.')}</p>}
      {error && <div role="alert" className="text-sm text-destructive">{error} <Button variant="outline" onClick={() => void load()} disabled={busy}>{ui('Reload')}</Button></div>}
      {changed && <p role="alert" className="text-sm text-destructive">{ui('The original changed. This extracted text cannot be used until the current original is reviewed.')}</p>}
      {(!review || review.state === 'failed' || changed) && <div className="space-y-3">
        <p className="text-xs text-muted-foreground">{ui('PDF, PNG or JPEG; up to 10 MB and 20 pages. Unsupported or unreadable pages are not guessed.')}</p>
        <Select value={language} onValueChange={value => setLanguage(value as OcrLanguage)} disabled={busy}>
          <SelectTrigger aria-label={ui('Original document language')}><SelectValue /></SelectTrigger>
          <SelectContent>{UI_LANGUAGES.map(option => <SelectItem key={option.code} value={option.code === 'pt-BR' ? 'pt' : option.code === 'zh-Hans' ? 'zh' : option.code}>{option.label}</SelectItem>)}</SelectContent>
        </Select>
        <label className="flex gap-2 items-center text-sm"><Checkbox disabled={busy} checked={forceOcr} onCheckedChange={value => setForceOcr(value === true)} />{ui('Force full-page OCR for scanned or mixed pages')}</label>
        <p className="text-xs text-muted-foreground">{ui('A scanned page may have only an embedded header or footer. Use full-page OCR if the extracted text misses content. Tables and handwriting need careful manual review.')}</p>
        {review?.state === 'failed' && <p role="alert" className="text-sm">{ui('Extraction failed. Check the original, try a smaller unencrypted file, or review it manually.')}</p>}
        <Button onClick={() => void act('extract')} disabled={busy}>{ui('Extract text for review')}</Button>
      </div>}
      {review?.state === 'extracting' && <div className="space-y-2"><p role="status">{ui('Extracting locally… You can close this window and return later.')}</p><Button variant="outline" disabled={busy} onClick={() => void act('extract')}>{ui('Retry interrupted extraction')}</Button></div>}
      {review?.state === 'approved' && !changed && <p role="status" className="text-sm">{ui('Approved extracted text is available for explicitly selected form sources. This is not a signed note or a chart update.')}</p>}
      {review?.state === 'approved' && !changed && <DocumentActionsPanel key={`${patientId}:${documentId}:${review.version}`} patientId={patientId} documentId={documentId} />}
      <div className={preview || previewBusy ? 'grid gap-4 md:grid-cols-2' : ''}>
        {(preview || previewBusy) && <aside className="md:sticky md:top-0 self-start space-y-2">
          <h3 className="font-medium">{ui('Original page {number}', { number: previewPage })}</h3>
          {previewBusy && <p role="status">{ui('Loading original page…')}</p>}
          {preview && <img src={preview} alt={ui('Original document page {number}', { number: previewPage })} data-page={previewPage}
            className="w-full max-h-[60vh] object-contain rounded border" onError={() => { clearPreview(); setError(ui('The original document could not be opened.')); }} />}
          <p className="text-xs text-muted-foreground">{ui('If this page cannot be displayed, retry or open the original document separately.')}</p>
        </aside>}
      <div className="space-y-3">{pages.map((page, index) => <section key={page.page} className="space-y-2 rounded border p-3">
        <h3 className="font-medium">{ui('Page {number}', { number: page.page })} · {review?.pages[index]?.method === 'ocr' ? ui('OCR') : ui('Embedded text')}</h3>
        <Button size="sm" variant="outline" disabled={busy || changed || !review || !['draft', 'approved'].includes(review.state)} onClick={() => void showPage(page.page)}>{ui('Compare with original page')}</Button>
        <details><summary className="text-sm cursor-pointer">{ui('Raw extracted text')}</summary><pre className="whitespace-pre-wrap break-words text-xs mt-2">{review?.pages[index]?.text || ui('No text was found on this page.')}</pre></details>
        <Textarea aria-label={ui('Reviewed text for page {number}', { number: page.page })} value={page.text} maxLength={12000} rows={7} disabled={busy || review?.state !== 'draft' || changed} onChange={event => edit(page.page, { text: event.target.value })} />
        {review?.state === 'draft' && !changed && <>
          <label className="flex gap-2 items-center text-sm"><Checkbox disabled={busy} checked={page.included} onCheckedChange={value => edit(page.page, { included: value === true })} />{ui('Include this page as a source')}</label>
          <label className="flex gap-2 items-center text-sm"><Checkbox disabled={busy} checked={page.reviewed} onCheckedChange={value => edit(page.page, { reviewed: value === true })} />{ui('I compared this page with the original, including doses, dates and negation.')}</label>
        </>}
      </section>)}</div></div>
      {review?.state === 'draft' && !changed && <div className="flex gap-2 flex-wrap">
        <Button variant="outline" disabled={busy || !dirty} onClick={() => void act('save')}>{ui('Save corrections')}</Button>
        <Button disabled={busy || !canApproveDocument(pages)} onClick={() => void act('approve')}>{ui('Approve reviewed text')}</Button>
      </div>}
      <div className="flex gap-2 flex-wrap">
        {review && <Button variant="outline" disabled={busy} onClick={() => {
          if (window.confirm(ui('Discard extracted text and its approval? The original file will be kept.'))) void act('discard');
        }}>{ui('Discard extracted text')}</Button>}
        <Button variant="outline" disabled={busy} onClick={close}>{ui('Close')}</Button>
      </div>
    </DialogContent>
  </Dialog>;
}
