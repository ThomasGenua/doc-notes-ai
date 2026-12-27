import {
  ArrowRight,
  Check,
  CircleCheck,
  ClipboardList,
  FileCheck2,
  FileLock2,
  History,
  Link2,
  ShieldCheck,
  Undo2,
} from 'lucide-react';
import { sampleNoteSentence } from '../lib/sampleDuration';
import { decisions, money, scenarios, type Action, type Demo, type Exercise, type Visit } from './model';

interface Props {
  data: Demo;
  visit: Visit;
  dispatch: (action: Action) => void;
}
const labels = ['Visit history', 'Companion history'];
const evidence = [sampleNoteSentence('corrected'), 'Companion reports shortness of breath on stairs.'];

export function Services({ data, visit, dispatch }: Props) {
  const selected = data.services.filter((s) => visit.selected.includes(s.code));
  const total = selected.reduce((sum, s) => sum + s.amount, 0);
  return (
    <>
      <section className="card">
        <div className="card-title">
          <h2>
            <FileCheck2 />
            Review services
          </h2>
          <span className="pill good">
            <Check />
            Note signed
          </span>
        </div>
        <p className="intro">
          Match each invented service to its passage in the signed note. These codes and prices are for
          practice only.
        </p>
        <div className="choices">
          {data.services.map(({ code, amount }, i) => (
            <label key={code}>
              <input
                type="checkbox"
                checked={visit.selected.includes(code)}
                onChange={() => dispatch({ toggle: code })}
              />
              <span>
                <b>{labels[i]}</b>
                <strong>{money(amount)}</strong>
                <small>{code} · 1 unit</small>
                <q>{evidence[i]}</q>
              </span>
            </label>
          ))}
        </div>
        <p className="info">
          <FileLock2 />
          The audio, note and supporting passages stay with GPTDoc.
        </p>
      </section>
      <section className="card">
        <div className="card-title">
          <h2>
            <ClipboardList />
            Request preview
          </h2>
          <span className="pill">Simulation</span>
        </div>
        <div className="packet">
          <div className="flow">
            <span>GPTDoc</span>
            <ArrowRight />
            <span>HYPE Systems</span>
          </div>
          <p>
            Proposed destination · Test account <b>{data.account}</b>
          </p>
          <div className="rows" aria-live="polite">
            {!selected.length && <p className="empty">Choose both services to prepare this example.</p>}
            {selected.map((s) => (
              <div key={s.code}>
                <b>{s.code}</b>
                <span>
                  Test diagnosis {s.diagnosis} · {s.units} unit
                </span>
                <strong>{money(s.amount)}</strong>
              </div>
            ))}
            <div className="total">
              <strong>Request total</strong>
              <strong>{money(total)}</strong>
            </div>
          </div>
          <details>
            <summary>What would be shared?</summary>
            <p>
              An approved request includes clinic and account details, health number and version, birth date,
              service date, referral if applicable, service codes, diagnoses, units, amounts and request
              identifiers. This walkthrough uses dummy data and sends nothing.
            </p>
          </details>
        </div>
        <div className="card-bottom">
          <span>{selected.length} of 2 services selected</span>
          <button className="primary" disabled={selected.length !== 2} onClick={() => dispatch('approve')}>
            Approve test request
            <ArrowRight />
          </button>
        </div>
      </section>
    </>
  );
}

const explain = {
  'mixed-correction': {
    heading: 'One service rejected',
    next: 'The second line was rejected. Review the corrected report for this same request. The first line stays paid.',
    result: 'Correction applied',
    lesson:
      'The second service is now paid. The revision replaces the prior balance and the first rejection stays in history.',
  },
  replacement: {
    heading: 'Both services rejected',
    next: 'Only a full rejection opens a replacement. Link the new request to TEST-REJECTED so the visit appears once.',
    result: 'Replacement paid',
    lesson:
      'The original request is still rejected. Its linked replacement now carries the payment for this visit.',
  },
  reduction: {
    heading: 'A lower payment arrived',
    next: 'The first report paid both lines. The revised report reduces the first service by $12.00. Review the lower amount before applying it.',
    result: 'Reduction applied',
    lesson:
      'The revised balance is lower. The initial payment remains visible for comparison. Review the difference before closing an inquiry.',
  },
  'duplicate-and-conflict': {
    heading: 'A receipt arrived twice',
    next: 'Replay the original receipt first. Then test a different payment that claims the same revision.',
    result: 'Conflict refused',
    lesson: 'Neither retry changed the balance. The second service remains rejected and requires follow-up.',
  },
};

