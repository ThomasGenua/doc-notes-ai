import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Camera, Images, Upload } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import { api } from '@/lib/api/client';
import { MAX_NOTE_IMAGE_BYTES, MAX_NOTE_PAGES, NOTE_IMAGE_ACCEPT, prepareNotePage, type NotePage } from '@/lib/noteImages';
import { structureWrittenNote } from '@/lib/structureWrittenNote';

interface PhotoNoteProps {
  patientId: string | null;
  canRead?: boolean;
  consentNotice?: ReactNode;
  replacesText?: boolean;
  onDraft: (draft: string, reviewedText: string, chiefComplaint?: string) => void;
}

export function PhotoNoteImport({ disabled, ...props }: PhotoNoteProps & { disabled?: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button type="button" variant="outline" size="sm" disabled={disabled}>
          <Images className="mr-2 size-4" />From a photo or file
        </Button>
      </DialogTrigger>
      {open && <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>From a photo or file</DialogTitle>
          <DialogDescription>Read the written pages, check the transcription, then create an editable SOAP draft.</DialogDescription>
        </DialogHeader>
        <PhotoNoteForm {...props} onDraft={(draft, reviewedText, chiefComplaint) => {
          props.onDraft(draft, reviewedText, chiefComplaint);
          setOpen(false);
        }} />
      </DialogContent>}
    </Dialog>
  );
}

