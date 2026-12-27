import { useEffect, useRef, useState } from 'react';
import { ArrowRight, CircleAlert, Download, Pencil, X } from 'lucide-react';
import {
  BILLING_EXERCISES,
  fields,
  outcomes,
  saveObservation,
  scenarios,
  summarizeBillingPilot,
  type Arm,
  type CaseId,
  type Measurement,
  type Observation,
  type PilotSheet,
} from './model';

const arms = { usual: 'Usual workflow', handoff: 'Proposed handoff' };
type Editor = { id: CaseId; arm: Arm };

function ObservationDialog({
  editor,
  sheet,
  save,
  close,
}: {
  editor: Editor;
  sheet: PilotSheet;
  save: (next: PilotSheet) => void;
  close: () => void;
}) {
  const { id, arm } = editor;
  const original = sheet.exercises.find((row) => row.id === id)![arm];
  const [status, setStatus] = useState(original.outcome);
  const [error, setError] = useState(false);
  const box = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = box.current!;
    el.showModal();
    return () => el.close();
  }, []);
  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    const row: Observation = { ...original, outcome: status };
    for (const key of Object.keys(fields) as Measurement[]) {
      const raw = values.get(key);
      row[key] =
        status !== 'OBSERVED' ? null : typeof raw === 'string' && /^\d+$/.test(raw) ? Number(raw) : null;
    }
    try {
      save(saveObservation(sheet, id, arm, row));
      close();
    } catch {
      setError(true);
    }
  }
  return (
    <dialog ref={box} aria-labelledby="entry-title" onCancel={close}>
      <form onSubmit={submit}>
        <div className="inline">
          <div>
            <small>{scenarios[id].title}</small>
            <h2 id="entry-title">{arms[arm]}</h2>
          </div>
          <button type="button" className="icon" aria-label="Cancel" onClick={close}>
            <X />
          </button>
        </div>
        <p>Use only observations from a local synthetic rehearsal. Leave all identifying details out.</p>
        <label>
          Outcome
          <select
            value={status}
            onChange={(e) => {
              setStatus(e.currentTarget.value as Observation['outcome']);
              setError(false);
            }}
          >
            {Object.entries(outcomes).map(([key, text]) => (
              <option key={key} value={key}>
                {text}
              </option>
            ))}
          </select>
        </label>
        {status === 'OBSERVED' ? (
          <>
            <div className="measurements">
              {(Object.keys(fields) as Measurement[]).map((key) => (
                <label key={key}>
                  {fields[key][0]} <small>({fields[key][1]})</small>
                  <input
                    name={key}
                    type="text"
                    inputMode="numeric"
                    pattern="[0-9]+"
                    required
                    autoComplete="off"
                    maxLength={String(fields[key][2]).length}
                    defaultValue={original[key] ?? ''}
                  />
                </label>
              ))}
            </div>
            <p>
              Use whole numbers. Exclude waiting, exact replays and acknowledgements. Count rejections as
              decisions.
            </p>
          </>
        ) : (
          <p>Saving this outcome clears any previous numbers for this observation.</p>
        )}
        {error && <p role="alert">Check the values and enter at least one second of active work.</p>}
        <button className="primary">
          Save observation
          <ArrowRight />
        </button>
      </form>
    </dialog>
  );
}

function download(sheet: PilotSheet) {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(sheet, null, 2) + '\n'], { type: 'application/json' }),
  );
  const link = document.createElement('a');
  link.download = 'billing-pilot.json';
  link.href = url;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function Worksheet({
  sheet,
  save,
  clean,
}: {
  sheet: PilotSheet;
  save: (next: PilotSheet) => void;
  clean: boolean;
}) {
  const [editor, setEditor] = useState<Editor | null>(null);
  const report = summarizeBillingPilot(sheet, sheet.revision);
  const delta = report.usualMinusHandoff;
  const difference = (n: number) => (n > 0 ? '+' + n : String(n));
  return (
    <section className="card worksheet">
      <div className="card-title">
        <h2>Local rehearsal</h2>
        <button className="quiet" disabled={!clean} onClick={() => download(sheet)}>
          <Download />
          Export worksheet
        </button>
      </div>
      <p className="intro">
        Record what you observe in each workflow. Alternate which one goes first. Playback never fills this
        sheet.{' '}
        {clean
          ? 'Export before closing or refreshing to keep your entries.'
          : 'This working copy cannot export. Build from a clean commit to enable downloads.'}
      </p>
      <div aria-live="polite">
        {report.stop ? (
          <div className="stop" role="alert">
            <CircleAlert />
            Stop and investigate the safety issue or mismatched payment history. Comparisons are hidden.
          </div>
        ) : (
          <div className="amounts">
            <div>
              <small>Matched pairs</small>
              <b>{report.matchedPairs} / 4</b>
            </div>
            <div>
              <small>Entry time saved</small>
              <b>{delta ? difference(delta.entrySeconds) + ' s' : '—'}</b>
            </div>
            <div>
              <small>Reconciliation time saved</small>
              <b>{delta ? difference(delta.reconciliationSeconds) + ' s' : '—'}</b>
            </div>
            <div>
              <small>Fewer fields retyped</small>
              <b>{delta ? difference(delta.retypedFields) : '—'}</b>
            </div>
          </div>
        )}
      </div>
      <p className="intro">
        Totals use matched pairs only. A negative value means more work with the handoff. No patient data or
        live submissions.
      </p>
      {BILLING_EXERCISES.map(({ id, task }, i) => (
        <div key={id} className="pair">
          <div>
            <strong>
              {i + 1}. {scenarios[id].title}
            </strong>
            <p>{task}</p>
          </div>
          {(Object.keys(arms) as Arm[]).map((arm) => {
            const row = sheet.exercises[i][arm];
            const reason = report.unresolved.find((o) => o.id === id && o.workflow === arm)?.reason;
            const label = reason === 'LEDGER_MISMATCH' ? 'Balance mismatch' : outcomes[row.outcome];
            const safety = reason && reason !== 'NOT_RUN' && reason !== 'BLOCKED';
            return (
              <button
                className={safety ? 'unsafe' : !reason ? 'matched' : ''}
                key={arm}
                onClick={() => setEditor({ id, arm })}
              >
                <small>{arms[arm]}</small>{' '}
                <b>
                  {label}
                  <Pencil />
                </b>{' '}
                <span className="visually-hidden">for {scenarios[id].title}</span>
              </button>
            );
          })}
        </div>
      ))}
      {editor && (
        <ObservationDialog editor={editor} sheet={sheet} save={save} close={() => setEditor(null)} />
      )}
    </section>
  );
}
