import { useState } from 'react';
import { BookOpen, ExternalLink, Layers, Loader2, Save, ShieldCheck, Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Textarea } from '@/components/ui/textarea';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { useOptionalAuth } from '@/hooks/useAuth';
import { useWorkflowClient } from '@/lib/connectedWorkflows';
import { findResearchPassages, type FollowupClaim } from '@/lib/researchPassages';
import { deidentifyCaseText, type DeidentifyResult } from '@/lib/deidentifyCase';
import { DEFAULT_PROVINCE, findProvince, type ProvinceCode } from '@/lib/provinces';

type EvidenceTier = 'guideline' | 'systematic_review' | 'randomized_trial' | 'observational_or_other';

interface DeepSource {
  pmid: string;
  title: string;
  journal: string;
  date: string;
  authors: string[];
  publicationTypes: string[];
  abstract: string;
  notices: string[];
  url: string;
  hash: string;
  pmcid: string | null;
  openAccessExcerpt: string | null;
  evidenceTier: EvidenceTier;
}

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
  claims: Array<{ index: number; pmid: string; sourceType: 'abstract' | 'pmc_oa'; quote: string; statement: string }>;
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
    sources: Array<{ pmid: string; title: string; journal: string; date: string; url: string; hash: string; pmcid?: string | null; evidenceTier?: EvidenceTier }>;
    turns: Array<{ question: string; mode: 'local' | 'model' | 'deep_brief'; summary?: string; claims: FollowupClaim[] }>;
  };
}

const TIER_LABELS: Record<EvidenceTier, string> = {
  guideline: 'Guideline',
  systematic_review: 'Systematic review / Meta-analysis',
  randomized_trial: 'Randomized trial',
  observational_or_other: 'Observational / Other',
};