function PhotoNoteForm({ patientId, canRead = true, consentNotice, replacesText, onDraft }: PhotoNoteProps) {
  const [pages, setPages] = useState<NotePage[]>([]);
  const [selected, setSelected] = useState(0);
  const [zoomed, setZoomed] = useState(false);
  const [transcription, setTranscription] = useState<string | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [reviewed, setReviewed] = useState(false);
  const [busy, setBusy] = useState<'preparing' | 'reading' | 'structuring' | null>(null);
  const [error, setError] = useState('');
  const upload = useRef<HTMLInputElement>(null);
  const camera = useRef<HTMLInputElement>(null);
  const active = useRef(true);
  useEffect(() => { active.current = true; return () => { active.current = false; }; }, []);

  const updatePages = (next: NotePage[], index: number) => {
    setPages(next);
    setSelected(Math.max(0, Math.min(index, next.length - 1)));
    setTranscription(null);
    setReviewed(false);
    setZoomed(false);
    setError('');
  };

  const addPages = async (input: HTMLInputElement) => {
    const files = Array.from(input.files ?? []);
    input.value = '';
    if (!files.length || busy) return;
    if (files.length + pages.length > MAX_NOTE_PAGES) {
      setError('You can add up to five pages per note. Remove a page or choose fewer files.');
      return;
    }
    setBusy('preparing');
    setError('');
    try {
      const next = [...pages];
      // Decode one full-size phone photo at a time.
      for (const file of files) {
        next.push(await prepareNotePage(file));
        if (!active.current) return;
      }
      if (next.reduce((total, page) => total + page.bytes, 0) > MAX_NOTE_IMAGE_BYTES) {
        throw new Error('These pages total more than 6 MiB after resizing. Crop the margins or choose fewer pages.');
      }
      updatePages(next, pages.length);
    } catch (err) {
      if (active.current) setError(err instanceof Error ? err.message : 'Could not prepare this image.');
    } finally {
      if (active.current) setBusy(null);
    }
  };

  const read = async () => {
    setBusy('reading');
    setError('');
    try {
      const { data, error } = await api.functions.invoke('note-from-image', {
        body: { patientId, aiConsent: confirmed, pages: pages.map(({ url }) => ({
          mimeType: 'image/jpeg', data: url.slice(url.indexOf(',') + 1),
        })) },
      });
      if (error) throw new Error(error.message);
      if (typeof data?.content !== 'string' || !data.content.trim()) throw new Error('No transcription was returned. Check the pages and try again.');
      if (active.current) {
        setTranscription(data.content);
        setSelected(0);
        setReviewed(false);
      }
    } catch (err) {
      if (active.current) setError(err instanceof Error ? err.message : 'Could not read the pages.');
    } finally {
      if (active.current) setBusy(null);
    }
  };

  const structure = async () => {
    if (!reviewed || !transcription?.trim()) return;
    setBusy('structuring');
    setError('');
    try {
      const draft = await structureWrittenNote(transcription, patientId, 'image/upload');
      if (active.current) onDraft(draft.soap, transcription, draft.chiefComplaint);
    } catch (err) {
      if (active.current) setError(err instanceof Error ? err.message : 'Could not structure the transcription.');
    } finally {
      if (active.current) setBusy(null);
    }
  };

  return (
    <div className="space-y-4">
      <section aria-label="Read pages" className="space-y-3">
        <h3 className="font-medium">1. Read</h3>
        <p className="text-sm text-muted-foreground">Add up to five images in page order. Choose JPEG, PNG, WebP, or HEIC/HEIF if your browser supports it. For PDFs, upload an image of each page.</p>
        <div className="flex flex-wrap items-center gap-2">
          <input ref={camera} type="file" aria-label="Take photo" accept="image/*" capture="environment" hidden onChange={event => void addPages(event.currentTarget)} />
          <input ref={upload} type="file" aria-label="Upload pages" accept={NOTE_IMAGE_ACCEPT} multiple hidden onChange={event => void addPages(event.currentTarget)} />
          <Button type="button" variant="outline" disabled={!!busy || pages.length === MAX_NOTE_PAGES} onClick={() => camera.current?.click()}><Camera className="mr-2 size-4" />Take photo</Button>
          <Button type="button" variant="outline" disabled={!!busy || pages.length === MAX_NOTE_PAGES} onClick={() => upload.current?.click()}><Upload className="mr-2 size-4" />Upload</Button>
          <span role="status" className="text-sm text-muted-foreground">{busy === 'preparing' ? 'Preparing images…' : `${pages.length} / ${MAX_NOTE_PAGES} pages`}</span>
        </div>
        <ol className="flex flex-wrap gap-2">
          {pages.map((page, index) => <li key={index} className="space-y-1">
            <button type="button" aria-label={`View page ${index + 1}`} aria-pressed={selected === index}
              className="rounded-md border p-1 text-xs aria-pressed:border-primary" onClick={() => { setSelected(index); setZoomed(false); }}>
              <img alt="" src={page.url} className="h-16 w-20 object-contain" />Page {index + 1}
            </button>
            <button type="button" aria-label={`Remove page ${index + 1}`} disabled={!!busy}
              className="block w-full text-xs text-muted-foreground underline" onClick={() => updatePages(pages.filter((_, i) => i !== index), index < selected ? selected - 1 : selected)}>Remove</button>
          </li>)}
        </ol>
        {consentNotice}
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" checked={confirmed} disabled={!!busy} className="mt-1" onChange={event => setConfirmed(event.target.checked)} />
          I confirm permission to send these pages and their transcription to GPTDoc’s AI service.
        </label>
        {transcription === null && <Button type="button" disabled={!pages.length || !canRead || !confirmed || !!busy} onClick={read}>{busy === 'reading' ? 'Reading pages…' : 'Read pages'}</Button>}
      </section>
      <section aria-label="Review and structure" className="space-y-3 border-t pt-4">
        <h3 className="font-medium">2. Review and structure</h3>
        {transcription !== null && <>
          <p className="text-sm text-muted-foreground">Keep [illegible] or [?word] wherever the writing is still unclear. Changing the pages clears this transcription.</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="min-w-0 space-y-2">
              <div className="flex items-center justify-between text-sm font-medium">Source page {selected + 1}
                <button type="button" className="text-xs underline" onClick={() => setZoomed(!zoomed)}>{zoomed ? 'Fit page' : 'Zoom in'}</button>
              </div>
              <div className="max-h-96 overflow-auto rounded-md border bg-muted/30">
                <img src={pages[selected].url} alt={`Written note, page ${selected + 1}`} className={zoomed ? 'max-w-none' : 'mx-auto max-h-96 max-w-full'} />
              </div>
            </div>
            <label className="space-y-2 text-sm font-medium">Transcription
              <Textarea value={transcription} disabled={!!busy} className="min-h-60 font-normal leading-relaxed"
                onChange={event => { setTranscription(event.target.value); setReviewed(false); }} />
            </label>
          </div>
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-1" checked={reviewed} disabled={!!busy} onChange={event => setReviewed(event.target.checked)} />
            I have checked the transcription against the pages.
          </label>
          {replacesText && <p className="text-sm">The structured draft will replace the text currently in Notes.</p>}
          <Button type="button" disabled={!canRead || !confirmed || !reviewed || !transcription.trim() || !!busy} onClick={structure}>{busy === 'structuring' ? 'Structuring…' : 'Structure note'}</Button>
        </>}
      </section>
      {error && <p role="alert" className="rounded-md bg-destructive/10 p-3 text-sm text-destructive">{error}</p>}
    </div>
  );
}
