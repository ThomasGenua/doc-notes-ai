import { useEffect, useRef, useState } from 'react';
import { ChevronDown, Loader2, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';

interface WrittenNoteReviewProps {
  draft: { source: string; generatedAt: Date };
  notes: string;
  fromImage: boolean;
  linked: boolean;
  saving: boolean;
  regenerating: boolean;
  minSourceLength: number;
  onChange: (notes: string) => void;
  onRegenerate: (source: string) => void;
  onSave: () => void;
  onApprove?: () => void;
}

export function WrittenNoteReview({ draft, notes, fromImage, linked, saving, regenerating, minSourceLength,
  onChange, onRegenerate, onSave, onApprove }: WrittenNoteReviewProps) {
  const heading = useRef<HTMLHeadingElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [original, setOriginal] = useState(draft.source);
  const sourceChanged = original !== draft.source;
  const busy = saving || regenerating;
  const canSave = linked && !!notes.trim() && !sourceChanged && !busy;

  useEffect(() => {
    setOriginal(draft.source);
    setExpanded(false);
    heading.current?.focus({ preventScroll: true });
    heading.current?.scrollIntoView?.({ block: 'start', behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  }, [draft]);

  return (
    <section aria-labelledby="written-review-heading" className="space-y-4 rounded-2xl border bg-card p-4 shadow-card sm:p-6">
      <div className="space-y-1">
        <h2 id="written-review-heading" ref={heading} tabIndex={-1} className="scroll-mt-4 text-lg font-semibold">Review generated note</h2>
        <p className="text-sm text-muted-foreground">{fromImage ? 'Draft from a photo or file.' : 'AI-generated draft.'} Check the details and edit before saving.</p>
      </div>
      <div className="space-y-2">
        <Label htmlFor="notes">SOAP note</Label>
        <Textarea id="notes" rows={11} value={notes} disabled={busy} onChange={event => onChange(event.target.value)}
          className="h-[clamp(14rem,34dvh,22rem)] resize-y font-sans leading-7 sm:h-auto md:text-base md:leading-7" />
      </div>
      <div className="border-y py-1">
        <Button variant="ghost" className="min-h-11 gap-2" aria-expanded={expanded} aria-controls="written-original"
          onClick={() => setExpanded(!expanded)}><ChevronDown className={expanded ? 'size-4 rotate-180' : 'size-4'} />Edit original</Button>
        <div id="written-original" hidden={!expanded} className="space-y-2 pb-3">
          <Label htmlFor="original-text">Original text</Label>
          <Textarea id="original-text" rows={5} value={original} disabled={busy} onChange={event => setOriginal(event.target.value)} />
          <p className="text-sm text-muted-foreground">Regenerating uses this text and replaces your SOAP edits.</p>
        </div>
      </div>
      {sourceChanged && <div className="flex flex-wrap items-center gap-2 text-sm" role="status">
        Original text changed. Regenerate before saving, or
        <Button variant="link" className="h-auto p-0" disabled={busy} onClick={() => setOriginal(draft.source)}>Undo source edits</Button>
      </div>}
      {!linked && <p className="text-sm text-muted-foreground">Link a patient reference to save this note.</p>}
      <div className="flex flex-wrap gap-2">
        {onApprove && <Button variant="medical" className="min-h-11" disabled={!canSave} onClick={onApprove}>Approve and save</Button>}
        <Button variant={onApprove ? 'outline' : 'medical'} className="min-h-11" disabled={!canSave} onClick={onSave}>Save draft</Button>
        <Button variant="ghost" className="min-h-11 gap-2" disabled={!linked || busy || original.trim().length < minSourceLength} onClick={() => onRegenerate(original)}>
          {regenerating ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" />}Regenerate
        </Button>
      </div>
    </section>
  );
}
