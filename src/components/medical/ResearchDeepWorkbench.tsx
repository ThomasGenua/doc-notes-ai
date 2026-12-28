import { useState } from 'react';
import {
  BookOpen,
  Copy,
  ExternalLink,
  GraduationCap,
  Layers,
  Loader2,
  Printer,
  Save,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Textarea } from '@/components/ui/textarea';
import { useUnsavedWork } from '@/hooks/useUnsavedWork';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { useWorkflowClient } from '@/lib/connectedWorkflows';
import { findResearchPassages, type FollowupClaim } from '@/lib/researchPassages';
import { deidentifyCaseText, type DeidentifyResult } from '@/lib/deidentifyCase';
import {
  formatDeepBriefCpdStarter,
  formatDeepBriefMarkdown,
  formatDeepBriefPrintHtml,
  RESEARCH_STARTER_PROMPTS,
  summarizeEvidencePyramid,
} from '@/lib/researchBriefExport';
import { type ProvinceCode } from '@/lib/provinces';

import type { ResourceRegion } from '@/lib/workspaceRegion';
import { EvidenceDifferences } from './EvidenceDifferences';
import { ResearchCollections } from './ResearchCollections';
import {
  citationRis,
  citationUrl,
  compareCitations,
  flagged,
  quoteContext,
  type PassageType,
  usable,
  type EvidenceTier,
  type LiteratureSource as DeepSource,
  type SavedCitation,
} from '@/lib/literatureReview';

type SearchRound = {
  design: 'trial' | 'guideline' | 'review' | 'any';
  query: string;
  total: number;
  pmids: string[];
};
interface OntarioOdbBadge {
  term: string;
  status: 'listed' | 'limited-use' | 'non-benefit' | 'not-found' | 'outdated';
  sampleDin: string | null;
  sampleName: string | null;
  criteriaGroup: string | null;
  effective: string | null;
}

interface ProvincialFormularyBadge {
  term: string;
  status: 'not-available-in-province';
  province: ProvinceCode;
  formularyName: string;
  publicLookupUrl: string | null;
  monographUrl: string | null;
  note: string;
}

type OdbBadge = OntarioOdbBadge | ProvincialFormularyBadge;

interface DeepBrief {
  summary: string;
  claims: Array<{
    index: number;
    pmid: string;
    sourceType: 'abstract' | 'pmc_oa';
    quote: string;
    statement: string;
  }>;
  comparisonTable: Array<{
    pmid: string;
    studyLabel: string;
    design: string;
    population: string;
    intervention: string;
    keyOutcome: string;
    harmsAndLimits: string;
    quote: string;
  }>;
  followUpQuestions: string[];
  odbBadges: OdbBadge[];
  generatedAt: string;
}

interface SavedThread {
  id: string;
  title: string;
  mode: 'cited_chat' | 'deep_brief';
  version: number;
  updated_at: string;
  payload: {
    question: string;
    queryUsed: string;
    manifest?: SearchRound[];
    selected?: string[];
    sources: Array<{
      pmid: string;
      title: string;
      journal: string;
      date: string;
      url: string;
      hash: string;
      pmcid?: string | null;
      evidenceTier?: EvidenceTier;
    }>;
    turns: Array<{
      question: string;
      mode: 'local' | 'model' | 'deep_brief';
      summary?: string;
      claims: (FollowupClaim & { sourceType?: PassageType })[];
    }>;
  };
}

const TIER_LABELS: Record<EvidenceTier, string> = {
  guideline: 'Guideline',
  systematic_review: 'Systematic review / Meta-analysis',
  randomized_trial: 'Randomized trial',
  observational_or_other: 'Observational / Other',
};

function PassageContext({
  source,
  claim,
  checked = false,
}: {
  source: DeepSource | undefined;
  claim: { quote: string; sourceType?: PassageType };
  checked?: boolean;
}) {
  const ui = useUiTranslation();
  const passage = quoteContext(source, claim.quote, claim.sourceType);
  if (!passage || !source) return <span>{ui('Quotation unavailable')}</span>;
  return (
    <details className="text-xs">
      <summary className="cursor-pointer text-primary">
        {checked && <span>{ui('Quote matched')}</span>}
        {checked && ' · '}
        {ui('View passage in context')} · {passage.type === 'abstract' ? ui('Abstract') : ui('PMC OA')}
      </summary>
      <div className="mt-2 space-y-1 rounded-md bg-muted p-3">
        <a
          className="break-words font-medium underline"
          href={citationUrl(source.pmid)}
          target="_blank"
          rel="noopener noreferrer"
          translate="no"
        >
          {source.title}
        </a>
        <p className="break-words leading-relaxed" translate="no">
          {passage.before}
          <mark>{passage.match}</mark>
          {passage.after}
        </p>
      </div>
    </details>
  );
}

