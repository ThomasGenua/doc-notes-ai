import { useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { useWorkflowClient } from '@/lib/connectedWorkflows';
import { useUnsavedWork } from '@/hooks/useUnsavedWork';
import { unsavedWork } from '@/lib/unsavedWork';
import { pubmedQuery, type ResearchQuestion } from '@/lib/researchWorkbench';
import type { QuestionEntry } from '@/lib/researchNotebook';
import { QuestionWatch } from './ResearchWatch';
export function NotebookArchive({
  entry,
  onChanged,
}: {
  entry: { id: string; version: number; content: { archived: boolean } };
  onChanged: () => void;
}) {
  const ui = useUiTranslation(),
    client = useWorkflowClient(`research-archive:${entry.id}`),
    retry = useRef({ key: '', id: '' });
  return (
    <>
      <Button
        variant="outline"
        disabled={client.busy}
        onClick={async () => {
          const body = {
              id: entry.id,
              version: entry.version,
              archived: !entry.content.archived,
              confirmed: true,
            },
            key = JSON.stringify(body);
          if (retry.current.key !== key) retry.current = { key, id: crypto.randomUUID() };
          if (await client.run('research-notebook/archive', { ...body, mutationId: retry.current.id }))
            onChanged();
        }}
      >
        {ui(entry.content.archived ? 'Restore entry' : 'Archive entry')}
      </Button>
      {client.error && (
        <p role="alert" lang="en">
          {client.error}
        </p>
      )}
    </>
  );
}
const specialties = [
  ['Family medicine', 'primary care', 'hypertension management'],
  ['Cardiology', 'heart failure', 'pharmacotherapy'],
  ['Pediatrics', 'childhood asthma', 'inhaled therapy'],
  ['Psychiatry', 'major depressive disorder', 'psychotherapy'],
  ['Endocrinology', 'type 2 diabetes', 'cardiovascular outcomes'],
  ['Emergency medicine', 'emergency department', 'chest pain assessment'],
  ['Nephrology', 'chronic kidney disease', 'blood pressure control'],
] as const;
export function ResearchQuestions({
  scope,
  question,
  onLoad,
  onSaved,
}: {
  scope: string;
  question: ResearchQuestion;
  onLoad: (q: ResearchQuestion) => void;
  onSaved: (q: ResearchQuestion) => void;
}) {
  const ui = useUiTranslation(),
    [name, setName] = useState(''),
    [confirmed, setConfirmed] = useState(''),
    [saved, setSaved] = useState(''),
    [archived, setArchived] = useState(false);
  const client = useWorkflowClient(`research-questions:${scope}:${archived}`),
    [entries, setEntries] = useState<QuestionEntry[]>([]),
    [cursor, setCursor] = useState<string | null>(null),
    [loaded, setLoaded] = useState(false);
  const dirty = useRef(false),
    retry = useRef({ signature: '', id: '' }),
    current = useRef(''),
    latestSaved = useRef(onSaved);
  latestSaved.current = onSaved;
  const signature = JSON.stringify({ name, question });
  current.current = signature;
  async function load(next?: string) {
    const r = await client.run<{ items: QuestionEntry[]; nextCursor: string | null }>(
      'research-notebook/list',
      { kind: 'research-question', archived, ...(next ? { cursor: next } : {}) },
    );
    if (r) {
      setEntries(r.items);
      setCursor(r.nextCursor);
      setLoaded(true);
    }
  }
  async function save() {
    if (
      client.busy ||
      !name.trim() ||
      !pubmedQuery(question) ||
      confirmed !== signature ||
      saved === signature
    )
      return false;
    if (retry.current.signature !== signature) retry.current = { signature, id: crypto.randomUUID() };
    const r = await client.run('research-notebook/save-question', {
      id: retry.current.id,
      name,
      question,
      confirmed: true,
      noPatientData: true,
    });
    if (!r) return false;
    setSaved(signature);
    if (current.current === signature) {
      if (!archived) {
        const entry: QuestionEntry = {
          id: retry.current.id,
          name: name.trim(),
          version: 1,
          content: { question, archived: false },
        };
        setEntries((old) => (old.some((e) => e.id === entry.id) ? old : [entry, ...old]));
        setLoaded(true);
      }
      dirty.current = false;
      latestSaved.current(question);
      return true;
    }
    return false;
  }
  const reset = () => {
    dirty.current = false;
    setName('');
    setConfirmed('');
    setSaved('');
  };
  useUnsavedWork(`research-questions:${scope}`, {
    dirty: () => dirty.current,
    save,
    discard: async () => reset(),
    abandon: () => {
      reset();
      client.invalidate();
    },
  });
  return (
    <details className="border rounded p-3 space-y-3">
      <summary>{ui('Saved research questions')}</summary>
      <p>
        {ui('Save a general question privately. Loading it never runs a search or includes patient context.')}
      </p>
      <details className="rounded border p-2">
        <summary>{ui('Specialty watch starters')}</summary>
        <p>
          {ui(
            'Start with an empty question. Edit the English terms, save privately, then approve the exact watch.',
          )}
        </p>
        {specialties.map(([specialty, population, intervention]) => (
          <Button
            key={specialty}
            type="button"
            variant="outline"
            disabled={
              client.busy ||
              !!name ||
              !!(
                question.population ||
                question.intervention ||
                question.comparison ||
                question.outcome ||
                question.since
              ) ||
              question.design !== 'any'
            }
            onClick={() => {
              setName(specialty + ' · ' + population);
              setConfirmed('');
              dirty.current = true;
              onLoad({ population, intervention, comparison: '', outcome: '', since: '', design: 'review' });
            }}
          >
            {ui(specialty)} · <span translate="no">{population}</span>
          </Button>
        ))}
      </details>
      <fieldset disabled={client.busy} className="space-y-2">
        <label className="block">
          {ui('Question name')}
          <input
            className="block w-full border rounded p-2"
            maxLength={180}
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              setConfirmed('');
              dirty.current = true;
            }}
          />
        </label>
        <label className="block">
          <input
            type="checkbox"
            checked={confirmed === signature}
            onChange={(e) => {
              setConfirmed(e.target.checked ? signature : '');
              dirty.current = true;
            }}
          />{' '}
          {ui('This exact question contains no patient-identifying information.')}
        </label>
        <Button
          disabled={!name.trim() || !pubmedQuery(question) || confirmed !== signature || saved === signature}
          onClick={() => void save()}
        >
          {ui('Save private question')}
        </Button>
      </fieldset>
      {saved && (
        <p role="status">
          {ui(
            saved === signature
              ? 'Question saved privately.'
              : 'An earlier snapshot was saved. Current edits remain unsaved.',
          )}
        </p>
      )}
      <label className="block">
        <input
          type="checkbox"
          checked={archived}
          disabled={client.busy}
          onChange={(e) => {
            setArchived(e.target.checked);
            setEntries([]);
            setCursor(null);
            setLoaded(false);
          }}
        />{' '}
        {ui('Show archived entries')}
      </label>
      <Button variant="outline" disabled={client.busy} onClick={() => void load()}>
        {ui('Load saved questions')}
      </Button>
      {loaded && !entries.length && <p>{ui('No entries in this view.')}</p>}
      {entries.map((entry) => (
        <article key={entry.id} className="border rounded p-2 space-y-2">
          <h4 translate="no">{entry.name}</h4>
          <pre className="whitespace-pre-wrap break-words" translate="no">
            {pubmedQuery(entry.content.question)}
          </pre>
          <Button
            variant="outline"
            disabled={client.busy || entry.content.archived}
            onClick={() => void unsavedWork.request(() => onLoad(entry.content.question))}
          >
            {ui('Load question without searching')}
          </Button>{' '}
          <NotebookArchive entry={entry} onChanged={() => void load()} />
          <QuestionWatch
            entry={entry}
            onChange={(watch) =>
              setEntries((old) => old.map((e) => (e.id === entry.id ? { ...e, watch } : e)))
            }
          />
        </article>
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
    </details>
  );
}
