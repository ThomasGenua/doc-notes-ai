import { useEffect, useRef, useState } from 'react';
import { AudioLines, Check, ChevronDown, LockKeyhole, RotateCcw } from 'lucide-react';
import { Review } from './Review';
import { Payments, Services } from './Billing';
import { Worksheet } from './Worksheet';
import { advance, billingPilot, scenarios, startVisit, type Action, type Demo } from './model';

const steps = ['Review note', 'Approve request', 'Reconcile', 'Outcome'];
const phases = { draft: 0, corrected: 0, services: 1, report: 2, replay: 2, done: 3 };
const dateFormat = new Intl.DateTimeFormat('en-CA', {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
  timeZone: 'UTC',
});

export function Walkthrough({ data }: { data: Demo }) {
  const [index, setIndex] = useState(0);
  const [visits, setVisits] = useState(() => data.cases.map(startVisit));
  const [sheet, save] = useState(() => billingPilot(data.revision));
  const [worksheet, showSheet] = useState(false);
  const visit = visits[index];
  const step = phases[visit.phase];
  const exercise = data.cases[index];
  const content = useRef<HTMLDivElement>(null);
  const [iteration, restart] = useState(0);

  function dispatch(action: Action) {
    setVisits((current) =>
      current.map((v, i) => (i === index ? advance(v, action, exercise.id, data.services) : v)),
    );
    if (action === 'reset') restart((n) => n + 1);
  }
  const previous = useRef({ step, index, worksheet });
  useEffect(() => {
    const last = previous.current;
    previous.current = { step, index, worksheet };
    if (last.worksheet !== worksheet || last.index !== index) window.scrollTo(0, 0);
    else if (last.step !== step) {
      content.current?.focus({ preventScroll: true });
      if (window.innerWidth <= 800) content.current?.scrollIntoView({ block: 'start' });
      else window.scrollTo(0, 0);
    }
  }, [step, index, worksheet]);
  const props = { data, visit, dispatch };
  return (
    <>
      <header>
        <div className="wrap bar">
          <div className="brand">
            <span>
              <AudioLines />
            </span>
            GPTDoc
          </div>
          <nav aria-label="Meeting tools">
            <button aria-current={!worksheet ? 'page' : undefined} onClick={() => showSheet(false)}>
              Walkthrough
            </button>
            <button aria-current={worksheet ? 'page' : undefined} onClick={() => showSheet(true)}>
              Pilot worksheet
            </button>
          </nav>
          <span className="offline">
            <LockKeyhole />
            Offline demo
          </span>
        </div>
      </header>
      <main className="wrap">
        <div className="heading">
          <div>
            <div className="kicker">
              Ontario <span>/</span> Proposed HYPE Systems handoff
            </div>
            <h1>{worksheet ? 'Pilot worksheet' : 'From visit to payment'}</h1>
          </div>
          {!worksheet && (
            <div className="switcher">
              <label>
                <span>Scenario</span>
                <select
                  aria-label="Scenario"
                  value={index}
                  onChange={(e) => setIndex(Number(e.currentTarget.value))}
                >
                  {data.cases.map((c, i) => (
                    <option key={c.id} value={i}>
                      {scenarios[c.id].title}
                    </option>
                  ))}
                </select>
                <ChevronDown />
              </label>
              <button
                type="button"
                className="icon"
                title="Restart this case"
                aria-label="Restart this case"
                onClick={() => dispatch('reset')}
              >
                <RotateCcw />
              </button>
            </div>
          )}
        </div>
        {worksheet ? (
          <Worksheet sheet={sheet} save={save} clean={data.clean} />
        ) : (
          <>
            <ol className="steps" aria-label="Visit progress">
              {steps.map((name, i) => (
                <li
                  key={name}
                  aria-current={step === i ? 'step' : undefined}
                  className={step > i ? 'complete' : ''}
                >
                  <span>{step > i ? <Check aria-label="Completed" /> : i + 1}</span>
                  {name}
                </li>
              ))}
            </ol>
            <div className="identity">
              <b>{data.name}</b>
              <span>Fictional visit</span>
              <span>{dateFormat.format(new Date(exercise.day))}</span>
            </div>
            <div className="workspace" ref={content} tabIndex={-1} role="region" aria-label={steps[step]}>
              {step === 0 ? (
                <Review
                  data={data}
                  key={index + '-' + iteration}
                  corrected={visit.phase === 'corrected'}
                  dispatch={dispatch}
                />
              ) : step === 1 ? (
                <Services {...props} />
              ) : (
                <Payments
                  {...props}
                  exercise={exercise}
                  next={() => setIndex((index + 1) % data.cases.length)}
                  worksheet={() => showSheet(true)}
                />
              )}
            </div>
          </>
        )}
      </main>
      <footer className="wrap">
        <span>Simulation only. No live HYPE connection, patient records or claim submissions.</span>
        <span>{data.clean ? 'Build ' + data.revision.slice(0, 8) : 'Working copy'} · CAD</span>
      </footer>
    </>
  );
}
