import { useState } from 'react';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { splitByHeadings } from '@/lib/noteTemplate';
import { noteBlocks } from '@/lib/noteRevision';
import { editProblemSection } from '@/lib/problemVisit';

export function ProblemNoteEditor({ note, headings, locks, onChange, onLock, disabled }: {
  note: string; headings: string[]; locks: string[]; onChange: (note: string) => void;
  onLock: (heading: string, locked: boolean) => void; disabled: boolean;
}) {
  const ui = useUiTranslation();
  const [error, setError] = useState(false);
  if (!noteBlocks(note, headings)) return <p role="alert" className="text-destructive text-sm">{ui('Some problem headings are missing or repeated. Review the full note; section editing and locking are unavailable.')}</p>;
  const split = splitByHeadings(note, headings);
  return <div className="space-y-3">{error && <p role="alert" className="text-sm text-destructive">{ui('Section text cannot contain another section heading.')}</p>}{headings.map((heading, index) => <section key={heading} className="rounded-lg border p-3 space-y-2">
    <div className="flex gap-2 justify-between items-center">
      <Label htmlFor={`problem-section-${index}`}>{heading}</Label>
      <label className="flex items-center gap-1 text-xs whitespace-nowrap">
        <input aria-label={`${ui('Lock section')}: ${heading}`} type="checkbox" disabled={disabled} checked={locks.includes(heading)} onChange={e => onLock(heading, e.target.checked)} />{ui('Lock section')}
      </label>
    </div>
    <Textarea id={`problem-section-${index}`} value={split.sections[heading] ?? ''} rows={3} disabled={disabled || locks.includes(heading)}
      onChange={e => {
        try { onChange(editProblemSection(note, headings, heading, e.target.value)); setError(false); }
        catch { setError(true); }
      }} />
  </section>)}</div>;
}
