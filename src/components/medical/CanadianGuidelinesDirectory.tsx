import { useState } from 'react';
import { BookMarked, Copy, ExternalLink, Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { useWorkflowClient } from '@/lib/connectedWorkflows';

export type GuidelineCategory =
  | 'all'
  | 'preventive_screening'
  | 'immunization'
  | 'infectious_disease'
  | 'ontario_cancer_screening'
  | 'drug_monograph_safety';

interface GuidelineEntry {
  id: string;
  title: string;
  publisher: string;
  jurisdiction: 'Canada' | 'Ontario';
  category: Exclude<GuidelineCategory, 'all'>;
  licence: string;
  checkedOn: string;
  scope: string;
  exclusions: string;
  url: string;
  digest: string;
}

const CATEGORIES: ReadonlyArray<{ value: GuidelineCategory; label: string }> = [
  { value: 'all', label: 'All open-licence Canadian sources' },
  { value: 'preventive_screening', label: 'CTFPHC preventive screening' },
  { value: 'ontario_cancer_screening', label: 'Ontario Health / CCO screening' },
  { value: 'immunization', label: 'PHAC immunization & NACI' },
  { value: 'infectious_disease', label: 'Canada STBBI / STI guides' },
  { value: 'drug_monograph_safety', label: 'Health Canada monographs & MedEffect' },
];

export function CanadianGuidelinesDirectory() {
  const ui = useUiTranslation();
  const client = useWorkflowClient('canadian-guidelines-directory');
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<GuidelineCategory>('all');
  const [dinLookup, setDinLookup] = useState('');
  const [items, setItems] = useState<GuidelineEntry[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const runSearch = async (nextQuery: string, nextCategory: GuidelineCategory) => {
    const res = await client.run<{ items: GuidelineEntry[] }>('research-deep/canadian-index', {
      query: nextQuery.trim(),
      category: nextCategory,
    });
    if (res?.items) {
      setItems(res.items);
      setLoaded(true);
    }
  };

  const cleanDin = dinLookup.replace(/\D/g, '');
  const monographUrl =
    cleanDin.length === 8
      ? `https://health-products.canada.ca/dpd-bdpp/dispatch-repartition?lang=eng&din=${cleanDin}`
      : 'https://health-products.canada.ca/dpd-bdpp/';

  return (
    <details
      className="rounded border p-3 space-y-3"
      onToggle={(e) => {
        if (e.currentTarget.open && !loaded && !client.busy) void runSearch(query, category);
      }}
    >
      <summary className="cursor-pointer font-semibold inline-flex items-center gap-1.5">
        <BookMarked className="h-4 w-4 text-primary" />
        {ui('Open-licence Canadian guidelines & Health Canada monographs')}
      </summary>
      <p className="text-xs text-muted-foreground">
        {ui('Searchable index of public Canadian federal and Ontario guideline entry points (CTFPHC, PHAC/NACI, Ontario Health/CCO, Health Canada DPD monographs). No patient data leaves this tab.')}
      </p>

      <div className="grid gap-2 sm:grid-cols-3">
        <input
          type="text"
          className="rounded border bg-background px-2.5 py-2 text-sm"
          maxLength={180}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={ui('Search topic (e.g. colorectal, HPV, shingles, RSV, monograph)…')}
          aria-label={ui('Search Canadian guidelines')}
        />
        <select
          className="rounded border bg-background px-2.5 py-2 text-sm"
          value={category}
          onChange={(e) => {
            const next = e.target.value as GuidelineCategory;
            setCategory(next);
            void runSearch(query, next);
          }}
          aria-label={ui('Guideline category')}
        >
          {CATEGORIES.map((c) => (
            <option key={c.value} value={c.value}>{ui(c.label)}</option>
          ))}
        </select>
        <Button type="button" variant="outline" disabled={client.busy} onClick={() => void runSearch(query, category)} className="gap-1.5">
          <Search className="h-4 w-4" />
          {ui('Filter Canadian sources')}
        </Button>
      </div>

      <div className="flex flex-wrap items-center gap-2 rounded border bg-muted/30 p-2 text-xs">
        <span className="font-medium">{ui('Direct Health Canada Product Monograph lookup (optional 8-digit DIN):')}</span>
        <input
          type="text"
          inputMode="numeric"
          maxLength={12}
          value={dinLookup}
          onChange={(e) => setDinLookup(e.target.value)}
          placeholder={ui('e.g. 02242925')}
          className="w-36 rounded border bg-background px-2 py-1 text-xs"
          aria-label={ui('DIN for Health Canada monograph')}
        />
        <a
          className="inline-flex items-center gap-1 underline font-medium"
          href={monographUrl}
          target="_blank"
          rel="noopener noreferrer"
          referrerPolicy="no-referrer"
        >
          {ui('Open Health Canada DPD')}
          <ExternalLink className="h-3 w-3" />
        </a>
      </div>

      {client.error && <p role="alert" className="text-xs text-destructive">{client.error}</p>}
      {loaded && items.length === 0 && <p className="text-xs text-muted-foreground">{ui('No matching open-licence Canadian sources found.')}</p>}

      {items.length > 0 && (
        <ul className="space-y-2">
          {items.map((entry) => (
            <li key={entry.id} className="rounded border bg-background p-2.5 text-xs space-y-1">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <a
                  href={entry.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  referrerPolicy="no-referrer"
                  className="font-semibold underline inline-flex items-center gap-1"
                  translate="no"
                >
                  {entry.title}
                  <ExternalLink className="h-3 w-3 shrink-0" />
                </a>
                <div className="flex items-center gap-1.5">
                  <Badge variant="outline" translate="no">{entry.jurisdiction}</Badge>
                  <Badge variant="secondary" translate="no">#{entry.digest}</Badge>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-6 px-2 text-xs gap-1"
                    onClick={async () => {
                      const citation = `${entry.title}. ${entry.publisher} (${entry.jurisdiction}, ${entry.licence}). Checked ${entry.checkedOn}. ${entry.url}`;
                      try {
                        await navigator.clipboard.writeText(citation);
                        setCopiedId(entry.id);
                        setTimeout(() => setCopiedId((cur) => (cur === entry.id ? null : cur)), 2000);
                      } catch {
                        // Clipboard unavailable in restricted contexts; ignore silently.
                      }
                    }}
                  >
                    <Copy className="h-3 w-3" />
                    {ui(copiedId === entry.id ? 'Copied' : 'Copy reference')}
                  </Button>
                </div>
              </div>
              <p className="text-muted-foreground">
                <span translate="no">{entry.publisher} · {entry.licence}</span> · {ui('checked {date}', { date: entry.checkedOn })}
              </p>
              <p><strong>{ui('Scope')}:</strong> <span translate="no">{entry.scope}</span></p>
              <p className="text-muted-foreground"><strong>{ui('Exclusions')}:</strong> <span translate="no">{entry.exclusions}</span></p>
            </li>
          ))}
        </ul>
      )}
    </details>
  );
}
