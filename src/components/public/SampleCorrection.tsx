import { ArrowRight, FileText, Quote } from 'lucide-react';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { sampleDuration, sampleDurationQuote } from '@/lib/sampleDuration';

/** Read-only first look. Showing the correction never marks it as reviewed or accepted. */
export function SampleCorrection() {
  const ui = useUiTranslation();
  return <figure className="overflow-hidden rounded-2xl border border-primary/20 bg-card text-left shadow-sm">
    <figcaption className="flex items-center gap-2 border-b border-primary/10 bg-primary/5 px-5 py-4 text-sm font-semibold text-primary sm:px-7">
      <FileText className="h-5 w-5 shrink-0" aria-hidden />{ui('Inside the fictional sample visit')}
    </figcaption>
    <div className="p-5 sm:p-7">
      <p className="flex items-center gap-2 text-xs font-medium uppercase tracking-wider text-muted-foreground">
        <Quote className="h-4 w-4" aria-hidden />{ui('Patient’s words')}
      </p>
      <blockquote lang="en" translate="no" className="mt-3 text-pretty text-xl font-medium leading-relaxed sm:text-2xl">“{sampleDurationQuote}”</blockquote>
      <dl className="mt-6 grid grid-cols-2 gap-3 border-t pt-5 sm:gap-6">
        <div className="relative self-stretch rounded-xl bg-muted/60 p-3 sm:p-4">
          <dt className="text-sm text-muted-foreground">{ui('Original draft')}</dt>
          <dd lang="en" translate="no" className="mt-2 font-semibold sm:text-xl"><s className="decoration-destructive/80">{sampleDuration.draft}</s></dd>
          <ArrowRight className="absolute -right-3 top-1/2 hidden h-6 w-6 -translate-y-1/2 translate-x-1/2 rounded-full bg-card p-1 text-muted-foreground sm:block" aria-hidden />
        </div>
        <div className="rounded-xl bg-primary/10 p-3 sm:p-4">
          <dt className="text-sm text-foreground">{ui('Correction to review')}</dt>
          <dd lang="en" translate="no" className="mt-2 font-semibold text-primary sm:text-xl">{sampleDuration.corrected}</dd>
        </div>
      </dl>
    </div>
  </figure>;
}
