import { useState } from 'react';
import { ArrowRight, FileText, Quote } from 'lucide-react';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { sampleDuration, sampleDurationQuote, sampleNoteSentence } from '@/lib/sampleDuration';

/** Read-only first look. Showing the correction never marks it as reviewed or accepted. */
export function SampleCorrection({ compare = false }: { compare?: boolean }) {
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
      {compare && typeof window !== 'undefined' ? <CompareWording /> : (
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
      )}
      {compare && (
        <a href="/practice" aria-describedby="sample-visit-limits"
          className="mt-4 inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-primary underline-offset-4 hover:underline">
          {ui('Review the full sample visit')}<ArrowRight className="h-4 w-4 shrink-0" aria-hidden />
        </a>
      )}
    </div>
  </figure>;
}

/** Preview only. Opening /practice still requires the visitor's own review. */
function CompareWording() {
  const ui = useUiTranslation();
  const [version, setVersion] = useState<keyof typeof sampleDuration>('corrected');
  return (
    <div className="mt-5 border-t pt-5">
      <fieldset>
        <legend className="mb-3 text-sm font-medium">{ui('Compare the wording in the note')}</legend>
        <div className="grid grid-cols-2 gap-2 sm:gap-4">
          {(['draft', 'corrected'] as const).map(choice => (
            <label key={choice} className="flex min-w-0 cursor-pointer flex-col gap-2 rounded-xl border bg-muted/30 p-3 transition-colors hover:border-primary/70 has-[:checked]:border-primary has-[:checked]:bg-primary/5 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring sm:p-4">
              <span className="flex flex-1 items-start gap-2 text-sm">
                <input className="mt-1 shrink-0 accent-primary" type="radio" name="sample-wording" value={choice}
                  checked={version === choice} onChange={() => setVersion(choice)} />
                {choice === 'draft' ? ui('Original draft') : ui('Correction to review')}
              </span>
              {choice === 'draft'
                ? <s lang="en" translate="no" className="font-semibold decoration-destructive/80 sm:text-xl">{sampleDuration.draft}</s>
                : <span lang="en" translate="no" className="font-semibold text-primary sm:text-xl">{sampleDuration.corrected}</span>}
            </label>
          ))}
        </div>
      </fieldset>
      <p role="status" lang="en" translate="no" className="mt-4 border-l-2 border-primary/50 pl-3 text-base leading-relaxed">
        {sampleNoteSentence(version)}
      </p>
    </div>
  );
}
