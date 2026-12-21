import { useState } from 'react';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Button } from '@/components/ui/button';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { evidenceDifferences, type Guidance } from '@/lib/evidenceDifferences';
import { type LiteratureSource, citationUrl } from '@/lib/literatureReview';

import { REGION_LABELS, type ResourceRegion } from '@/lib/workspaceRegion';
import { guidelinePairs } from '@/lib/guidelineComparisons';
import { RegionalReferences } from './RegionalReferences';

// Use public bibliographic fields only. The reviewed interpretation remains
// behind the separate release checks in CanadianGuidelineComparison.
const references = [
  ...new Map(
    guidelinePairs.flatMap((pair) =>
      pair.sources.map(
        ({ url, title, jurisdiction, issuer }) => [url, { url, title, jurisdiction, issuer }] as const,
      ),
    ),
  ).values(),
];
const regions = Object.keys(REGION_LABELS) as ResourceRegion[];

function ReferenceFinder({ region }: { region: ResourceRegion }) {
  const ui = useUiTranslation();
  const [area, setArea] = useState(region);
  return (
    <details className="space-y-2 border-l-2 pl-3">
      <summary className="cursor-pointer font-medium">{ui('Find public sources by region')}</summary>
      <label className="flex flex-wrap items-center gap-2">
        {ui('Reference sources')}
        <select
          className="max-w-full rounded-md border bg-background p-2"
          value={area}
          onChange={(e) => setArea(e.target.value as ResourceRegion)}
        >
          {regions.map((r) => (
            <option key={r} value={r}>
              {ui(REGION_LABELS[r])}
            </option>
          ))}
        </select>
      </label>
      <RegionalReferences region={area} />
      {area === 'CA' && (
        <ul className="grid gap-2 sm:grid-cols-2">
          {references.map((r) => (
            <li key={r.url}>
              <a
                className="underline underline-offset-4"
                href={r.url}
                translate="no"
                target="_blank"
                rel="noopener noreferrer"
                referrerPolicy="no-referrer"
              >
                {r.jurisdiction} · {r.issuer} · {r.title}
              </a>
            </li>
          ))}
        </ul>
      )}
      <p className="text-xs">
        {ui('Check the publication date and population. Excerpts you enter are unverified.')}
      </p>
    </details>
  );
}

const empty = { jurisdiction: '', title: '', date: '', quote: '' };
export function EvidenceDifferences({
  sources,
  region,
}: {
  sources: LiteratureSource[];
  region: ResourceRegion;
}) {
  const ui = useUiTranslation();
  const [topic, setTopic] = useState('');
  const [entries, setEntries] = useState<Guidance[]>([]);
  const [review, setReview] = useState(false);
  function update(i: number, patch: Partial<Guidance>) {
    setReview(false);
    setEntries(entries.map((g, index) => (index === i ? { ...g, ...patch } : g)));
  }
  const matches = review ? evidenceDifferences(sources, entries, topic) : [];
  return (
    <details className="space-y-3 rounded-lg border p-3 text-sm">
      <summary className="cursor-pointer font-medium">{ui('Compare conflicting evidence')}</summary>
      <p>
        {ui(
          'Compare English wording in selected abstracts and pasted public guidance. No patient data. Runs locally.',
        )}
      </p>
      <ReferenceFinder region={region} />
      <label className="block">
        {ui('Shared outcome or topic')}
        <Input
          value={topic}
          maxLength={80}
          onChange={(e) => {
            setTopic(e.target.value);
            setReview(false);
          }}
        />
      </label>
      {entries.map((g, i) => (
        <fieldset key={i} className="grid min-w-0 gap-2 rounded border p-3 sm:grid-cols-2">
          <legend>
            {ui('Guideline')} {i + 1}
          </legend>
          <label>
            {ui('Region')}
            <Input
              value={g.jurisdiction}
              maxLength={80}
              onChange={(e) => update(i, { jurisdiction: e.target.value })}
            />
          </label>
          <label>
            {ui('Source')}
            <Input maxLength={180} value={g.title} onChange={(e) => update(i, { title: e.target.value })} />
          </label>
          <label>
            {ui('Date')}
            <Input type="date" value={g.date} onChange={(e) => update(i, { date: e.target.value })} />
          </label>
          <label className="sm:col-span-2">
            {ui('Supporting excerpt')}
            <Textarea
              maxLength={2500}
              value={g.quote}
              onChange={(e) => update(i, { quote: e.target.value })}
            />
          </label>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              setReview(false);
              setEntries(entries.filter((_, n) => i !== n));
            }}
          >
            {ui('Remove')}
          </Button>
        </fieldset>
      ))}
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={entries.length >= 2}
          onClick={() => {
            setReview(false);
            setEntries([...entries, empty]);
          }}
        >
          {ui('Add regional guideline')}
        </Button>
        <Button
          type="button"
          size="sm"
          disabled={
            topic.trim().length < 3 ||
            sources.length + entries.length < 2 ||
            entries.some((g) => !g.jurisdiction.trim() || !g.title.trim() || !g.date || !g.quote.trim())
          }
          onClick={() => setReview(true)}
        >
          {ui('Compare passages')}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          onClick={() => {
            setEntries([]);
            setTopic('');
            setReview(false);
          }}
        >
          {ui('Clear')}
        </Button>
      </div>
      {review && (
        <section aria-live="polite" className="space-y-2">
          <p>
            {ui('Different wording can reflect different groups, comparisons or dates. Check the originals.')}
          </p>
          {!matches.length && <p>{ui('No opposing wording detected. Agreement is unknown.')}</p>}
          {matches.map((m) => (
            <article
              key={m.key + m.direction}
              className="rounded-md border-l-4 border-primary/50 bg-muted/40 p-3 break-words"
            >
              <h4 className="font-medium">
                {m.direction === 'higher'
                  ? ui('Higher')
                  : m.direction === 'lower'
                    ? ui('Lower')
                    : m.direction === 'against'
                      ? ui('Recommends against')
                      : m.direction === 'for'
                        ? ui('Recommends')
                        : ui('Uncertain effect')}
              </h4>
              <blockquote translate="no" className="py-2">
                “{m.quote}”
              </blockquote>
              <p translate="no" className="text-xs">
                {m.pmid ? (
                  <a
                    href={citationUrl(m.pmid)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="underline"
                  >
                    {ui('PMID')} {m.pmid} · {m.title}
                  </a>
                ) : (
                  m.jurisdiction + ' · ' + m.title
                )}{' '}
                · {m.date}
              </p>
            </article>
          ))}
        </section>
      )}
    </details>
  );
}
