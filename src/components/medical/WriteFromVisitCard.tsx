import { useEffect, useRef, useState } from 'react';
import { ClipboardCopy, Download, FileCheck2, Loader2, PenLine, Printer, Save, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import { useToast } from '@/hooks/use-toast';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { supabase } from '@/integrations/supabase/client';
import { gatewayErrorMessage } from '@/lib/scribe';
import { useWorkflowClient } from '@/lib/connectedWorkflows';
import { printContent } from '@/utils/printUtils';
import { escapeHtml } from '@/lib/htmlEscape';
import {
  checkVisitDocumentGroundingLocal,
  VISIT_DOCUMENT_KIND_LABELS,
  type SavedVisitDocument,
  type VisitDocumentKind,
} from '@/lib/visitDocuments';

/** As the server allows (server/src/ai/visitDocument.ts). */
const MAX_REQUEST_CHARS = 600;

/**
 * Starting points, so the box is not a blank page. Each fills the request and
 * leaves it to be finished: who the letter is for is the clinician's to say.
 */
const STARTERS = [
  { label: 'Referral letter', kind: 'referral' as VisitDocumentKind, request: 'Write a referral letter for this visit, to' },
  { label: 'Note for work or school', kind: 'work_note' as VisitDocumentKind, request: 'Write a short note for work or school: what the patient needs and for how long.' },
  { label: 'Summary for the patient', kind: 'patient_take_home' as VisitDocumentKind, request: 'Write a summary of this visit for the patient, in plain language.' },
  { label: 'Letter to the family doctor', kind: 'gp_letter' as VisitDocumentKind, request: 'Write a letter to the patient’s family doctor summarising this visit.' },
] as const;

interface Props {
  patientId: string | null;
  /** When provided, clinicians can save and revisit multiple document tabs per visit note. */
  noteId?: string | null;
  /** The note as it stands on screen. */
  note: string;
  transcript?: string | null;
  noteLanguage?: string | null;
  signed: boolean;
  /** Part of the downloaded file's name. No patient name: a file name outlives the screen it was made on. */
  fileStem?: string;
}

/**
 * "Write from this visit": a document asked for in the clinician's own words.
 *
 * A work note, a letter to another doctor, a summary for the patient. Each
 * needs the same facts the note already holds, retyped. This writes a draft
 * from the note and the visit's transcript and nothing else; a fact neither
 * holds is left as *** for the clinician to fill.
 *
 * When a saved noteId is supplied, clinicians can persist multiple document
 * tabs (referral, patient take-home, work note, GP letter, custom) to the visit
 * and run a deterministic number/dose grounding check before printing or copying.
 */
export function WriteFromVisitCard({ patientId, noteId = null, note, transcript, noteLanguage, signed, fileStem = 'visit-document' }: Props) {
  const ui = useUiTranslation();
  const { toast } = useToast();
  const docClient = useWorkflowClient(`visit-documents:${noteId ?? 'ephemeral'}`);
  const [request, setRequest] = useState('');
  const [draft, setDraft] = useState('');
  const [kind, setKind] = useState<VisitDocumentKind>('custom');
  const [title, setTitle] = useState('');
  const [savedDocs, setSavedDocs] = useState<SavedVisitDocument[]>([]);
  const [activeDocId, setActiveDocId] = useState<string | null>(null);
  const [activeVersion, setActiveVersion] = useState(0);
  const [writing, setWriting] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const asked = useRef(0);
  const requestBox = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (!noteId || !patientId) {
      setSavedDocs([]);
      return;
    }
    let cancelled = false;
    void docClient.run<{ items: SavedVisitDocument[] }>('visit-documents/list', { noteId }).then((res) => {
      if (!cancelled && res?.items) setSavedDocs(res.items);
    });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [noteId, patientId]);

  const blanks = (draft.match(/\*\*\*/g) ?? []).length;
  const grounding = draft.trim() ? checkVisitDocumentGroundingLocal(draft, note, transcript) : null;
  const canWrite = Boolean(patientId) && note.trim().length > 0 && request.trim().length > 0 && !writing;

  const write = async () => {
    if (!canWrite) return;
    const mine = ++asked.current;
    setWriting(true);
    setFailure(null);
    try {
      const { data, error } = await supabase.functions.invoke('write-from-visit', {
        body: {
          patientId,
          request: request.trim(),
          note,
          transcript: transcript?.trim() ? transcript : null,
          noteLanguage: noteLanguage ?? null,
          signed,
          // The server checks the patient's recorded consent; this only
          // acknowledges that the call sends the visit, as every such call does.
          aiConsent: true,
        },
      });
      if (mine !== asked.current) return;
      if (error) throw error;
      const content = typeof (data as { content?: unknown } | null)?.content === 'string' ? (data as { content: string }).content.trim() : '';
      if (!content) throw new Error(ui('The service returned nothing to show.'));
      setDraft(content);
      if (!title.trim()) setTitle(VISIT_DOCUMENT_KIND_LABELS[kind]);
    } catch (error) {
      if (mine !== asked.current) return;
      // What was there stays: a failed second attempt must not take the first draft away.
      setFailure(gatewayErrorMessage(error, ui('The draft could not be written.')));
    } finally {
      if (mine === asked.current) setWriting(false);
    }
  };

  const saveDocumentTab = async () => {
    if (!noteId || !patientId || !draft.trim() || !request.trim() || docClient.busy) return;
    const targetId = activeDocId ?? crypto.randomUUID();
    const res = await docClient.run<{ item: SavedVisitDocument }>('visit-documents/save', {
      id: targetId,
      noteId,
      patientId,
      kind,
      title: (title.trim() || VISIT_DOCUMENT_KIND_LABELS[kind]).slice(0, 160),
      requestPrompt: request.trim().slice(0, MAX_REQUEST_CHARS),
      content: draft,
      language: noteLanguage ?? null,
      expectedVersion: activeDocId ? activeVersion : 0,
      mutationId: crypto.randomUUID(),
    });
    if (!res?.item) return;
    setActiveDocId(res.item.id);
    setActiveVersion(res.item.version);
    setSavedDocs((prev) => [res.item, ...prev.filter((d) => d.id !== res.item.id)]);
    toast({ title: ui('Visit document draft saved'), description: ui('Saved as a working draft on this visit. Review before printing or sending.') });
  };

  const deleteDocumentTab = async (doc: SavedVisitDocument) => {
    if (!noteId || docClient.busy) return;
    const res = await docClient.run<{ deleted: boolean }>('visit-documents/delete', {
      id: doc.id,
      noteId,
      expectedVersion: doc.version,
      mutationId: crypto.randomUUID(),
    });
    if (!res?.deleted) return;
    setSavedDocs((prev) => prev.filter((d) => d.id !== doc.id));
    if (activeDocId === doc.id) {
      setActiveDocId(null);
      setActiveVersion(0);
    }
  };

  const openSavedDoc = (doc: SavedVisitDocument) => {
    setActiveDocId(doc.id);
    setActiveVersion(doc.version);
    setKind(doc.kind);
    setTitle(doc.title);
    setRequest(doc.requestPrompt);
    setDraft(doc.content);
    setFailure(null);
  };

  const startNewTab = () => {
    setActiveDocId(null);
    setActiveVersion(0);
    setKind('custom');
    setTitle('');
    setRequest('');
    setDraft('');
    setFailure(null);
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(draft);
      toast({ title: ui('Copied'), description: ui('The draft is on the clipboard. It is not saved in the chart.') });
    } catch {
      toast({ title: ui('Could not copy'), description: ui('Select the text and copy it yourself.'), variant: 'destructive' });
    }
  };

  const download = () => {
    const url = URL.createObjectURL(new Blob([draft], { type: 'text/plain;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `${fileStem}.txt`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const printDraft = () => {
    const safeTitle = escapeHtml(title.trim() || VISIT_DOCUMENT_KIND_LABELS[kind]);
    const safeBody = escapeHtml(draft).replace(/\n/g, '<br/>');
    printContent(
      `<article style="font-family:system-ui,sans-serif;max-width:720px;margin:0 auto;line-height:1.55;"><h1>${safeTitle}</h1><p style="font-size:12px;color:#555;">Clinician-reviewed visit document draft</p><div>${safeBody}</div></article>`,
      title.trim() || VISIT_DOCUMENT_KIND_LABELS[kind],
    );
  };

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base">
          <PenLine className="h-4 w-4" />
          {ui('Write from this visit')}
        </CardTitle>
        <p className="text-sm text-muted-foreground">
          {ui('Ask for a letter, a summary or a note in your own words. It is written only from this note and the visit’s transcript. A fact they do not contain is left as *** for you to fill.')}
        </p>
      </CardHeader>
      <CardContent className="space-y-3">
        {!patientId ? (
          <p className="text-sm text-muted-foreground">{ui('Attach this note to a patient first. A document is written about someone.')}</p>
        ) : (
          <>
            {noteId && savedDocs.length > 0 && (
              <div className="space-y-1.5 rounded-md border bg-muted/30 p-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium">{ui('Saved visit documents ({count})', { count: savedDocs.length })}</span>
                  <Button type="button" size="sm" variant="ghost" onClick={startNewTab}>{ui('New document')}</Button>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {savedDocs.map((doc) => (
                    <div key={doc.id} className="inline-flex items-center gap-1 rounded border bg-background px-2 py-1 text-xs">
                      <button
                        type="button"
                        className={activeDocId === doc.id ? 'font-semibold text-primary underline' : 'hover:underline'}
                        onClick={() => openSavedDoc(doc)}
                        translate="no"
                      >
                        {doc.title}
                      </button>
                      <button
                        type="button"
                        aria-label={ui('Delete saved draft')}
                        className="text-muted-foreground hover:text-destructive"
                        onClick={() => void deleteDocumentTab(doc)}
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="flex flex-wrap gap-2">
              {STARTERS.map((starter) => (
                <Button
                  key={starter.label}
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={writing}
                  onClick={() => {
                    // With a space after it, ready to be finished: who it is for, how long, what to stress.
                    setKind(starter.kind);
                    setTitle(VISIT_DOCUMENT_KIND_LABELS[starter.kind]);
                    setRequest(`${ui(starter.request)} `);
                    requestBox.current?.focus();
                  }}
                >
                  {ui(starter.label)}
                </Button>
              ))}
            </div>
            {noteId && (
              <div className="space-y-1">
                <Label htmlFor="write-from-visit-title">{ui('Document title (optional)')}</Label>
                <Input
                  id="write-from-visit-title"
                  maxLength={160}
                  value={title}
                  disabled={writing}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder={ui('e.g. Patient take-home summary')}
                />
              </div>
            )}
            <div className="space-y-1">
              <Label htmlFor="write-from-visit-request">{ui('What should it write?')}</Label>
              <Textarea
                id="write-from-visit-request"
                ref={requestBox}
                rows={2}
                maxLength={MAX_REQUEST_CHARS}
                value={request}
                disabled={writing}
                onChange={(event) => setRequest(event.target.value)}
              />
            </div>
            {!signed && (
              <p className="text-xs text-muted-foreground">{ui('This note is not signed yet. The draft is written from it as it stands now.')}</p>
            )}
            <Button type="button" variant="medical" onClick={() => void write()} disabled={!canWrite}>
              {writing && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {ui(writing ? 'Writing…' : draft ? 'Write again' : 'Write draft')}
            </Button>
            {failure && <p role="alert" className="text-sm text-destructive">{failure}</p>}
            {docClient.error && <p role="alert" className="text-sm text-destructive">{docClient.error}</p>}
            {draft && (
              <div className="space-y-2">
                <Label htmlFor="write-from-visit-draft">{ui('Draft')}</Label>
                <Textarea
                  id="write-from-visit-draft"
                  rows={14}
                  value={draft}
                  onChange={(event) => setDraft(event.target.value)}
                  className="font-sans text-sm leading-relaxed"
                />
                <p role="status" className="text-xs text-muted-foreground">
                  {ui('A draft for you to read and correct. It is not saved in the chart and nothing is sent.')}
                  {blanks > 0 && <> {ui('Blanks (***) left to fill: {count}.', { count: blanks })}</>}
                </p>
                {grounding && (
                  <div className="flex flex-wrap items-center gap-2 rounded border bg-muted/30 p-2 text-xs">
                    <FileCheck2 className="h-3.5 w-3.5 text-primary shrink-0" />
                    <span>{ui('Source check against visit note/transcript:')}</span>
                    <Badge variant={grounding.unverifiedNumbers.length === 0 ? 'secondary' : 'destructive'}>
                      {grounding.unverifiedNumbers.length === 0
                        ? ui('All numbers matched')
                        : ui('{count} number(s) not found in source', { count: grounding.unverifiedNumbers.length })}
                    </Badge>
                    {grounding.unverifiedNumbers.length > 0 && (
                      <span className="text-destructive" translate="no">
                        {grounding.unverifiedNumbers.join(', ')}
                      </span>
                    )}
                  </div>
                )}
                <div className="flex flex-wrap gap-2">
                  {noteId && (
                    <Button type="button" variant="outline" size="sm" disabled={docClient.busy} onClick={() => void saveDocumentTab()}>
                      <Save className="mr-2 h-4 w-4" />
                      {ui(activeDocId ? 'Update saved tab' : 'Save tab to visit')}
                    </Button>
                  )}
                  <Button type="button" variant="outline" size="sm" onClick={() => void copy()}>
                    <ClipboardCopy className="mr-2 h-4 w-4" />
                    {ui('Copy draft')}
                  </Button>
                  <Button type="button" variant="outline" size="sm" onClick={printDraft}>
                    <Printer className="mr-2 h-4 w-4" />
                    {ui('Print / PDF')}
                  </Button>
                  <Button type="button" variant="outline" size="sm" onClick={download}>
                    <Download className="mr-2 h-4 w-4" />
                    {ui('Download .txt')}
                  </Button>
                  <Button type="button" variant="ghost" size="sm" onClick={() => { setDraft(''); setFailure(null); }}>
                    {ui('Discard draft')}
                  </Button>
                </div>
              </div>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
