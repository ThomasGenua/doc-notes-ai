import { useUiTranslation } from '@/hooks/useUiTranslation';
import { sampleDuration, sampleDurationQuote } from '@/lib/sampleDuration';

/** Read-only first look. Showing the correction never marks it as reviewed or accepted. */
export function SampleCorrection() {
  const ui = useUiTranslation();
  return <figure className="rounded-2xl border border-border bg-card p-5 text-left shadow-sm sm:p-7">
    <figcaption className="text-sm font-semibold text-primary">{ui('Inside the fictional sample visit')}</figcaption>
    <p className="mt-4 text-xs font-medium uppercase tracking-wide text-muted-foreground">{ui('Patient’s words')}</p>
    <blockquote lang="en" translate="no" className="mt-1 border-l-2 border-primary pl-3 text-lg">“{sampleDurationQuote}”</blockquote>
    <dl className="mt-5 grid grid-cols-2 gap-2 border-t pt-4">
      <div><dt className="text-sm text-muted-foreground">{ui('Original draft')}</dt>
        <dd lang="en" translate="no" className="mt-1 font-semibold"><s>{sampleDuration.draft}</s></dd></div>
      <div><dt className="text-sm text-muted-foreground">{ui('Correction to review')}</dt>
        <dd lang="en" translate="no" className="mt-1 font-semibold text-primary">{sampleDuration.corrected}</dd></div>
    </dl>
  </figure>;
}