export function ResearchDeepWorkbench({
  scope,
  province = null,
  region = 'international',
}: {
  scope: string;
  region?: ResourceRegion;
  province?: ProvinceCode | null;
}) {
  const ui = useUiTranslation();
  // The caller owns the auth read and passes the normalised province down, so
  // this pane still renders inside standalone previews and tests.
  const ontario = province === 'ON';
  const client = useWorkflowClient(`research-deep:${scope}`);
  const [question, setQuestion] = useState('');
  const [design, setDesign] = useState<'any' | 'trial' | 'review' | 'guideline' | 'combined'>('any');
  const [manifest, setManifest] = useState<SearchRound[]>([]);
  const [since, setSince] = useState('');
  const [includeOa, setIncludeOa] = useState(true);
  const [confirmed, setConfirmed] = useState(false);

  // De-identify helper
  const [rawCase, setRawCase] = useState('');
  const [scrubbed, setScrubbed] = useState<DeidentifyResult | null>(null);

  // Results & multi-turn thread
  const [queryUsed, setQueryUsed] = useState('');
  const [sources, setSources] = useState<DeepSource[]>([]);
  const [selectedPmids, setSelectedPmids] = useState<string[]>([]);
  const [brief, setBrief] = useState<DeepBrief | null>(null);
  const [odbDrugInput, setOdbDrugInput] = useState('');
  const [coverage, setCoverage] = useState<{ province: ProvinceCode | null; badges: OdbBadge[] } | null>(
    null,
  );
  const odbBadges = coverage?.province === province ? coverage.badges : [];
  const [followup, setFollowup] = useState('');
  const [turns, setTurns] = useState<SavedThread['payload']['turns']>([]);
  const [activeCitation, setActiveCitation] = useState<number | null>(null);

  // Saved threads (loaded on demand when expanded to avoid background requests on mount)
  const [threads, setThreads] = useState<SavedThread[]>([]);
  const [threadsLoaded, setThreadsLoaded] = useState(false);
  const [activeThreadId, setActiveThreadId] = useState<string | null>(null);
  const [activeThreadVersion, setActiveThreadVersion] = useState(0);
  const [saveNotice, setSaveNotice] = useState('');
  const [unsaved, setUnsaved] = useState(false);
  function discardDiscussion() {
    setUnsaved(false);
    setSources([]);
    setSelectedPmids([]);
    setTurns([]);
    setBrief(null);
    setBriefNotice('');
    setTierFilter('all');
    setCoverage(null);
    setManifest([]);
    setQueryUsed('');
    setQuestion('');
    setFollowup('');
    setProvider(null);
    setConfirmed(false);
    approve('');
    setActiveThreadId(null);
    setActiveThreadVersion(0);
    setSaveNotice('');
    setSnapshotOnly(false);
    setPending(null);
    setCheckedAt('');
    setRawCase('');
    setScrubbed(null);
    findSource('');
    setActiveCitation(null);
  }
  useUnsavedWork('research-discussion:' + scope, {
    dirty: () => unsaved,
    save: async () => false,
    discard: async () => discardDiscussion(),
    abandon: discardDiscussion,
  });
  function canReplace() {
    return !client.busy && (!unsaved || window.confirm(ui('Discard this research worksheet?')));
  }
  const [provider, setProvider] = useState<string | null>(null);
  const [approval, approve] = useState('');
  const [snapshotOnly, setSnapshotOnly] = useState(false);
  const [pending, setPending] = useState<DeepSource[] | null>(null);
  const [checkedAt, setCheckedAt] = useState('');
  const [archived, setArchived] = useState(false);
  const [threadTerm, findThread] = useState('');
  const [sourceTerm, findSource] = useState('');
  const [tierFilter, setTierFilter] = useState<'all' | EvidenceTier>('all');
  const [briefNotice, setBriefNotice] = useState('');
  const selected = sources.filter((s) => selectedPmids.includes(s.pmid) && usable(s));
  const pyramid = summarizeEvidencePyramid(sources);
  const prior = turns
    .filter((t) => t.mode === 'model')
    .slice(-2)
    .map((t) => t.question);
  const modelInput = {
    question: followup.trim(),
    previousQuestions: prior,
    sources: selected.map(({ pmid, hash }) => ({ pmid, hash })),
  };
  const signature = JSON.stringify({ provider, modelInput });
  const changes = pending
    ? compareCitations(
        sources,
        pending,
        turns.flatMap((t) => t.claims),
      )
    : [];
  const current = !snapshotOnly && !pending;
  const threadMatches = threads.filter((t) =>
    [t.title, t.payload.question, ...t.payload.sources.map((s) => s.title + ' ' + s.pmid)]
      .join(' ')
      .toLowerCase()
      .includes(threadTerm.trim().toLowerCase()),
  );
  const visible = sources.filter(
    (s) =>
      (tierFilter === 'all' || s.evidenceTier === tierFilter) &&
      [s.title, s.journal, s.pmid, s.abstract, s.openAccessExcerpt]
        .join(' ')
        .toLowerCase()
        .includes(sourceTerm.trim().toLowerCase()),
  );

  async function askModel() {
    if (
      !current ||
      client.busy ||
      !provider ||
      signature !== approval ||
      !selected.length ||
      selected.length > 5 ||
      turns.length >= 20 ||
      followup.trim().length < 5
    )
      return;
    approve('');
    const result = await client.run<{ claims: FollowupClaim[] }>('research/follow-up', {
      ...modelInput,
      confirmed: true,
      noPatientData: true,
    });
    if (result) {
      setUnsaved(true);
      setTurns((previous) => [
        ...previous,
        {
          question: modelInput.question,
          mode: 'model',
          claims: result.claims.map((claim) => ({ ...claim, sourceType: 'abstract' as const })),
        },
      ]);
      setFollowup('');
      setSaveNotice('');
    }
  }

  function exportReferences() {
    const text = citationRis(selected);
    if (!text || !current) return;
    const link = document.createElement('a');
    const url = URL.createObjectURL(new Blob([text], { type: 'application/x-research-info-systems' }));
    link.href = url;
    link.download = 'pubmed.ris';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function showCurrentRecords(records: DeepSource[], startNew: boolean) {
    setSources(records);
    setPending(null);
    setSnapshotOnly(false);
    setBrief(null);
    setBriefNotice('');
    setTierFilter('all');
    setCoverage(null);
    setSaveNotice('');
    setActiveCitation(null);
    setConfirmed(false);
    findSource('');
    setSelectedPmids(records.filter((s) => usable(s) && selectedPmids.includes(s.pmid)).map((s) => s.pmid));
    if (startNew) {
      setUnsaved(false);
      setTurns([]);
      setFollowup('');
      setActiveThreadId(null);
      setActiveThreadVersion(0);
    }
  }

  async function recheck() {
    if (!sources.length || client.busy) return;
    const result = await client.run<{
      sources: DeepSource[];
      retrievedAt: string;
      followupProvider?: string | null;
    }>('research-deep/reload-sources', {
      ids: sources.map((s) => s.pmid),
      includePmcOpenAccess: includeOa,
      confirmed: true,
    });
    if (!result) return;
    setProvider(result.followupProvider ?? null);
    approve('');
    setCheckedAt(result.retrievedAt);
    if (
      compareCitations(
        sources,
        result.sources,
        turns.flatMap((t) => t.claims),
      ).length
    ) {
      setPending(result.sources);
      setBrief(null);
      setConfirmed(false);
    } else showCurrentRecords(result.sources, false);
  }

  function openList(refs: SavedCitation[]) {
    if (!canReplace()) return;
    setUnsaved(false);
    setProvider(null);
    approve('');
    setSnapshotOnly(true);
    setPending(null);
    setCheckedAt('');
    setActiveThreadId(null);
    setActiveThreadVersion(0);
    setQuestion('');
    setManifest([]);
    setQueryUsed(refs.map((s) => s.pmid + '[PMID]').join(' OR '));
    setSources(
      refs.map((s) => ({
        ...s,
        journal: '',
        date: '',
        url: citationUrl(s.pmid),
        authors: [],
        publicationTypes: [],
        abstract: '',
        notices: [],
        pmcid: null,
        openAccessExcerpt: null,
        evidenceTier: 'observational_or_other',
      })),
    );
    setSelectedPmids(refs.map((s) => s.pmid));
    setBrief(null);
    setBriefNotice('');
    setTierFilter('all');
    setCoverage(null);
    setConfirmed(false);
    setTurns([]);
    setFollowup('');
    setActiveCitation(null);
    setSaveNotice('');
    findSource('');
  }

  const loadThreads = async (showArchived = archived) => {
    const res = await client.run<{ items: SavedThread[] }>('research-deep/thread-list', {
      archived: showArchived,
    });
    if (res?.items) {
      setThreads(res.items);
      setArchived(showArchived);
      setThreadsLoaded(true);
    }
  };

  const runDeepSearch = async (overrideQuestion?: string) => {
    const q = (overrideQuestion ?? question).trim();
    if (!q || q.length < 5 || !confirmed || !canReplace()) return;
    const res = await client.run<{
      queryUsed: string;
      manifest?: SearchRound[];
      sources: DeepSource[];
      followupProvider?: string | null;
    }>('research-deep/deep-search', {
      question: q,
      design,
      since,
      maxResults: 8,
      includePmcOpenAccess: includeOa,
      confirmed: true,
      noPatientData: true,
    });
    if (!res) return;
    setSnapshotOnly(false);
    setPending(null);
    setCheckedAt('');
    setActiveCitation(null);
    setFollowup('');
    findSource('');
    setUnsaved(false);
    setBrief(null);
    setBriefNotice('');
    setTierFilter('all');
    setCoverage(null);
    setSaveNotice('');
    setManifest(res.manifest ?? []);
    setQueryUsed(res.queryUsed);
    setProvider(res.followupProvider ?? null);
    approve('');
    setSources(res.sources);
    setSelectedPmids(res.sources.filter(usable).map((s) => s.pmid));
    setTurns([]);
    setActiveThreadId(null);
    setActiveThreadVersion(0);
  };

  const runDeepBrief = async () => {
    if (!current || turns.length >= 20) return;
    const chosen = selected;
    if (!chosen.length || !question.trim() || !confirmed || client.busy) return;
    const res = await client.run<{ brief: DeepBrief }>('research-deep/deep-brief', {
      question: question.trim(),
      sources: chosen.map((s) => ({
        pmid: s.pmid,
        hash: s.hash,
        ...(s.openAccessExcerpt ? { openAccessExcerpt: s.openAccessExcerpt } : {}),
      })),
      confirmed: true,
      noPatientData: true,
      province,
    });
    if (!res?.brief) return;
    setUnsaved(true);
    setBrief(res.brief);
    setSaveNotice('');
    approve('');
    setCoverage({ province, badges: res.brief.odbBadges });
    setTurns((prev) => [
      ...prev,
      {
        question: question.trim(),
        mode: 'deep_brief',
        summary: res.brief.summary,
        claims: res.brief.claims.map((c) => ({
          pmid: c.pmid,
          quote: c.quote,
          answer: c.statement,
          sourceType: c.sourceType,
        })),
      },
    ]);
  };

  const runLocalFollowup = () => {
    const q = followup.trim();
    if (q.length < 5 || !sources.length) return;
    if (!current || client.busy || turns.length >= 20 || !selected.length) return;
    const chosen = selected;
    const augmented = chosen.map((s) => ({
      pmid: s.pmid,
      abstract: [s.abstract, s.openAccessExcerpt ?? ''].filter(Boolean).join('\n\n'),
    }));
    const claims = findResearchPassages(q, augmented).map((claim) => ({
      ...claim,
      sourceType: quoteContext(
        chosen.find((s) => s.pmid === claim.pmid),
        claim.quote,
      )?.type,
    }));
    setUnsaved(true);
    setTurns((prev) => [...prev, { question: q, mode: 'local', claims }]);
    setSaveNotice('');
    approve('');
    setFollowup('');
  };

  const checkOdbCoverage = async () => {
    const terms = odbDrugInput
      .split(/[,;\n]+/)
      .map((t) => t.trim())
      .filter((t) => t.length >= 2)
      .slice(0, 15);
    if (!province || !terms.length || client.busy) return;
    const res = await client.run<{ badges: OdbBadge[] }>('research-deep/odb-badges', { terms, province });
    if (res?.badges) setCoverage({ province, badges: res.badges });
  };

  const saveThread = async () => {
    if (!current || question.trim().length < 5 || !queryUsed || !sources.length || !confirmed || client.busy)
      return;
    const id = activeThreadId ?? crypto.randomUUID();
    const res = await client.run<{ id: string; version: number }>('research-deep/thread-save', {
      id,
      title: question.trim().slice(0, 180),
      mode: turns.some((t) => t.mode === 'deep_brief') ? 'deep_brief' : 'cited_chat',
      payload: {
        question: question.trim(),
        queryUsed,
        ...(manifest.length ? { manifest } : {}),
        selected: selected.map((s) => s.pmid),
        sources: sources.map(({ pmid, title, journal, date, hash, pmcid, evidenceTier }) => ({
          pmid,
          title: title.slice(0, 500),
          journal: journal.slice(0, 240),
          date: date.slice(0, 80),
          url: citationUrl(pmid),
          hash,
          pmcid,
          evidenceTier,
        })),
        turns,
      },
      expectedVersion: activeThreadId ? activeThreadVersion : 0,
      mutationId: crypto.randomUUID(),
      confirmed: true,
      noPatientData: true,
    });
    if (!res) return;
    setActiveThreadId(res.id);
    setActiveThreadVersion(res.version);
    setUnsaved(false);
    setSaveNotice(ui('Research thread saved privately.'));
    await loadThreads(false);
  };

  const openThread = (t: SavedThread) => {
    if (!canReplace()) return;
    setUnsaved(false);
    setSnapshotOnly(true);
    setPending(null);
    setCheckedAt('');
    setFollowup('');
    setActiveCitation(null);
    findSource('');
    setProvider(null);
    approve('');
    setActiveThreadId(t.id);
    setActiveThreadVersion(t.version);
    setQuestion(t.payload.question);
    setManifest(t.payload.manifest ?? []);
    setQueryUsed(t.payload.queryUsed);
    setTurns(t.payload.turns);
    setSources(
      t.payload.sources.map((s) => ({
        ...s,
        authors: [],
        publicationTypes: [],
        abstract: '',
        notices: [],
        pmcid: s.pmcid ?? null,
        openAccessExcerpt: null,
        evidenceTier: s.evidenceTier ?? 'observational_or_other',
      })),
    );
    setSelectedPmids(t.payload.selected ?? t.payload.sources.map((s) => s.pmid));
    setBrief(null);
    setBriefNotice('');
    setTierFilter('all');
    setCoverage(null);
    setConfirmed(false);
    setSaveNotice('');
  };

  return (
    <section
      className="rounded-lg border p-4 space-y-4 bg-card"
      aria-label={ui('Cited clinical literature search and deep brief')}
    >
      <div className="space-y-1">
        <h3 className="text-base font-semibold flex items-center gap-2">
          <Sparkles className="h-4 w-4 text-primary" />
          {ui('Cited clinical literature search & Deep Evidence Brief')}
        </h3>
        <p className="text-xs text-muted-foreground">
          {!province
            ? ui('Search PubMed and open-access excerpts, inspect citations, and compare studies.')
            : ontario
              ? ui(
                  'Ask a general patient-free clinical question to retrieve up to 8 PubMed records plus PubMed Central Open Access excerpts, inspect verbatim citations, compare trials, and cross-check Ontario ODB formulary badges.',
                )
              : ui(
                  'Ask a general patient-free clinical question to retrieve up to 8 PubMed records plus PubMed Central Open Access excerpts, inspect verbatim citations, compare trials, and link out to your province’s own drug formulary (Ontario ODB snapshot only).',
                )}
        </p>
      </div>

      {/* Local browser-only PHI redaction helper */}
      <details className="rounded border bg-muted/20 p-3 space-y-2">
        <summary className="cursor-pointer text-xs font-medium inline-flex items-center gap-1.5">
          <ShieldCheck className="h-4 w-4 text-primary" />
          {ui('De-identify a lab panel or clinical vignette before searching (browser-only)')}
        </summary>
        <p className="text-xs text-muted-foreground pt-1">
          {ui(
            'Runs locally in your browser to flag and strip common identifiers (health cards, dates, names, phones, postal codes). Always review the cleaned wording manually — automated scrubbing is not certified de-identification.',
          )}
        </p>
        <Textarea
          rows={3}
          value={rawCase}
          onChange={(e) => {
            setRawCase(e.target.value);
            setScrubbed(null);
          }}
          placeholder={ui(
            'Paste lab values or vignette here to strip direct identifiers before formulating a general question…',
          )}
          aria-label={ui('Case text to de-identify')}
        />
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={!rawCase.trim()}
            onClick={() => setScrubbed(deidentifyCaseText(rawCase))}
          >
            {ui('Scan & strip identifiers locally')}
          </Button>
          {scrubbed && (
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={() => {
                setQuestion(scrubbed.cleaned.slice(0, 800));
                setConfirmed(false);
                setRawCase('');
                setScrubbed(null);
              }}
            >
              {ui('Move scrubbed wording into question box')}
            </Button>
          )}
        </div>
        {scrubbed && (
          <div className="space-y-1 rounded border bg-background p-2 text-xs">
            <p className="font-medium">
              {ui('Identifiers flagged and removed: {count}', { count: scrubbed.findings.length })}
            </p>
            <p className="whitespace-pre-wrap" translate="no" data-testid="deidentified-case-text">
              {scrubbed.cleaned}
            </p>
          </div>
        )}
      </details>

      <ResearchCollections
        key={scope}
        scope={scope}
        sources={current ? selected : []}
        busy={client.busy}
        open={openList}
      />
      <EvidenceDifferences
        key={JSON.stringify([scope, region])}
        region={region}
        sources={current ? selected : []}
      />
      {/* Main plain-question search */}
      <div className="space-y-2">
        <details className="rounded border bg-muted/15 px-3 py-2 text-xs">
          <summary className="cursor-pointer font-medium">
            {ui('Example patient-free clinical questions')}
          </summary>
          <div className="flex flex-wrap gap-1.5 pt-2">
            {RESEARCH_STARTER_PROMPTS.map((starter) => (
              <Button
                key={starter.topic}
                type="button"
                size="sm"
                variant="outline"
                disabled={client.busy}
                onClick={() => {
                  setQuestion(starter.question);
                  setConfirmed(false);
                }}
              >
                <span translate="no">
                  {starter.topic}: {starter.question}
                </span>
              </Button>
            ))}
          </div>
        </details>
        <Textarea
          rows={2}
          maxLength={800}
          value={question}
          disabled={client.busy}
          onChange={(e) => {
            setQuestion(e.target.value);
            setConfirmed(false);
          }}
          placeholder={ui(
            'Ask a patient-free clinical question (e.g. SGLT2 inhibitors vs GLP-1 agonists for CKD progression in type 2 diabetes)…',
          )}
          aria-label={ui('Clinical literature question')}
        />
        <div className="grid gap-2 sm:grid-cols-3">
          <select
            className="rounded border bg-background px-2.5 py-2 text-sm"
            value={design}
            disabled={client.busy}
            onChange={(e) => {
              setDesign(e.target.value as typeof design);
              setConfirmed(false);
            }}
            aria-label={ui('Study design filter')}
          >
            <option value="any">{ui('Any study design')}</option>
            <option value="combined">{ui('Compare four PubMed searches')}</option>
            <option value="guideline">{ui('Guideline')}</option>
            <option value="review">{ui('Systematic review')}</option>
            <option value="trial">{ui('Randomized controlled trial')}</option>
          </select>
          <input
            type="text"
            inputMode="numeric"
            maxLength={4}
            className="rounded border bg-background px-2.5 py-2 text-sm"
            value={since}
            disabled={client.busy}
            onChange={(e) => {
              setSince(e.target.value);
              setConfirmed(false);
            }}
            placeholder={ui('Published since year (e.g. 2020)')}
            aria-label={ui('Published since (optional)')}
          />
          <label className="flex items-center gap-2 text-xs">
            <input
              type="checkbox"
              checked={includeOa}
              disabled={client.busy}
              onChange={(e) => {
                setIncludeOa(e.target.checked);
                setConfirmed(false);
              }}
            />
            {ui('Include PMC Open Access full-text excerpts (up to 3)')}
          </label>
        </div>

        <label className="flex items-start gap-2 text-xs">
          <input
            type="checkbox"
            disabled={client.busy}
            checked={confirmed}
            onChange={(e) => setConfirmed(e.target.checked)}
          />
          <span>
            {ui(
              'I confirmed this general clinical question contains no patient-identifying details. Retrieve matching PubMed and PMC Open Access literature.',
            )}
          </span>
        </label>

        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="medical"
            disabled={client.busy || !confirmed || question.trim().length < 5}
            onClick={() => void runDeepSearch()}
          >
            {client.busy ? (
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            ) : (
              <BookOpen className="mr-2 h-4 w-4" />
            )}
            {ui('Search PubMed & PMC Open Access')}
          </Button>
          {sources.length > 0 && (
            <>
              <Button
                type="button"
                variant="outline"
                disabled={
                  client.busy ||
                  turns.length >= 20 ||
                  !confirmed ||
                  question.trim().length < 5 ||
                  !current ||
                  !selected.length
                }
                onClick={() => void runDeepBrief()}
              >
                <Layers className="mr-2 h-4 w-4" />
                {ui('Generate Deep Evidence Brief')}
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={client.busy || !confirmed || !current || question.trim().length < 5}
                onClick={() => void saveThread()}
              >
                <Save className="mr-2 h-4 w-4" />
                {ui('Save thread privately')}
              </Button>
            </>
          )}
        </div>
      </div>

      {saveNotice && (
        <p role="status" className="text-xs text-emerald-700 dark:text-emerald-400">
          {saveNotice}
        </p>
      )}
      {client.error && (
        <p role="alert" className="text-sm text-destructive">
          {client.error}
        </p>
      )}

      {!!sources.length && (
        <div className="space-y-2 rounded-lg border bg-muted/20 p-3 text-sm">
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" variant="outline" size="sm" disabled={client.busy} onClick={recheck}>
              {ui('Retrieve and check saved references')}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={client.busy || !current || !selected.length}
              onClick={exportReferences}
            >
              {ui('Export selected citations (RIS)')}
            </Button>
            {checkedAt && !pending && (
              <span role="status" className="text-xs">
                {ui('Checked')} · {new Date(checkedAt).toLocaleString()}
              </span>
            )}
          </div>
          <p className="text-xs text-muted-foreground">
            {ui('Retrieval sends the listed publication IDs to NCBI. Review publication notices before use.')}
          </p>
          {snapshotOnly && (
            <p role="status">
              {ui('Saved copy. Retrieve the sources to check quotations and resume research.')}
            </p>
          )}
          {pending && (
            <div role="alert" className="space-y-2 rounded border border-amber-500/50 p-2">
              <p>{ui('Sources need review. Starting a new discussion keeps the saved thread unchanged.')}</p>
              {changes.map((diff) => (
                <div key={diff.pmid}>
                  <a
                    href={citationUrl(diff.pmid)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="underline"
                  >
                    {ui('PMID')} {diff.pmid}
                  </a>
                  {diff.changed && <span> · {ui('Record changed')}</span>}
                  {diff.notice && <span> · {ui('Publication notice')}</span>}
                  {diff.missingQuote && <span> · {ui('Quotation unavailable')}</span>}
                  <p translate="no">{pending.find((s) => s.pmid === diff.pmid)?.notices.join(' · ')}</p>
                </div>
              ))}
              <Button
                type="button"
                size="sm"
                disabled={client.busy}
                onClick={() => {
                  if (canReplace()) showCurrentRecords(pending, true);
                }}
              >
                {ui('Start with current records')}
              </Button>
            </div>
          )}
        </div>
      )}

      {/* Deep Evidence Brief synthesis + clickable inline citations + trial comparison table */}
      {brief && (
        <div className="space-y-3 rounded-md border border-primary/30 bg-primary/5 p-3">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <h4 className="text-sm font-semibold">{ui('Deep Evidence Brief (verbatim quote-verified)')}</h4>
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge variant="outline">{ui('Not a patient treatment order')}</Badge>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="gap-1"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(formatDeepBriefMarkdown(question, brief, sources));
                    setBriefNotice(ui('Deep Evidence Brief copied as Markdown with citations.'));
                  } catch {
                    setBriefNotice(ui('Could not copy. Please try again.'));
                  }
                }}
              >
                <Copy className="h-3.5 w-3.5" />
                {ui('Copy brief')}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="gap-1"
                onClick={() => {
                  const win = window.open('', '_blank', 'noopener,noreferrer');
                  if (!win) {
                    setBriefNotice(ui('Pop-up blocked. Allow pop-ups or copy the brief instead.'));
                    return;
                  }
                  win.document.write(formatDeepBriefPrintHtml(question, brief, sources));
                  win.document.close();
                  win.focus();
                  win.print();
                }}
              >
                <Printer className="h-3.5 w-3.5" />
                {ui('Print / PDF')}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="gap-1"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(formatDeepBriefCpdStarter(question, brief, sources));
                    setBriefNotice(
                      ui(
                        'Canadian CPD reflection starter copied — review and paste into your Personal Learning Journal.',
                      ),
                    );
                  } catch {
                    setBriefNotice(ui('Could not copy. Please try again.'));
                  }
                }}
              >
                <GraduationCap className="h-3.5 w-3.5" />
                {ui('Copy CPD starter')}
              </Button>
            </div>
          </div>
          {briefNotice && (
            <p role="status" className="text-xs text-muted-foreground">
              {briefNotice}
            </p>
          )}
          <p className="text-sm whitespace-pre-wrap leading-relaxed" translate="no">
            {brief.summary}
          </p>

          {brief.claims.length > 0 && (
            <div className="space-y-2">
              <div className="flex flex-wrap gap-1.5">
                {brief.claims.map((c) => (
                  <Button
                    key={c.index}
                    type="button"
                    size="sm"
                    variant={activeCitation === c.index ? 'default' : 'outline'}
                    onClick={() => setActiveCitation(activeCitation === c.index ? null : c.index)}
                  >
                    [{c.index}] {ui('PMID')} {c.pmid} ·{' '}
                    {ui(c.sourceType === 'pmc_oa' ? 'PMC OA' : 'Abstract')}
                  </Button>
                ))}
              </div>
              {brief.claims
                .filter((c) => activeCitation === null || activeCitation === c.index)
                .map((c) => (
                  <div key={c.index} className="rounded border bg-background p-2 text-xs space-y-1">
                    <p className="font-medium" translate="no">
                      [{c.index}] {c.statement}
                    </p>
                    <blockquote
                      className="border-l-2 border-primary/50 pl-2 text-muted-foreground"
                      translate="no"
                    >
                      “{c.quote}”
                    </blockquote>
                    <PassageContext source={sources.find((s) => s.pmid === c.pmid)} claim={c} />
                  </div>
                ))}
            </div>
          )}

          {brief.comparisonTable.length > 0 && (
            <div className="overflow-x-auto">
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="border-b bg-muted/50 text-left">
                    <th className="p-2">{ui('Study')}</th>
                    <th className="p-2">{ui('Design')}</th>
                    <th className="p-2">{ui('Population')}</th>
                    <th className="p-2">{ui('Intervention')}</th>
                    <th className="p-2">{ui('Key outcome')}</th>
                    <th className="p-2">{ui('Harms & limits')}</th>
                  </tr>
                </thead>
                <tbody>
                  {brief.comparisonTable.map((row, idx) => (
                    <tr key={`${row.pmid}-${idx}`} className="border-b align-top">
                      <td className="p-2 font-medium">
                        <span translate="no">{row.studyLabel}</span> ({ui('PMID')} {row.pmid})
                      </td>
                      <td className="p-2" translate="no">
                        {row.design}
                      </td>
                      <td className="p-2" translate="no">
                        {row.population}
                      </td>
                      <td className="p-2" translate="no">
                        {row.intervention}
                      </td>
                      <td className="p-2" translate="no">
                        {row.keyOutcome}
                      </td>
                      <td className="p-2" translate="no">
                        {row.harmsAndLimits}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {brief.followUpQuestions.length > 0 && (
            <div className="space-y-1">
              <p className="text-xs font-medium">{ui('Suggested follow-up literature questions:')}</p>
              <div className="flex flex-wrap gap-1.5">
                {brief.followUpQuestions.map((fq, idx) => (
                  <Button
                    key={idx}
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setQuestion(fq);
                      setConfirmed(false);
                    }}
                    translate="no"
                  >
                    {fq}
                  </Button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Ontario ODB coverage, or an honest provincial link-out outside Ontario */}
      {province && (
        <div className="rounded border bg-muted/20 p-3 space-y-2">
          <p className="text-xs font-medium">
            {ontario
              ? ui('Cross-check Ontario ODB coverage badges for drugs discussed in this literature')
              : ui(
                  'Provincial drug-plan links for drugs discussed in this literature (Ontario ODB snapshot only)',
                )}
          </p>
          <div className="flex flex-wrap gap-2">
            <input
              type="text"
              className="flex-1 min-w-[200px] rounded border bg-background px-2.5 py-1.5 text-xs"
              value={odbDrugInput}
              onChange={(e) => setOdbDrugInput(e.target.value)}
              placeholder={ui('Comma-separated drug names (e.g. empagliflozin, semaglutide, apixaban)')}
              aria-label={
                ontario
                  ? ui('Drugs for Ontario ODB badge check')
                  : ui('Drugs to look up in this province’s formulary')
              }
            />
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={client.busy || !odbDrugInput.trim()}
              onClick={() => void checkOdbCoverage()}
            >
              {ontario ? ui('Check Ontario ODB badges') : ui('Show provincial formulary links')}
            </Button>
          </div>
          {odbBadges.length > 0 && (
            <div className="flex flex-wrap gap-2 pt-1">
              {odbBadges.map((b) =>
                b.status === 'not-available-in-province' ? (
                  <div key={b.term} className="w-full rounded border bg-background p-2 text-xs space-y-1">
                    <p className="font-medium">
                      <span translate="no">{b.term}</span> · <span translate="no">{b.formularyName}</span>
                    </p>
                    <p className="text-muted-foreground">
                      {ui('Ontario ODB snapshot only — not a coverage status in your province.')}
                    </p>
                    <div className="flex flex-wrap gap-3">
                      {b.publicLookupUrl ? (
                        <a
                          href={b.publicLookupUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          referrerPolicy="no-referrer"
                          className="underline inline-flex items-center gap-1"
                        >
                          {ui('Open public formulary')}
                          <ExternalLink className="h-3 w-3 shrink-0" />
                        </a>
                      ) : (
                        <span className="text-muted-foreground">
                          {ui('Public formulary link not configured.')}
                        </span>
                      )}
                      {b.monographUrl && (
                        <a
                          href={b.monographUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          referrerPolicy="no-referrer"
                          className="underline inline-flex items-center gap-1"
                        >
                          {ui('Open official monograph')}
                          <ExternalLink className="h-3 w-3 shrink-0" />
                        </a>
                      )}
                    </div>
                  </div>
                ) : (
                  <Badge
                    key={b.term}
                    variant={
                      b.status === 'listed' ? 'default' : b.status === 'limited-use' ? 'secondary' : 'outline'
                    }
                    translate="no"
                  >
                    <span translate="no">{b.term}</span>:{' '}
                    {b.status === 'listed' ? (
                      ui('ODB Listed')
                    ) : b.status === 'limited-use' ? (
                      <>
                        {ui('ODB Limited Use')}
                        {b.criteriaGroup ? <span translate="no"> ({b.criteriaGroup})</span> : null}
                      </>
                    ) : b.status === 'non-benefit' ? (
                      ui('Non-benefit (check EAP)')
                    ) : b.status === 'outdated' ? (
                      ui('Snapshot outdated')
                    ) : (
                      ui('Not found in ODB')
                    )}
                  </Badge>
                ),
              )}
            </div>
          )}
        </div>
      )}

      {/* Multi-turn local passage follow-up over retrieved abstracts + PMC OA */}
      {sources.length > 0 && (
        <div className="space-y-2 rounded border p-3">
          <p className="text-xs font-medium">
            {ui('Ask a follow-up question across retrieved abstracts & PMC Open Access excerpts')}
          </p>
          <div className="flex flex-wrap gap-2">
            <input
              type="text"
              className="flex-1 min-w-[220px] rounded border bg-background px-2.5 py-1.5 text-sm"
              maxLength={600}
              value={followup}
              disabled={client.busy}
              onChange={(e) => {
                setFollowup(e.target.value);
                approve('');
              }}
              placeholder={ui(
                'e.g. What adverse events, renal exclusions or follow-up duration were reported?',
              )}
              aria-label={ui('Multi-turn literature follow-up')}
            />
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={
                client.busy ||
                turns.length >= 20 ||
                !current ||
                !selected.length ||
                followup.trim().length < 5
              }
              onClick={runLocalFollowup}
            >
              {ui('Find verbatim passages')}
            </Button>
          </div>

          {current && provider && !!selected.length && (
            <div className="space-y-2 text-xs">
              <p>{ui('Model provider: {host}', { host: provider })}</p>
              {selected.length > 5 ? (
                <p>{ui('Select up to five abstracts for a model follow-up.')}</p>
              ) : (
                <>
                  <label className="flex items-start gap-2">
                    <input
                      type="checkbox"
                      disabled={client.busy || followup.trim().length < 5 || turns.length >= 20}
                      checked={signature === approval}
                      onChange={(e) => approve(e.target.checked ? signature : '')}
                    />
                    {ui(
                      'Send this patient-free question, up to two previous model questions, and the selected abstracts to this provider.',
                    )}
                  </label>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={approval !== signature || client.busy || turns.length >= 20}
                    onClick={askModel}
                  >
                    {ui('Ask the model about these sources')}
                  </Button>
                </>
              )}
            </div>
          )}
          {turns.length >= 20 && <p>{ui('Thread full. Save it before starting a new discussion.')}</p>}
          {turns.length > 0 && (
            <div className="space-y-2 pt-2">
              {turns.map((turn, idx) => (
                <article key={idx} className="border-l-2 border-primary/50 pl-3 space-y-1 text-xs">
                  <p className="font-semibold" translate="no">
                    {turn.question}
                  </p>
                  {turn.summary && (
                    <p className="whitespace-pre-wrap" translate="no">
                      {turn.summary}
                    </p>
                  )}
                  {turn.claims.length === 0 ? (
                    <p className="text-muted-foreground">
                      {ui('No matching verbatim passage found in the retrieved excerpts.')}
                    </p>
                  ) : (
                    turn.claims.map((c, cIdx) => (
                      <div key={cIdx} className="space-y-0.5">
                        {c.answer && <p translate="no">{c.answer}</p>}
                        <blockquote className="text-muted-foreground">
                          <span translate="no">“{c.quote}”</span> — {ui('PMID')} {c.pmid}
                        </blockquote>
                        {current && (
                          <PassageContext
                            source={sources.find((s) => s.pmid === c.pmid)}
                            claim={c}
                            checked={!!checkedAt}
                          />
                        )}
                      </div>
                    ))
                  )}
                </article>
              ))}
            </div>
          )}
        </div>
      )}

      {!!manifest.length && (
        <details open className="rounded-lg border p-3 text-sm">
          <summary className="cursor-pointer font-semibold">{ui('Compare four PubMed searches')}</summary>
          <p className="my-2 text-xs text-muted-foreground">
            {ui(
              'Search counts overlap. Up to eight unique records are retrieved across designs. Review sources before synthesis.',
            )}
          </p>
          {manifest.map((r) => (
            <details className="border-t py-2" key={r.design}>
              <summary className="cursor-pointer">
                {
                  {
                    guideline: ui('Guideline'),
                    review: ui('Systematic review'),
                    trial: ui('Randomized controlled trial'),
                    any: ui('Any study design'),
                  }[r.design]
                }{' '}
                · {r.total}
              </summary>
              <p translate="no" className="break-words text-xs">
                {r.query}
              </p>
              {r.pmids
                .filter((id) => sources.some((s) => s.pmid === id))
                .map((id) => (
                  <p key={id} translate="no" className="py-1 text-xs">
                    {id} · {sources.find((s) => s.pmid === id)?.title}
                  </p>
                ))}
            </details>
          ))}
        </details>
      )}
      {/* Retrieved source cards */}
      {sources.length > 0 && (
        <div className="space-y-2">
          <p className="text-xs text-muted-foreground">
            {ui('PubMed query')}: <span translate="no">{queryUsed}</span>
          </p>
          <div
            className="flex flex-wrap items-center gap-1.5"
            role="group"
            aria-label={ui('Filter by evidence level')}
          >
            <Button
              type="button"
              size="sm"
              variant={tierFilter === 'all' ? 'default' : 'outline'}
              aria-pressed={tierFilter === 'all'}
              onClick={() => setTierFilter('all')}
            >
              {ui('All levels')} ({sources.length})
            </Button>
            {(['guideline', 'systematic_review', 'randomized_trial', 'observational_or_other'] as const)
              .filter((tier) => pyramid[tier] > 0)
              .map((tier) => (
                <Button
                  key={tier}
                  type="button"
                  size="sm"
                  variant={tierFilter === tier ? 'default' : 'outline'}
                  aria-pressed={tierFilter === tier}
                  onClick={() => setTierFilter(tier)}
                >
                  {ui(TIER_LABELS[tier])} ({pyramid[tier]})
                </Button>
              ))}
          </div>
          <input
            type="search"
            aria-label={ui('Search within retrieved studies')}
            placeholder={ui('Search within retrieved studies')}
            className="w-full rounded border bg-background px-2 py-1.5 text-sm"
            value={sourceTerm}
            onChange={(e) => findSource(e.target.value)}
          />
          {!visible.length && <p>{ui('No matches')}</p>}
          {visible.map((s) => (
            <article key={s.pmid} className="rounded border p-2.5 text-xs space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <a
                  href={citationUrl(s.pmid)}
                  target="_blank"
                  rel="noopener noreferrer"
                  referrerPolicy="no-referrer"
                  className="font-medium underline inline-flex items-center gap-1"
                  translate="no"
                >
                  {s.title}
                  <ExternalLink className="h-3 w-3 shrink-0" />
                </a>
                <div className="flex items-center gap-1.5">
                  <Badge variant="outline">{ui(TIER_LABELS[s.evidenceTier])}</Badge>
                  {s.openAccessExcerpt && s.pmcid && (
                    <Badge variant="secondary">
                      <span translate="no">{s.pmcid}</span> · {ui('Open Access')}
                    </Badge>
                  )}
                </div>
              </div>
              <p className="text-muted-foreground">
                {ui('PMID')}{' '}
                <span translate="no">
                  {s.pmid} · {s.journal} · {s.date}
                </span>
              </p>
              {flagged(s) && (
                <div role="alert" className="rounded border border-amber-500/60 p-2">
                  <strong>{ui('Publication notice')}</strong> ·{' '}
                  <span translate="no">{[...s.publicationTypes, ...s.notices].join(' · ')}</span>
                </div>
              )}
              {s.abstract && (
                <details>
                  <summary className="cursor-pointer font-medium">{ui('Abstract')}</summary>
                  <p className="whitespace-pre-wrap pt-2 leading-relaxed" translate="no">
                    {s.abstract}
                  </p>
                </details>
              )}
              {s.openAccessExcerpt && (
                <details>
                  <summary className="cursor-pointer font-medium">
                    {ui('PMC Open Access full-text excerpt')}
                  </summary>
                  <p className="whitespace-pre-wrap mt-1 text-muted-foreground" translate="no">
                    {s.openAccessExcerpt}
                  </p>
                </details>
              )}
              {current && usable(s) && (
                <label className="inline-flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={selectedPmids.includes(s.pmid)}
                    disabled={client.busy}
                    onChange={(e) => {
                      approve('');
                      setSaveNotice('');
                      setSelectedPmids((prev) =>
                        e.target.checked ? [...prev, s.pmid] : prev.filter((id) => id !== s.pmid),
                      );
                    }}
                  />
                  {ui('Include in Deep Evidence Brief')}
                </label>
              )}
            </article>
          ))}
        </div>
      )}

      {/* Saved research threads (loaded on demand) */}
      <details
        className="rounded border p-2.5 space-y-2"
        onToggle={(e) => {
          if (e.currentTarget.open && !threadsLoaded && !client.busy) void loadThreads();
        }}
      >
        <summary className="cursor-pointer text-xs font-medium">
          {threadsLoaded
            ? ui('Saved literature threads ({count})', { count: threads.length })
            : ui('Saved literature threads')}
        </summary>
        <div className="flex flex-wrap gap-2 py-2">
          <input
            type="search"
            aria-label={ui('Search saved threads')}
            placeholder={ui('Search saved threads')}
            className="min-w-0 flex-1 rounded border bg-background px-2 py-1 text-sm"
            value={threadTerm}
            onChange={(e) => findThread(e.target.value)}
          />
          <Button
            type="button"
            disabled={client.busy}
            variant="outline"
            size="sm"
            onClick={() => loadThreads(!archived)}
          >
            {archived ? ui('Back') : ui('Archived threads')}
          </Button>
          <Button
            type="button"
            disabled={client.busy}
            variant="outline"
            size="sm"
            onClick={() => loadThreads()}
          >
            {ui('Reload')}
          </Button>
        </div>
        {!threadsLoaded && client.busy ? (
          <p className="text-xs text-muted-foreground pt-1">{ui('Loading…')}</p>
        ) : threadMatches.length === 0 ? (
          <p className="text-xs text-muted-foreground pt-1">{ui('No saved literature threads yet.')}</p>
        ) : (
          <ul className="space-y-1.5 pt-1">
            {threadMatches.map((t) => (
              <li
                key={t.id}
                className="flex items-center justify-between gap-2 text-xs rounded border bg-background p-2"
              >
                <button
                  type="button"
                  className="text-left font-medium hover:underline"
                  disabled={client.busy || archived}
                  onClick={() => openThread(t)}
                  translate="no"
                >
                  {t.title}
                </button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={client.busy}
                  onClick={async () => {
                    if (
                      await client.run('research-deep/thread-archive', {
                        id: t.id,
                        expectedVersion: t.version,
                        archived: !archived,
                        mutationId: crypto.randomUUID(),
                      })
                    ) {
                      if (t.id === activeThreadId) {
                        setActiveThreadId(null);
                        setActiveThreadVersion(0);
                      }
                      await loadThreads();
                    }
                  }}
                >
                  {archived ? ui('Restore') : ui('Archive')}
                </Button>
                <Badge variant="outline">{ui(t.mode === 'deep_brief' ? 'Deep Brief' : 'Cited Thread')}</Badge>
              </li>
            ))}
          </ul>
        )}
      </details>
    </section>
  );
}
