import { useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import type { ResourceRegion } from '@/lib/workspaceRegion';
import { CreditClaim } from './CreditClaim';
import { LearningPartnerReview } from './LearningPartnerReview';
import { Badge } from '@/components/ui/badge';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { useWorkflowClient } from '@/lib/connectedWorkflows';
import { useUnsavedWork } from '@/hooks/useUnsavedWork';
import type { LibraryItem } from '@/lib/clinicalWorkbench';
import {
  CPD_FRAMEWORK_LABELS,
  downloadLearning,
  downloadLearningCsv,
  summarizeCanadianCpd,
  type CpdFramework,
  type LearningEntry,
} from '@/lib/researchNotebook';
import { NotebookArchive } from './ResearchQuestions';

const FRAMEWORKS: readonly CpdFramework[] = [
  'none',
  'cfpc_mainpro_self_learning',
  'rcpsc_section_2_plp',
];

function LearningEditor({ source, onSaved, canadian }: { canadian: boolean; source: LibraryItem; onSaved: () => void }) {
  const ui = useUiTranslation();
  const client = useWorkflowClient(`research-learning:${source.id}`);
  const [values, setValues] = useState({
    name: '',
    question: '',
    reflection: '',
    minutes: '',
    learnedOn: '',
    cpdFramework: 'none' as CpdFramework,
    learningOutcome: '',
    practiceImpact: '',
  });
  const [confirmed, setConfirmed] = useState('');
  const [saved, setSaved] = useState('');
  const dirty = useRef(false);
  const retry = useRef({ signature: '', id: '' });
  const latestSaved = useRef(onSaved);
  latestSaved.current = onSaved;

  const signature = JSON.stringify({ values, id: source.id, hash: source.hash });
  const requiredFilled = [values.name, values.question, values.reflection, values.minutes, values.learnedOn].every((v) => v.trim());
  const valid =
    requiredFilled &&
    Number.isInteger(Number(values.minutes)) &&
    Number(values.minutes) > 0 &&
    Number(values.minutes) <= 480;

  async function save() {
    if (client.busy || !valid || confirmed !== signature || saved === signature) return false;
    if (retry.current.signature !== signature) retry.current = { signature, id: crypto.randomUUID() };
    const r = await client.run('research-notebook/save-learning', {
      id: retry.current.id,
      name: values.name,
      question: values.question,
      reflection: values.reflection,
      minutes: Number(values.minutes),
      learnedOn: values.learnedOn,
      ...(canadian && values.cpdFramework !== 'none' ? { cpdFramework: values.cpdFramework } : {}),
      ...(values.learningOutcome.trim() ? { learningOutcome: values.learningOutcome.trim() } : {}),
      ...(values.practiceImpact.trim() ? { practiceImpact: values.practiceImpact.trim() } : {}),
      libraryId: source.id,
      libraryHash: source.hash,
      confirmed: true,
      noPatientData: true,
    });
    if (!r) return false;
    dirty.current = false;
    setSaved(signature);
    latestSaved.current();
    return true;
  }

  const reset = () => {
    dirty.current = false;
    setValues({
      name: '',
      question: '',
      reflection: '',
      minutes: '',
      learnedOn: '',
      cpdFramework: 'none',
      learningOutcome: '',
      practiceImpact: '',
    });
    setConfirmed('');
    setSaved('');
  };

  useUnsavedWork(`research-learning:${source.id}`, {
    dirty: () => dirty.current,
    save,
    discard: async () => reset(),
    abandon: () => {
      reset();
      client.invalidate();
    },
  });

  return (
    <fieldset disabled={client.busy} className="min-w-0 border rounded p-3 space-y-3">
      <legend>{ui('New learning entry')}</legend>
      <p translate="no">
        {source.name} · v{source.version}
      </p>
      {canadian && <label className="block">
        {ui('Canadian CPD reflection format (optional)')}
        <select
          className="block w-full border rounded p-2 bg-background"
          value={values.cpdFramework}
          onChange={(e) => {
            setValues({ ...values, cpdFramework: e.target.value as CpdFramework });
            setConfirmed('');
            dirty.current = true;
          }}
        >
          {FRAMEWORKS.map((fw) => (
            <option key={fw} value={fw}>
              {ui(CPD_FRAMEWORK_LABELS[fw])}
            </option>
          ))}
        </select>
      </label>}
      {(
        [
          ['name', 'Entry name', 180],
          ['question', 'Learning question', 1200],
          ['reflection', 'Reflection', 4000],
          ['minutes', 'Self-reported minutes', 3],
          ['learnedOn', 'Learning date', 10],
        ] as const
      ).map(([key, label, maxLength]) => (
        <label key={key} className="block">
          {ui(label)}
          {key === 'question' || key === 'reflection' ? (
            <textarea
              className="block w-full border rounded p-2"
              maxLength={maxLength}
              value={values[key]}
              onChange={(e) => {
                setValues({ ...values, [key]: e.target.value });
                setConfirmed('');
                dirty.current = true;
              }}
            />
          ) : (
            <input
              className="block w-full border rounded p-2"
              type={key === 'learnedOn' ? 'date' : key === 'minutes' ? 'number' : 'text'}
              min={key === 'minutes' ? 1 : undefined}
              max={key === 'minutes' ? 480 : undefined}
              maxLength={maxLength}
              value={values[key]}
              onChange={(e) => {
                setValues({ ...values, [key]: e.target.value });
                setConfirmed('');
                dirty.current = true;
              }}
            />
          )}
        </label>
      ))}
      {(!canadian || values.cpdFramework !== 'none') && (
        <>
          <label className="block">
            {ui('Key learning outcome (optional)')}
            <textarea
              className="block w-full border rounded p-2"
              maxLength={1200}
              value={values.learningOutcome}
              onChange={(e) => {
                setValues({ ...values, learningOutcome: e.target.value });
                setConfirmed('');
                dirty.current = true;
              }}
            />
          </label>
          <label className="block">
            {ui('Planned practice change or confirmation (optional)')}
            <textarea
              className="block w-full border rounded p-2"
              maxLength={1200}
              value={values.practiceImpact}
              onChange={(e) => {
                setValues({ ...values, practiceImpact: e.target.value });
                setConfirmed('');
                dirty.current = true;
              }}
            />
          </label>
        </>
      )}
      <label className="block">
        <input
          type="checkbox"
          checked={confirmed === signature}
          onChange={(e) => {
            setConfirmed(e.target.checked ? signature : '');
            dirty.current = true;
          }}
        />{' '}
        {ui('I confirmed this reflection and actual time contain no patient information. No credits are claimed.')}
      </label>
      <Button disabled={!valid || confirmed !== signature || saved === signature} onClick={() => void save()}>
        {ui('Save private learning entry')}
      </Button>
      {saved === signature && <p role="status">{ui('Learning entry saved. No accredited credits awarded.')}</p>}
      {client.error && (
        <p role="alert" lang="en">
          {client.error}
        </p>
      )}
    </fieldset>
  );
}

export function ResearchLearningJournal({ source, onChoose, region = 'international' }: { region?: ResourceRegion; source: LibraryItem | null; onChoose: () => void }) {
  const ui = useUiTranslation();
  const [archived, setArchived] = useState(false);
  const client = useWorkflowClient(`research-journal:${archived}`);
  const [items, setItems] = useState<LearningEntry[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);

  async function load(next?: string) {
    const r = await client.run<{ items: LearningEntry[]; nextCursor: string | null }>('research-notebook/list', {
      kind: 'research-learning',
      archived,
      ...(next ? { cursor: next } : {}),
    });
    if (r) {
      setItems(r.items);
      setCursor(r.nextCursor);
      setLoaded(true);
    }
  }

  const cpd = summarizeCanadianCpd(items);

  return (
    <section className="min-w-0 space-y-3" aria-label={ui('Personal learning journal')}>
      <h2>{ui('Personal learning journal')}</h2>
      {region === 'CA' && <a href="/canadian-cpd-partner-review.md" download className="text-sm underline">{ui('Download Canadian CPD partner review worksheet')}</a>}
      <LearningPartnerReview/>
      <p>{ui('Private reflections and self-reported time, not accredited CME or CPD credits. Export contains only displayed entries.')}</p>
      <Button variant="outline" onClick={onChoose}>
        {ui('Choose an appraisal from the review inbox')}
      </Button>
      {source && <LearningEditor canadian={region === 'CA'} key={`${source.id}:${source.hash}`} source={source} onSaved={() => void load()} />}

      {items.length > 0 && (
        <div className="rounded border bg-muted/30 p-3 space-y-1 text-xs">
          <p className="font-semibold">{ui(region === 'CA' ? 'Canadian self-documented CPD summary (displayed entries only)' : region === 'US' ? 'US personal learning time' : region === 'GB' ? 'UK CPD reflection time' : 'Personal learning time')}</p>
          <div className="flex flex-wrap gap-2">
            <Badge variant="outline" translate="no">Total: {cpd.totalHours} hr ({cpd.totalMinutes} min)</Badge>
            {region === 'CA' && <><Badge variant="secondary" translate="no">Mainpro+ Self-Learning: {cpd.mainproSelfLearningHours} hr</Badge>
            <Badge variant="secondary" translate="no">RCPSC Section 2 PLP: {cpd.rcpscSection2Hours} hr</Badge></>}
          </div>
          <p className="text-muted-foreground">
            {ui('Totals reflect the learning time you recorded.')}
          </p>
        </div>
      )}

      <label className="block">
        <input
          type="checkbox"
          checked={archived}
          disabled={client.busy}
          onChange={(e) => {
            setArchived(e.target.checked);
            setItems([]);
            setCursor(null);
            setLoaded(false);
          }}
        />{' '}
        {ui('Show archived entries')}
      </label>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" disabled={client.busy} onClick={() => void load()}>
          {ui('Load learning entries')}
        </Button>
        <Button variant="outline" disabled={!items.length || client.busy} onClick={() => downloadLearning(items, region)}>
          {ui('Export displayed learning entries')}
        </Button>
        <Button variant="outline" disabled={!items.length || client.busy} onClick={() => downloadLearningCsv(items, region)}>
          {ui(region === 'CA' ? 'Export Canadian CPD log (.csv)' : 'Export personal learning log (.csv)')}
        </Button>
      </div>
      {loaded && !items.length && <p>{ui('No entries in this view.')}</p>}
      {items.map((entry) => (
        <details className="border rounded p-3 space-y-2" key={entry.id}>
          <summary translate="no">
            {entry.name} · {entry.content.learnedOn} · {entry.content.minutes} min
            {entry.content.cpdFramework && entry.content.cpdFramework !== 'none' ? ` · ${CPD_FRAMEWORK_LABELS[entry.content.cpdFramework]}` : ''}
          </summary>
          <p className="whitespace-pre-wrap" translate="no">
            {entry.content.question}
          </p>
          <p className="whitespace-pre-wrap" translate="no">
            {entry.content.reflection}
          </p>
          {entry.content.learningOutcome && (
            <p className="text-sm whitespace-pre-wrap" translate="no">
              Outcome: {entry.content.learningOutcome}
            </p>
          )}
          {entry.content.practiceImpact && (
            <p className="text-sm whitespace-pre-wrap" translate="no">
              Practice impact: {entry.content.practiceImpact}
            </p>
          )}
          <p translate="no">
            {entry.content.sourceName} · v{entry.content.sourceVersion}
          </p>
          {!entry.source_available && <p role="alert">{ui('Linked evidence is unavailable; this entry is not evidence approval.')}</p>}
          <a className="underline" href={entry.content.sourceUrl} target="_blank" rel="noopener noreferrer">
            {ui('Open reference')}
          </a>
          <CreditClaim entryId={entry.id} />
          <NotebookArchive entry={entry} onChanged={() => void load()} />
        </details>
      ))}
      {cursor && (
        <Button variant="outline" disabled={client.busy} onClick={() => void load(cursor)}>
          {ui('Next page')}
        </Button>
      )}
      {client.error && (
        <p role="alert" lang="en">
          {client.error}
        </p>
      )}
    </section>
  );
}
