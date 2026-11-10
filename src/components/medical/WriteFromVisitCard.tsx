import { useRef, useState } from 'react';
import { ClipboardCopy, Download, Loader2, PenLine } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useToast } from '@/hooks/use-toast';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { supabase } from '@/integrations/supabase/client';
import { gatewayErrorMessage } from '@/lib/scribe';

/** As the server allows (server/src/ai/visitDocument.ts). */
const MAX_REQUEST_CHARS = 600;

/**
 * Starting points, so the box is not a blank page. Each fills the request and
 * leaves it to be finished: who the letter is for is the clinician's to say.
 */
const STARTERS = [
  { label: 'Referral letter', request: 'Write a referral letter for this visit, to' },
  { label: 'Note for work or school', request: 'Write a short note for work or school: what the patient needs and for how long.' },
  { label: 'Summary for the patient', request: 'Write a summary of this visit for the patient, in plain language.' },
  { label: 'Letter to the family doctor', request: 'Write a letter to the patient’s family doctor summarising this visit.' },
] as const;

interface Props {
  patientId: string | null;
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
 * The draft lives in this box. Nothing saves it to the chart and nothing
 * sends it: the clinician reads it, edits it, and copies or downloads it. The
 * signed note is not touched.
 */
export function WriteFromVisitCard({ patientId, note, transcript, noteLanguage, signed, fileStem = 'visit-document' }: Props) {
  const ui = useUiTranslation();
  const { toast } = useToast();
  const [request, setRequest] = useState('');
  const [draft, setDraft] = useState('');
  const [writing, setWriting] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const asked = useRef(0);
  const requestBox = useRef<HTMLTextAreaElement>(null);

  const blanks = (draft.match(/\*\*\*/g) ?? []).length;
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
    } catch (error) {
      if (mine !== asked.current) return;
      // What was there stays: a failed second attempt must not take the first draft away.
      setFailure(gatewayErrorMessage(error, ui('The draft could not be written.')));
    } finally {
      if (mine === asked.current) setWriting(false);
    }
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
                    setRequest(`${ui(starter.request)} `);
                    requestBox.current?.focus();
                  }}
                >
                  {ui(starter.label)}
                </Button>
              ))}
            </div>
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
                <div className="flex flex-wrap gap-2">
                  <Button type="button" variant="outline" size="sm" onClick={() => void copy()}>
                    <ClipboardCopy className="mr-2 h-4 w-4" />
                    {ui('Copy draft')}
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