export function Payments({
  data,
  visit,
  exercise,
  dispatch,
  next,
  worksheet,
}: Props & {
  exercise: Exercise;
  next: () => void;
  worksheet: () => void;
}) {
  const history = decisions(exercise, visit);
  const [first, update] = exercise.receipts;
  const current = history[history.length - 1]!;
  const done = visit.phase === 'done';
  const retry = visit.phase === 'replay';
  const duplicate = exercise.id === 'duplicate-and-conflict';
  const copy = explain[exercise.id];
  const delta = current.paidCents - first.paidCents;
  const requested = data.services.reduce((sum, line) => sum + line.amount, 0);
  return (
    <>
      <section className="card">
        <div className="card-title">
          <h2>
            <History />
            Payment history
          </h2>
          <span className="pill">
            {history.length} {history.length === 1 ? 'decision' : 'decisions'}
          </span>
        </div>
        <div className="amounts">
          <div>
            <small>Requested</small>
            <b>{money(requested)}</b>
          </div>
          <div>
            <small>First report</small>
            <b>{money(first.paidCents)}</b>
          </div>
          <div>
            <small>Current</small>
            <b>{money(current.paidCents)}</b>
          </div>
        </div>
        <ol className="history">
          {history.map((event, i) => (
            <li key={event.reference}>
              <div className="inline">
                <b>
                  {i === 0
                    ? 'First report'
                    : exercise.id === 'replacement'
                      ? 'Linked replacement'
                      : 'Revised report'}
                </b>
                <strong>{money(event.paidCents)}</strong>
              </div>
              <small>
                {event.reference} · Revision {event.revision}
              </small>
              {event.services.map((s) => (
                <div className="line" key={s.code}>
                  <span>{s.code}</span>
                  <span className={s.status === 'paid' ? 'green' : 'amber'}>{s.status}</span>
                  <span>{money(s.paidCents)}</span>
                </div>
              ))}
            </li>
          ))}
          {(retry || (done && duplicate)) && (
            <li className="ignored">Exact replay ignored · {money(first.paidCents)} unchanged</li>
          )}
          {done && duplicate && (
            <li className="ignored">Conflicting revision refused · {money(update.paidCents)} excluded</li>
          )}
        </ol>
        <p className="info">
          <ShieldCheck />
          Test signatures and revision rules checked locally when this demo was built.
        </p>
      </section>
      <section className="card">
        <div className="card-title">
          <h2>
            {done ? <CircleCheck /> : <Link2 />}
            {done ? 'Visit outcome' : 'Reconcile payment'}
          </h2>
          <span className={done ? 'pill good' : 'pill warning'}>{done ? 'Complete' : 'Review needed'}</span>
        </div>
        <div className="explanation">
          <h3>{done ? copy.result : retry ? 'Exact replay ignored' : copy.heading}</h3>
          <p>
            {done
              ? copy.lesson
              : retry
                ? 'The original balance is unchanged. Now try a conflicting $62.00 payment with the same revision.'
                : copy.next}
          </p>
          {done ? (
            <div className="balance">
              <small>Change since first report</small>
              <strong>
                {delta > 0 ? '+' : ''}
                {money(delta)}
              </strong>
              <p>
                {money(first.paidCents)} first <ArrowRight /> {money(current.paidCents)} current
              </p>
            </div>
          ) : (
            <div className="upcoming">
              <b>
                {retry
                  ? 'Incoming conflict'
                  : duplicate
                    ? 'Repeated report'
                    : exercise.id === 'replacement'
                      ? 'Proposed replacement'
                      : 'Incoming revision'}
              </b>
              {(duplicate && !retry ? first : update).services.map((s) => (
                <div className="line" key={s.code}>
                  <span>{s.code}</span>
                  <span>{s.status}</span>
                  <span>{money(s.paidCents)}</span>
                </div>
              ))}
              <div className="inline">
                <strong>Reported total</strong>
                <strong>{money((duplicate && !retry ? first : update).paidCents)}</strong>
              </div>
            </div>
          )}
          {done && (
            <p className="caution">Simulated payments only. Playback records no clinic observations.</p>
          )}
        </div>
        <div className="card-bottom">
          {done ? (
            <>
              <button className="quiet" onClick={worksheet}>
                Open worksheet
              </button>
              <button className="primary" onClick={next}>
                Next case
                <ArrowRight />
              </button>
            </>
          ) : (
            <>
              <span>One fictional visit</span>
              <button className="primary" onClick={() => dispatch(retry ? 'conflict' : 'resolve')}>
                {retry ? 'Test conflicting receipt' : scenarios[exercise.id].action}
                {duplicate ? <Undo2 /> : <ArrowRight />}
              </button>
            </>
          )}
        </div>
      </section>
    </>
  );
}