export function ResearchDeepWorkbench({ scope }: { scope: string }) {
  const ui = useUiTranslation();
  // Optional: this pane also renders inside standalone previews and tests.
  // Without a provider the province falls back to the default rather than throwing.
  const { user } = useOptionalAuth() ?? { user: null };
  // The app records the clinician's province in account metadata; normalise it
  // through the shared province list so an unknown or lowercase value does not
  // become a server-side 400.
  const profileProvince = typeof user?.user_metadata?.province === 'string' ? user.user_metadata.province : null;
  const province = findProvince(profileProvince)?.code ?? DEFAULT_PROVINCE;
  const ontario = province === 'ON';
  const client = useWorkflowClient(`research-deep:${scope}`);
  const [question, setQuestion] = useState('');
  const [design, setDesign] = useState<'any' | 'trial' | 'review' | 'guideline'>('any');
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
  const [odbBadges, setOdbBadges] = useState<OdbBadge[]>([]);
  const [followup, setFollowup] = useState('');
  const [turns, setTurns] = useState<Array<{ question: string; mode: 'local' | 'model' | 'deep_brief'; summary?: string; claims: FollowupClaim[] }>>([]);
  const [activeCitation, setActiveCitation] = useState<number | null>(null);

  // Saved threads (loaded on demand when expanded to avoid background requests on mount)
  const [threads, setThreads] = useState<SavedThread[]>([]);
  const [threadsLoaded, setThreadsLoaded] = useState(false);
  const [activeThreadId, setActiveThreadId] = useState<string | null>(null);
  const [activeThreadVersion, setActiveThreadVersion] = useState(0);
  const [saveNotice, setSaveNotice] = useState('');

  const loadThreads = async () => {
    const res = await client.run<{ items: SavedThread[] }>('research-deep/thread-list', { archived: false });
    if (res?.items) {
      setThreads(res.items);
      setThreadsLoaded(true);
    }
  };

  const runDeepSearch = async (overrideQuestion?: string) => {
    const q = (overrideQuestion ?? question).trim();
    if (!q || q.length < 5 || !confirmed || client.busy) return;
    setBrief(null);
    setSaveNotice('');
    const res = await client.run<{ queryUsed: string; sources: DeepSource[] }>('research-deep/deep-search', {
      question: q,
      design,
      since,
      maxResults: 8,
      includePmcOpenAccess: includeOa,
      confirmed: true,
      noPatientData: true,
    });
    if (!res) return;
    setQueryUsed(res.queryUsed);
    setSources(res.sources);
    setSelectedPmids(res.sources.filter((s) => Boolean(s.abstract)).map((s) => s.pmid));
    setTurns([]);
    setActiveThreadId(null);
    setActiveThreadVersion(0);
  };

  const runDeepBrief = async () => {
    const chosen = sources.filter((s) => selectedPmids.includes(s.pmid) && Boolean(s.abstract));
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
    setBrief(res.brief);
    if (res.brief.odbBadges.length) setOdbBadges(res.brief.odbBadges);
    setTurns((prev) => [
      ...prev,
      {
        question: question.trim(),
        mode: 'deep_brief',
        summary: res.brief.summary,
        claims: res.brief.claims.map((c) => ({ pmid: c.pmid, quote: c.quote, answer: c.statement })),
      },
    ]);
  };

  const runLocalFollowup = () => {
    const q = followup.trim();
    if (q.length < 5 || !sources.length) return;
    const chosen = sources.filter((s) => selectedPmids.includes(s.pmid));
    const augmented = chosen.map((s) => ({
      pmid: s.pmid,
      abstract: [s.abstract, s.openAccessExcerpt ?? ''].filter(Boolean).join('\n\n'),
    }));
    const claims = findResearchPassages(q, augmented);
    setTurns((prev) => [...prev, { question: q, mode: 'local', claims }]);
    setFollowup('');
  };

  const checkOdbCoverage = async () => {
    const terms = odbDrugInput
      .split(/[,;\n]+/)
      .map((t) => t.trim())
      .filter((t) => t.length >= 2)
      .slice(0, 15);
    if (!terms.length || client.busy) return;
    const res = await client.run<{ badges: OdbBadge[] }>('research-deep/odb-badges', { terms, province });
    if (res?.badges) setOdbBadges(res.badges);
  };

  const saveThread = async () => {
    if (!question.trim() || !queryUsed || !sources.length || !confirmed || client.busy) return;
    const id = activeThreadId ?? crypto.randomUUID();
    const res = await client.run<{ id: string; version: number }>('research-deep/thread-save', {
      id,
      title: question.trim().slice(0, 180),
      mode: brief ? 'deep_brief' : 'cited_chat',
      payload: {
        question: question.trim(),
        queryUsed,
        sources: sources.map(({ pmid, title, journal, date, url, hash, pmcid, evidenceTier }) => ({
          pmid,
          title,
          journal,
          date,
          url,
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
    setSaveNotice(ui('Research thread saved privately.'));
    await loadThreads();
  };

  const openThread = (t: SavedThread) => {
    setActiveThreadId(t.id);
    setActiveThreadVersion(t.version);
    setQuestion(t.payload.question);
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
    setSelectedPmids(t.payload.sources.map((s) => s.pmid));
    setBrief(null);
    setConfirmed(false);
    setSaveNotice('');
  };

  return (
    <section className="rounded-lg border p-4 space-y-4 bg-card" aria-label={ui('Cited clinical literature search and deep brief')}>
      <div className="space-y-1">
        <h3 className="text-base font-semibold flex items-center gap-2">
          <Sparkles className="h-4 w-4 text-primary" />
          {ui('Cited clinical literature search & Deep Evidence Brief')}
        </h3>
        <p className="text-xs text-muted-foreground">
          {ontario
            ? ui('Ask a general patient-free clinical question to retrieve up to 8 PubMed records plus PubMed Central Open Access excerpts, inspect verbatim citations, compare trials, and cross-check Ontario ODB formulary badges.')
            : ui('Ask a general patient-free clinical question to retrieve up to 8 PubMed records plus PubMed Central Open Access excerpts, inspect verbatim citations, compare trials, and link out to your province’s own drug formulary (Ontario ODB snapshot only).')}
        </p>
      </div>

      {/* Local browser-only PHI redaction helper */}
      <details className="rounded border bg-muted/20 p-3 space-y-2">
        <summary className="cursor-pointer text-xs font-medium inline-flex items-center gap-1.5">
          <ShieldCheck className="h-4 w-4 text-primary" />
          {ui('De-identify a lab panel or clinical vignette before searching (browser-only)')}
        </summary>
        <p className="text-xs text-muted-foreground pt-1">
          {ui('Runs locally in your browser to flag and strip common identifiers (health cards, dates, names, phones, postal codes). Always review the cleaned wording manually — automated scrubbing is not certified de-identification.')}
        </p>
        <Textarea
          rows={3}
          value={rawCase}
          onChange={(e) => { setRawCase(e.target.value); setScrubbed(null); }}
          placeholder={ui('Paste lab values or vignette here to strip direct identifiers before formulating a general question…')}
          aria-label={ui('Case text to de-identify')}
        />
        <div className="flex flex-wrap gap-2">
          <Button type="button" size="sm" variant="outline" disabled={!rawCase.trim()} onClick={() => setScrubbed(deidentifyCaseText(rawCase))}>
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
            <p className="whitespace-pre-wrap" translate="no" data-testid="deidentified-case-text">{scrubbed.cleaned}</p>
          </div>
        )}
      </details>

      {/* Main plain-question search */}
      <div className="space-y-2">
        <Textarea
          rows={2}
          maxLength={800}
          value={question}
          onChange={(e) => { setQuestion(e.target.value); setConfirmed(false); }}
          placeholder={ui('Ask a patient-free clinical question (e.g. SGLT2 inhibitors vs GLP-1 agonists for CKD progression in type 2 diabetes)…')}
          aria-label={ui('Clinical literature question')}
        />
        <div className="grid gap-2 sm:grid-cols-3">
          <select
            className="rounded border bg-background px-2.5 py-2 text-sm"
            value={design}
            onChange={(e) => { setDesign(e.target.value as typeof design); setConfirmed(false); }}
            aria-label={ui('Study design filter')}
          >
            <option value="any">{ui('Any study design')}</option>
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
            onChange={(e) => { setSince(e.target.value); setConfirmed(false); }}
            placeholder={ui('Published since year (e.g. 2020)')}
            aria-label={ui('Published since (optional)')}
          />
          <label className="flex items-center gap-2 text-xs">
            <input type="checkbox" checked={includeOa} onChange={(e) => setIncludeOa(e.target.checked)} />
            {ui('Include PMC Open Access full-text excerpts (up to 3)')}
          </label>
        </div>

        <label className="flex items-start gap-2 text-xs">
          <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
          <span>{ui('I confirmed this general clinical question contains no patient-identifying details. Retrieve matching PubMed and PMC Open Access literature.')}</span>
        </label>

        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="medical" disabled={client.busy || !confirmed || question.trim().length < 5} onClick={() => void runDeepSearch()}>
            {client.busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <BookOpen className="mr-2 h-4 w-4" />}
            {ui('Search PubMed & PMC Open Access')}
          </Button>
          {sources.length > 0 && (
            <>
              <Button type="button" variant="outline" disabled={client.busy || !confirmed || !selectedPmids.length} onClick={() => void runDeepBrief()}>
                <Layers className="mr-2 h-4 w-4" />
                {ui('Generate Deep Evidence Brief')}
              </Button>
              <Button type="button" variant="outline" disabled={client.busy || !confirmed} onClick={() => void saveThread()}>
                <Save className="mr-2 h-4 w-4" />
                {ui('Save thread privately')}
              </Button>
            </>
          )}
        </div>
      </div>

      {saveNotice && <p role="status" className="text-xs text-emerald-700 dark:text-emerald-400">{saveNotice}</p>}
      {client.error && <p role="alert" className="text-sm text-destructive">{client.error}</p>}

      {/* Deep Evidence Brief synthesis + clickable inline citations + trial comparison table */}
      {brief && (
        <div className="space-y-3 rounded-md border border-primary/30 bg-primary/5 p-3">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <h4 className="text-sm font-semibold">{ui('Deep Evidence Brief (verbatim quote-verified)')}</h4>
            <Badge variant="outline">{ui('Not a patient treatment order')}</Badge>
          </div>
          <p className="text-sm whitespace-pre-wrap leading-relaxed" translate="no">{brief.summary}</p>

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
                    [{c.index}] {ui('PMID')} {c.pmid} · {ui(c.sourceType === 'pmc_oa' ? 'PMC OA' : 'Abstract')}
                  </Button>
                ))}
              </div>
              {brief.claims
                .filter((c) => activeCitation === null || activeCitation === c.index)
                .map((c) => (
                  <div key={c.index} className="rounded border bg-background p-2 text-xs space-y-1">
                    <p className="font-medium" translate="no">[{c.index}] {c.statement}</p>
                    <blockquote className="border-l-2 border-primary/50 pl-2 text-muted-foreground" translate="no">“{c.quote}”</blockquote>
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
                      <td className="p-2 font-medium"><span translate="no">{row.studyLabel}</span> ({ui('PMID')} {row.pmid})</td>
                      <td className="p-2" translate="no">{row.design}</td>
                      <td className="p-2" translate="no">{row.population}</td>
                      <td className="p-2" translate="no">{row.intervention}</td>
                      <td className="p-2" translate="no">{row.keyOutcome}</td>
                      <td className="p-2" translate="no">{row.harmsAndLimits}</td>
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
                    onClick={() => { setQuestion(fq); setConfirmed(false); }}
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
      <div className="rounded border bg-muted/20 p-3 space-y-2">
        <p className="text-xs font-medium">
          {ontario
            ? ui('Cross-check Ontario ODB coverage badges for drugs discussed in this literature')
            : ui('Provincial drug-plan links for drugs discussed in this literature (Ontario ODB snapshot only)')}
        </p>
        <div className="flex flex-wrap gap-2">
          <input
            type="text"
            className="flex-1 min-w-[200px] rounded border bg-background px-2.5 py-1.5 text-xs"
            value={odbDrugInput}
            onChange={(e) => setOdbDrugInput(e.target.value)}
            placeholder={ui('Comma-separated drug names (e.g. empagliflozin, semaglutide, apixaban)')}
            aria-label={ontario ? ui('Drugs for Ontario ODB badge check') : ui('Drugs to look up in this province’s formulary')}
          />
          <Button type="button" size="sm" variant="outline" disabled={client.busy || !odbDrugInput.trim()} onClick={() => void checkOdbCoverage()}>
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
                      <span className="text-muted-foreground">{ui('Public formulary link not configured.')}</span>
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
                  variant={b.status === 'listed' ? 'default' : b.status === 'limited-use' ? 'secondary' : 'outline'}
                  translate="no"
                >
                  <span translate="no">{b.term}</span>:{' '}
                  {b.status === 'listed'
                    ? ui('ODB Listed')
                    : b.status === 'limited-use'
                      ? (
                        <>
                          {ui('ODB Limited Use')}
                          {b.criteriaGroup ? <span translate="no"> ({b.criteriaGroup})</span> : null}
                        </>
                      )
                      : b.status === 'non-benefit'
                        ? ui('Non-benefit (check EAP)')
                        : b.status === 'outdated'
                          ? ui('Snapshot outdated')
                          : ui('Not found in ODB')}
                </Badge>
              ),
            )}
          </div>
        )}
      </div>

      {/* Multi-turn local passage follow-up over retrieved abstracts + PMC OA */}
      {sources.length > 0 && (
        <div className="space-y-2 rounded border p-3">
          <p className="text-xs font-medium">{ui('Ask a follow-up question across retrieved abstracts & PMC Open Access excerpts')}</p>
          <div className="flex flex-wrap gap-2">
            <input
              type="text"
              className="flex-1 min-w-[220px] rounded border bg-background px-2.5 py-1.5 text-sm"
              maxLength={600}
              value={followup}
              onChange={(e) => setFollowup(e.target.value)}
              placeholder={ui('e.g. What adverse events, renal exclusions or follow-up duration were reported?')}
              aria-label={ui('Multi-turn literature follow-up')}
            />
            <Button type="button" size="sm" variant="outline" disabled={followup.trim().length < 5} onClick={runLocalFollowup}>
              {ui('Find verbatim passages')}
            </Button>
          </div>

          {turns.length > 0 && (
            <div className="space-y-2 pt-2">
              {turns.map((turn, idx) => (
                <article key={idx} className="border-l-2 border-primary/50 pl-3 space-y-1 text-xs">
                  <p className="font-semibold" translate="no">{turn.question}</p>
                  {turn.summary && <p className="whitespace-pre-wrap" translate="no">{turn.summary}</p>}
                  {turn.claims.length === 0 ? (
                    <p className="text-muted-foreground">{ui('No matching verbatim passage found in the retrieved excerpts.')}</p>
                  ) : (
                    turn.claims.map((c, cIdx) => (
                      <div key={cIdx} className="space-y-0.5">
                        {c.answer && <p translate="no">{c.answer}</p>}
                        <blockquote className="text-muted-foreground"><span translate="no">“{c.quote}”</span> — {ui('PMID')} {c.pmid}</blockquote>
                      </div>
                    ))
                  )}
                </article>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Retrieved source cards */}
      {sources.length > 0 && (
        <div className="space-y-2">
          <p className="text-xs text-muted-foreground">{ui('PubMed query')}: <span translate="no">{queryUsed}</span></p>
          {sources.map((s) => (
            <article key={s.pmid} className="rounded border p-2.5 text-xs space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <a href={s.url} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer" className="font-medium underline inline-flex items-center gap-1" translate="no">
                  {s.title}
                  <ExternalLink className="h-3 w-3 shrink-0" />
                </a>
                <div className="flex items-center gap-1.5">
                  <Badge variant="outline">{ui(TIER_LABELS[s.evidenceTier])}</Badge>
                  {s.pmcid && <Badge variant="secondary"><span translate="no">{s.pmcid}</span> · {ui('Open Access')}</Badge>}
                </div>
              </div>
              <p className="text-muted-foreground">{ui('PMID')} <span translate="no">{s.pmid} · {s.journal} · {s.date}</span></p>
              {s.openAccessExcerpt && (
                <details>
                  <summary className="cursor-pointer font-medium">{ui('PMC Open Access full-text excerpt')}</summary>
                  <p className="whitespace-pre-wrap mt-1 text-muted-foreground" translate="no">{s.openAccessExcerpt}</p>
                </details>
              )}
              {s.abstract && (
                <label className="inline-flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={selectedPmids.includes(s.pmid)}
                    onChange={(e) =>
                      setSelectedPmids((prev) =>
                        e.target.checked ? [...prev, s.pmid] : prev.filter((id) => id !== s.pmid),
                      )
                    }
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
        {!threadsLoaded && client.busy ? (
          <p className="text-xs text-muted-foreground pt-1">{ui('Loading…')}</p>
        ) : threads.length === 0 ? (
          <p className="text-xs text-muted-foreground pt-1">{ui('No saved literature threads yet.')}</p>
        ) : (
          <ul className="space-y-1.5 pt-1">
            {threads.map((t) => (
              <li key={t.id} className="flex items-center justify-between gap-2 text-xs rounded border bg-background p-2">
                <button type="button" className="text-left font-medium hover:underline" onClick={() => openThread(t)} translate="no">
                  {t.title}
                </button>
                <Badge variant="outline">{ui(t.mode === 'deep_brief' ? 'Deep Brief' : 'Cited Thread')}</Badge>
              </li>
            ))}
          </ul>
        )}
      </details>
    </section>
  );
}
