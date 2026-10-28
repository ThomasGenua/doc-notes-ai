// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { NoteSupplement } from '@/lib/noteSupplement';
import type { GroundingCheckpoint } from '@/lib/groundingCheckpoint';

const invoke = vi.fn();
const contextPost=vi.fn();
vi.mock('@/lib/api/client', () => ({
  apiPost: (...args: unknown[]) => contextPost(...args),
  api: { functions: { invoke: (...a: unknown[]) => invoke(...a) } },
}));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: vi.fn() }) }));

const { NoteGroundingPanel } = await import('./NoteGroundingPanel');

const TRANSCRIPT =
  'Doctor: any chest pain? Patient: no chest pain at all, but my right knee hurts since Tuesday.';

const CHART = 'Allergies: penicillin — rash. Active problems: hypertension.';

const NOTE = ['Subjective', 'Right knee pain since Tuesday.', '', 'Plan', 'Review in one week.'].join(
  '\n',
);

const HEADINGS = ['Subjective', 'Plan'];

const supplement = (over: Partial<NoteSupplement> & { id: string; body: string }): NoteSupplement => ({
  kind: 'finding',
  targetSection: null,
  createdAt: new Date('2026-03-04T15:00:00Z'),
  appliedAt: new Date('2026-03-04T15:01:00Z'),
  ...over,
});

// Block bodies on purpose: an arrow returning the mock hands vitest a
// function it treats as a teardown callback.
beforeEach(() => {
  invoke.mockReset();
  contextPost.mockReset();
});
afterEach(() => {
  cleanup();
});

async function check() {
  fireEvent.click(screen.getByRole('button', { name: /check (note|again)/i }));
  await waitFor(() => expect(invoke).toHaveBeenCalled());
}

/** Opens a finding's detail by clicking its row. */
async function open(statement: string | RegExp) {
  const row = await screen.findByText(statement);
  fireEvent.click(row.closest('button')!);
}

describe('NoteGroundingPanel — patient-reported source isolation',()=>{
  const selection={id:'intake',appointmentId:'visit',hash:'current-hash',fields:['concerns' as const]};
  it('waits for the exact intake context and sends identifiers, not client-supplied patient answers',async()=>{
    let resolve!:(result:unknown)=>void;
    contextPost.mockImplementationOnce(()=>new Promise(done=>{resolve=done;}));
    const sentence='Patient reports knee pain before the visit.';
    invoke.mockResolvedValue({data:{claims:[{text:sentence,status:'intake',section:'subjective',evidence:'Knee pain before the visit.'}]},error:null});
    render(<NoteGroundingPanel patientId="patient" appointmentId="visit" intakeSelection={selection} aiConsented transcript={TRANSCRIPT} note={sentence}/>);
    expect((screen.getByRole('button',{name:'Check note'}) as HTMLButtonElement).disabled).toBe(true);
    await act(async()=>resolve({data:{context:{intakeId:'intake',submittedAt:'2026-10-11T10:00:00Z',answers:{concerns:'Knee pain before the visit.'}}}}));
    await check();
    expect(invoke.mock.calls[0][1].body.intakeSelection).toEqual(selection);
    expect(invoke.mock.calls[0][1].body.intakeContext).toBeUndefined();
    await screen.findByText('Patient-reported — verify attribution');
    expect(screen.queryByText(/No issues flagged across/)).toBeNull();
  });
  it('keeps checking disabled after context failure and offers an explicit retry',async()=>{
    contextPost.mockResolvedValue({error:{message:'Patient report could not be loaded.'}});
    render(<NoteGroundingPanel patientId="patient" appointmentId="visit" intakeSelection={selection} aiConsented transcript={TRANSCRIPT} note={NOTE}/>);
    await screen.findByText('Patient report could not be loaded.');
    expect((screen.getByRole('button',{name:'Check note'}) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button',{name:'Reload patient report'}));await waitFor(()=>expect(contextPost).toHaveBeenCalledTimes(2));
    expect(invoke).not.toHaveBeenCalled();
  });
});

describe('NoteGroundingPanel — the check itself', () => {
  it('does not report a pass when the model returned no claims for a real note', async () => {
    invoke.mockResolvedValue({ data: { claims: [] }, error: null });
    render(<NoteGroundingPanel aiConsented transcript={TRANSCRIPT} note={NOTE} />);
    await check();

    await screen.findByText(/check inconclusive/i);
    expect(screen.queryByText(/no issues flagged/i)).toBeNull();
  });

  it('does not report a pass when the response is malformed', async () => {
    invoke.mockResolvedValue({ data: 'not json at all', error: null });
    render(<NoteGroundingPanel aiConsented transcript={TRANSCRIPT} note={NOTE} />);
    await check();

    await screen.findByText(/check inconclusive/i);
  });

  it('says nothing was flagged, without claiming the note is correct', async () => {
    invoke.mockResolvedValue({
      data: {
        claims: [
          {
            text: 'Right knee pain since Tuesday.',
            section: 'subjective',
            status: 'supported',
            evidence: 'my right knee hurts since Tuesday',
          },
        ],
      },
      error: null,
    });
    render(<NoteGroundingPanel aiConsented transcript={TRANSCRIPT} note={NOTE} />);
    await check();

    await screen.findByText(/no issues flagged/i);
    expect(screen.queryByText(/does not establish correctness/i)).toBeTruthy();
  });

  it('keeps a contradiction whose quote could not be verified, and says the citation failed', async () => {
    invoke.mockResolvedValue({
      data: {
        claims: [
          {
            text: 'Reports chest pain.',
            section: 'subjective',
            status: 'contradicted',
            evidence: 'patient described crushing chest pain',
          },
        ],
      },
      error: null,
    });
    render(<NoteGroundingPanel aiConsented transcript={TRANSCRIPT} note={NOTE} />);
    await check();

    // The warning survives a bad citation; the fabricated words do not.
    await open('Reports chest pain.');
    await screen.findByText(/source could not be verified/i);
    await screen.findByText(/the warning may still be right; the citation is not/i);
    expect(screen.queryByText(/crushing chest pain/)).toBeNull();
  });
});

describe('NoteGroundingPanel — findings and their sources', () => {
  const withFindings = {
    data: {
      claims: [
        {
          text: 'Blood pressure is well controlled.',
          section: 'objective',
          status: 'contradicted',
          evidence: 'Active problems: hypertension',
        },
        { text: 'Ibuprofen 400 mg three times daily.', section: 'plan', status: 'unsupported', evidence: '' },
      ],
      omissions: [
        { summary: 'Penicillin allergy is on the chart.', quote: 'no chest pain at all', category: 'allergy' },
      ],
    },
    error: null,
  };

  it('shows the source passage, attributed to the source it is actually in', async () => {
    invoke.mockResolvedValue(withFindings);
    render(<NoteGroundingPanel aiConsented transcript={TRANSCRIPT} note={NOTE} chartContext={CHART} />);
    await check();

    await open('Blood pressure is well controlled.');
    // Attributed to the CHART, which is where those words live — not to the
    // transcript the model was mostly reading.
    await screen.findByText('Chart material');
    await screen.findByText(/Chart material available when the note was written/i);
  });

  it('attributes a quote to the clinician addition it came from', async () => {
    invoke.mockResolvedValue({
      data: {
        claims: [
          {
            text: 'Chest clear on examination.',
            section: 'objective',
            status: 'contradicted',
            evidence: 'chest was clear with no added sounds',
          },
        ],
      },
      error: null,
    });
    render(
      <NoteGroundingPanel aiConsented
        transcript={TRANSCRIPT}
        note={NOTE}
        supplements={[supplement({ id: 's1', body: 'The chest was clear with no added sounds.' })]}
        clinicianName="Dr Okafor"
      />,
    );
    await check();

    await open('Chest clear on examination.');
    await screen.findByText('Clinician addition');
    // The date and author travel with it, so it cannot be read as something
    // the patient said in the room.
    expect(screen.getByText(/Dr Okafor/)).toBeTruthy();
  });

  it('says plainly that an unsupported line has no source, rather than reporting a failure', async () => {
    invoke.mockResolvedValue(withFindings);
    render(<NoteGroundingPanel aiConsented transcript={TRANSCRIPT} note={NOTE} chartContext={CHART} />);
    await check();

    await open('Ibuprofen 400 mg three times daily.');
    await screen.findByText(/This is a finding, not a loading error/i);
  });

  it('offers an occurrence stepper instead of guessing which repeat was meant', async () => {
    const repeated = 'Patient: no chest pain at rest. Doctor: still no chest pain at rest today?';
    invoke.mockResolvedValue({
      data: {
        claims: [
          {
            text: 'Denies chest pain.',
            section: 'subjective',
            status: 'contradicted',
            evidence: 'no chest pain at rest',
          },
        ],
      },
      error: null,
    });
    render(<NoteGroundingPanel aiConsented transcript={repeated} note={NOTE} />);
    await check();

    await open('Denies chest pain.');
    await screen.findByText('Appears 2 times');
    await screen.findByText(/showing 1 of 2/i);
  });

  it('reports a quote that is in none of the sources rather than showing it as evidence', async () => {
    invoke.mockResolvedValue({
      data: {
        claims: [
          {
            text: 'Family history of diabetes.',
            section: 'subjective',
            status: 'contradicted',
            evidence: 'her mother has type two diabetes',
          },
        ],
      },
      error: null,
    });
    render(<NoteGroundingPanel aiConsented transcript={TRANSCRIPT} note={NOTE} />);
    await check();

    await open('Family history of diabetes.');
    await screen.findByText(/source could not be verified/i);
    // The fabricated words are not repeated where a clinician reads for
    // evidence.
    expect(screen.queryByText(/type two diabetes/)).toBeNull();
  });
});

describe('NoteGroundingPanel — review marks', () => {
  const oneFinding = {
    data: {
      claims: [
        { text: 'Ibuprofen 400 mg three times daily.', section: 'plan', status: 'unsupported', evidence: '' },
      ],
    },
    error: null,
  };

  it('reports what a person reviewed separately from what the check concluded', async () => {
    invoke.mockResolvedValue(oneFinding);
    render(<NoteGroundingPanel aiConsented transcript={TRANSCRIPT} note={NOTE} />);
    await check();

    await screen.findByText('1 to review');
    await open('Ibuprofen 400 mg three times daily.');
    fireEvent.click(screen.getByRole('button', { name: /mark reviewed/i }));

    // Two separate statements, never merged into one reassuring number.
    await screen.findByText('1 marked reviewed by you');
    await screen.findByText('0 to review');
    expect(screen.queryByText(/no issues flagged/i)).toBeNull();
  });

  it('filters findings without clearing global review counts and navigates the visible list',async()=>{
    invoke.mockResolvedValue({data:{claims:[
      {text:'Reports chest pain.',section:'subjective',status:'contradicted',evidence:'no chest pain at all'},
      {text:'Unstated treatment.',section:'plan',status:'unsupported',evidence:''},
    ]},error:null});
    render(<NoteGroundingPanel aiConsented transcript={TRANSCRIPT} note={NOTE}/>);await check();
    await screen.findByText('2 to review');
    fireEvent.change(screen.getByLabelText('Review focus'),{target:{value:'contradicted'}});
    expect(screen.queryByText('Unstated treatment.')).toBeNull();expect(screen.getByText('2 to review')).toBeTruthy();
    fireEvent.click(screen.getByRole('button',{name:'Next unreviewed finding'}));
    fireEvent.click(screen.getByRole('button',{name:/mark reviewed/i}));
    expect(screen.getByText('1 marked reviewed by you')).toBeTruthy();expect(screen.getByText('1 to review')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Review focus'),{target:{value:'open'}});
    expect(screen.queryByText('Reports chest pain.')).toBeNull();expect(screen.getByText('Unstated treatment.')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Review focus'),{target:{value:'all'}});
    expect(screen.getByText('Reports chest pain.')).toBeTruthy();expect(screen.getByText('1 marked reviewed by you')).toBeTruthy();
  });

  it('restores review marks only for the exact saved patient and source content', async () => {
    invoke.mockResolvedValue(oneFinding);
    let saved: GroundingCheckpoint | null = null;
    const onCheckpoint = (checkpoint: GroundingCheckpoint | null) => { if (checkpoint) saved = checkpoint; };
    const view = render(<NoteGroundingPanel aiConsented patientId="patient-a" transcript={TRANSCRIPT} note={NOTE} onCheckpoint={onCheckpoint} />);
    await check(); await open('Ibuprofen 400 mg three times daily.');
    fireEvent.click(screen.getByRole('button', { name: /mark reviewed/i }));
    await screen.findByText('1 marked reviewed by you');
    expect(saved).not.toBeNull(); view.unmount();
    const restored = render(<NoteGroundingPanel aiConsented patientId="patient-a" transcript={TRANSCRIPT} note={NOTE} initialCheckpoint={saved} />);
    await screen.findByText('1 marked reviewed by you'); restored.unmount();
    render(<NoteGroundingPanel aiConsented patientId="patient-a" transcript={TRANSCRIPT.replace('right', 'left!')} note={NOTE} initialCheckpoint={saved} />);
    expect(screen.queryByText('1 marked reviewed by you')).toBeNull();
  });

  it('lets a mark be taken back', async () => {
    invoke.mockResolvedValue(oneFinding);
    render(<NoteGroundingPanel aiConsented transcript={TRANSCRIPT} note={NOTE} />);
    await check();
    await open('Ibuprofen 400 mg three times daily.');

    fireEvent.click(screen.getByRole('button', { name: /mark reviewed/i }));
    await screen.findByText('1 marked reviewed by you');
    fireEvent.click(screen.getByRole('button', { name: /mark unresolved/i }));

    await waitFor(() => expect(screen.queryByText('1 marked reviewed by you')).toBeNull());
  });
});

describe('NoteGroundingPanel — staleness', () => {
  const supported = {
    data: {
      claims: [
        {
          text: 'Right knee pain since Tuesday.',
          section: 'subjective',
          status: 'supported',
          evidence: 'my right knee hurts since Tuesday',
        },
      ],
    },
    error: null,
  };

  it('never leaves a reassurance standing over a note it did not read', async () => {
    invoke.mockResolvedValue(supported);
    const { rerender } = render(<NoteGroundingPanel aiConsented transcript={TRANSCRIPT} note={NOTE} />);
    await check();
    await screen.findByText(/no issues flagged/i);

    // The clinician edits precisely BECAUSE of the result.
    await act(async () => {
      rerender(<NoteGroundingPanel aiConsented transcript={TRANSCRIPT} note={`${NOTE}\nStarted Tuesday.`} />);
    });

    expect(screen.queryByText(/no issues flagged/i)).toBeNull();
    await screen.findByText(/findings describe an earlier version/i);
  });

  it('starts over when the transcript is replaced', async () => {
    invoke.mockResolvedValue(supported);
    const { rerender } = render(<NoteGroundingPanel aiConsented transcript={TRANSCRIPT} note={NOTE} />);
    await check();
    await screen.findByText(/no issues flagged/i);

    await act(async () => {
      rerender(<NoteGroundingPanel aiConsented transcript="An entirely different consultation." note={NOTE} />);
    });

    expect(screen.queryByText(/no issues flagged/i)).toBeNull();
    expect(screen.getByRole('button', { name: /check note/i })).toBeTruthy();
  });

  it('starts over when the patient changes', async () => {
    invoke.mockResolvedValue(supported);
    const { rerender } = render(
      <NoteGroundingPanel aiConsented transcript={TRANSCRIPT} note={NOTE} patientId="patient-1" />,
    );
    await check();
    await screen.findByText(/no issues flagged/i);

    await act(async () => {
      rerender(<NoteGroundingPanel aiConsented transcript={TRANSCRIPT} note={NOTE} patientId="patient-2" />);
    });

    expect(screen.queryByText(/no issues flagged/i)).toBeNull();
  });

  it('starts over for a second visit by the same patient on the same day', async () => {
    invoke.mockResolvedValue(supported);
    const { rerender } = render(
      <NoteGroundingPanel aiConsented transcript={TRANSCRIPT} note={NOTE} patientId="p1" encounterId="note-1" />,
    );
    await check();
    await screen.findByText(/no issues flagged/i);

    await act(async () => {
      rerender(
        <NoteGroundingPanel aiConsented transcript={TRANSCRIPT} note={NOTE} patientId="p1" encounterId="note-2" />,
      );
    });

    expect(screen.queryByText(/no issues flagged/i)).toBeNull();
  });

  it('discards a reply that arrives after the note has moved on', async () => {
    // The case the old prop-clearing could not see. The request left before
    // the edit; the reply lands afterwards, into an empty panel, and would
    // read as a fresh correct result for a note it never saw.
    let settle: (value: unknown) => void = () => {};
    invoke.mockImplementation(
      () =>
        new Promise((resolve) => {
          settle = resolve;
        }),
    );

    const { rerender } = render(<NoteGroundingPanel aiConsented transcript={TRANSCRIPT} note={NOTE} />);
    fireEvent.click(screen.getByRole('button', { name: /check note/i }));
    await waitFor(() => expect(invoke).toHaveBeenCalled());

    await act(async () => {
      rerender(<NoteGroundingPanel aiConsented transcript={TRANSCRIPT} note={`${NOTE}\nAnd a cough.`} />);
    });
    await act(async () => {
      settle(supported);
    });

    expect(screen.queryByText(/no issues flagged/i)).toBeNull();
    await screen.findByText(/result was discarded/i);
  });

  it('ignores a superseded check when two are in flight for different patients', async () => {
    // Reachable: switching patient resets the panel and re-enables the button
    // while the first request is still out. The first reply then arrives into
    // a panel showing the second patient, and a token alone is what tells them
    // apart — the snapshot cannot, because by then the panel's inputs match
    // the SECOND request perfectly.
    const settlers: Array<(value: unknown) => void> = [];
    invoke.mockImplementation(
      () =>
        new Promise((resolve) => {
          settlers.push(resolve);
        }),
    );

    const first = {
      data: {
        claims: [
          { text: 'Belongs to the first patient.', section: 'plan', status: 'unsupported', evidence: '' },
        ],
      },
      error: null,
    };
    const second = {
      data: {
        claims: [
          { text: 'Belongs to the second patient.', section: 'plan', status: 'unsupported', evidence: '' },
        ],
      },
      error: null,
    };

    const { rerender } = render(
      <NoteGroundingPanel aiConsented transcript={TRANSCRIPT} note={NOTE} patientId="p1" />,
    );
    fireEvent.click(screen.getByRole('button', { name: /check note/i }));
    await waitFor(() => expect(settlers).toHaveLength(1));

    await act(async () => {
      rerender(<NoteGroundingPanel aiConsented transcript={TRANSCRIPT} note={NOTE} patientId="p2" />);
    });
    fireEvent.click(screen.getByRole('button', { name: /check note/i }));
    await waitFor(() => expect(settlers).toHaveLength(2));

    // The first patient's reply comes back last, and must not be rendered
    // against the second patient's note.
    await act(async () => {
      settlers[1]!(second);
      settlers[0]!(first);
    });

    await screen.findByText('Belongs to the second patient.');
    expect(screen.queryByText('Belongs to the first patient.')).toBeNull();
  });

  it('keeps the earlier result visible when a later reply is discarded', async () => {
    // Emptying the panel here would lose findings about lines the clinician has
    // not touched, to a request that produced nothing.
    invoke.mockResolvedValueOnce({
      data: {
        claims: [
          { text: 'Ibuprofen 400 mg three times daily.', section: 'plan', status: 'unsupported', evidence: '' },
        ],
      },
      error: null,
    });

    const { rerender } = render(<NoteGroundingPanel aiConsented transcript={TRANSCRIPT} note={NOTE} />);
    await check();
    await screen.findByText('Ibuprofen 400 mg three times daily.');

    let settle: (value: unknown) => void = () => {};
    invoke.mockImplementation(
      () =>
        new Promise((resolve) => {
          settle = resolve;
        }),
    );
    fireEvent.click(screen.getByRole('button', { name: /check again/i }));

    await act(async () => {
      rerender(<NoteGroundingPanel aiConsented transcript={TRANSCRIPT} note={`${NOTE}\nAnd a cough.`} />);
    });
    await act(async () => {
      settle({ data: { claims: [] }, error: null });
    });

    await screen.findByText(/result was discarded/i);
    // The earlier finding is still there, under the banner saying it describes
    // an earlier version.
    expect(screen.getByText('Ibuprofen 400 mg three times daily.')).toBeTruthy();
    await screen.findByText(/findings describe an earlier version/i);
  });

  it('discards a reply that arrives after the patient changed', async () => {
    let settle: (value: unknown) => void = () => {};
    invoke.mockImplementation(
      () =>
        new Promise((resolve) => {
          settle = resolve;
        }),
    );

    const { rerender } = render(
      <NoteGroundingPanel aiConsented transcript={TRANSCRIPT} note={NOTE} patientId="p1" />,
    );
    fireEvent.click(screen.getByRole('button', { name: /check note/i }));
    await waitFor(() => expect(invoke).toHaveBeenCalled());

    await act(async () => {
      rerender(<NoteGroundingPanel aiConsented transcript={TRANSCRIPT} note={NOTE} patientId="p2" />);
    });
    await act(async () => {
      settle(supported);
    });

    expect(screen.queryByText(/no issues flagged/i)).toBeNull();
  });
});

describe('NoteGroundingPanel — failure and read-only', () => {
  it('keeps the findings and the review when the check fails', async () => {
    invoke.mockResolvedValueOnce({
      data: {
        claims: [
          { text: 'Ibuprofen 400 mg three times daily.', section: 'plan', status: 'unsupported', evidence: '' },
        ],
      },
      error: null,
    });
    render(<NoteGroundingPanel aiConsented transcript={TRANSCRIPT} note={NOTE} />);
    await check();
    await open('Ibuprofen 400 mg three times daily.');
    fireEvent.click(screen.getByRole('button', { name: /mark reviewed/i }));
    await screen.findByText('1 marked reviewed by you');

    invoke.mockRejectedValueOnce(new Error('gateway unavailable'));
    fireEvent.click(screen.getByRole('button', { name: /check again/i }));

    await screen.findByText(/the check could not be completed/i);
    // A model outage must not delete a clinician's work.
    expect(screen.getByText('1 marked reviewed by you')).toBeTruthy();
    await screen.findByText(/Review it yourself/i);
  });

  it('offers no correction on a signed note, and says why', async () => {
    invoke.mockResolvedValue({
      data: {
        claims: [
          { text: 'Ibuprofen 400 mg three times daily.', section: 'plan', status: 'unsupported', evidence: '' },
        ],
      },
      error: null,
    });
    render(
      <NoteGroundingPanel aiConsented
        transcript={TRANSCRIPT}
        note={NOTE}
        headings={HEADINGS}
        readOnly
        onApplyNote={() => {
          throw new Error('a signed note must never be rewritten from here');
        }}
      />,
    );
    await check();
    await open('Ibuprofen 400 mg three times daily.');

    expect(screen.queryByRole('button', { name: /correct this/i })).toBeNull();
    await screen.findByText(/this note is signed/i);
    // Reviewing is still possible; changing the record is not.
    expect(screen.getByRole('button', { name: /mark reviewed/i })).toBeTruthy();
  });

  it('offers no correction when the host gave it no way to apply one', async () => {
    invoke.mockResolvedValue({
      data: {
        claims: [
          { text: 'Ibuprofen 400 mg three times daily.', section: 'plan', status: 'unsupported', evidence: '' },
        ],
      },
      error: null,
    });
    render(<NoteGroundingPanel aiConsented transcript={TRANSCRIPT} note={NOTE} headings={HEADINGS} />);
    await check();
    await open('Ibuprofen 400 mg three times daily.');

    expect(screen.queryByRole('button', { name: /correct this/i })).toBeNull();
  });
});

describe('NoteGroundingPanel — undo', () => {
  const oneFinding = {
    data: {
      claims: [
        { text: 'Ibuprofen 400 mg three times daily.', section: 'plan', status: 'unsupported', evidence: '' },
      ],
    },
    error: null,
  };

  async function acceptARevision(onApplyNote: (next: string) => void) {
    invoke.mockResolvedValue(oneFinding);
    const revised = NOTE.replace('Review in one week.', 'Review in two weeks.');

    const view = render(
      <NoteGroundingPanel aiConsented
        transcript={TRANSCRIPT}
        note={NOTE}
        headings={HEADINGS}
        onApplyNote={onApplyNote}
      />,
    );
    await check();
    await open('Ibuprofen 400 mg three times daily.');

    invoke.mockResolvedValue({ data: { content: revised }, error: null });
    fireEvent.click(screen.getByRole('button', { name: /correct this/i }));
    fireEvent.click(await screen.findByRole('button', { name: /propose a revision/i }));
    await screen.findByText(/changes in: plan/i);
    fireEvent.click(screen.getByRole('button', { name: /accept revision/i }));

    return { view, revised };
  }

  it('offers to take back a revision it just applied', async () => {
    const applied: string[] = [];
    const { view, revised } = await acceptARevision((next) => applied.push(next));

    await act(async () => {
      view.rerender(
        <NoteGroundingPanel aiConsented
          transcript={TRANSCRIPT}
          note={revised}
          headings={HEADINGS}
          onApplyNote={(next) => applied.push(next)}
        />,
      );
    });

    fireEvent.click(await screen.findByRole('button', { name: /undo the last revision/i }));
    expect(applied).toEqual([revised, NOTE]);
  });

  it('withdraws the offer once the clinician has edited the note themselves', async () => {
    // Otherwise Undo restores the pre-revision text and silently discards
    // whatever they typed after accepting — a worse loss than the one it
    // exists to prevent.
    const applied: string[] = [];
    const { view, revised } = await acceptARevision((next) => applied.push(next));

    await act(async () => {
      view.rerender(
        <NoteGroundingPanel aiConsented
          transcript={TRANSCRIPT}
          note={`${revised}\nSafety-netting advice given.`}
          headings={HEADINGS}
          onApplyNote={(next) => applied.push(next)}
        />,
      );
    });

    expect(screen.queryByRole('button', { name: /undo the last revision/i })).toBeNull();
  });
});

describe('NoteGroundingPanel — navigation', () => {
  const three = {
    data: {
      claims: [
        { text: 'First unsupported line.', section: 'plan', status: 'unsupported', evidence: '' },
        { text: 'Second unsupported line.', section: 'plan', status: 'unsupported', evidence: '' },
      ],
      omissions: [
        { summary: 'A discussed allergy.', quote: 'no chest pain at all', category: 'allergy' },
      ],
    },
    error: null,
  };

  it('counts the findings and steps through them', async () => {
    invoke.mockResolvedValue(three);
    render(<NoteGroundingPanel aiConsented transcript={TRANSCRIPT} note={NOTE} />);
    await check();

    await screen.findByText('1 of 3');
    fireEvent.click(screen.getByRole('button', { name: /next finding/i }));
    await screen.findByText('2 of 3');
    fireEvent.click(screen.getByRole('button', { name: /previous finding/i }));
    await screen.findByText('1 of 3');
  });

  it('moves between findings with the arrow keys', async () => {
    invoke.mockResolvedValue(three);
    render(<NoteGroundingPanel aiConsented transcript={TRANSCRIPT} note={NOTE} />);
    await check();

    const first = (await screen.findByText(/discussed allergy/i)).closest('button')!;
    first.focus();
    fireEvent.keyDown(first, { key: 'ArrowDown' });

    await screen.findByText('2 of 3');
    expect(document.activeElement).not.toBe(first);
  });

  it('puts the worst finding first', async () => {
    invoke.mockResolvedValue({
      data: {
        claims: [
          { text: 'An unsupported line.', section: 'plan', status: 'unsupported', evidence: '' },
          {
            text: 'A contradicted line.',
            section: 'plan',
            status: 'contradicted',
            evidence: 'no chest pain at all',
          },
        ],
      },
      error: null,
    });
    render(<NoteGroundingPanel aiConsented transcript={TRANSCRIPT} note={NOTE} />);
    await check();

    const rows = await screen.findAllByRole('button', { expanded: false });
    expect(rows[0]!.textContent).toContain('A contradicted line.');
  });
});

/**
 * After a takeover or restore, the visit's consent confirmation is gone, but
 * these three still asserted `aiConsent: true`. The server checks the patient's
 * grant either way; the point is that a visit resumed elsewhere asks again
 * before sending the transcript, and says why nothing is offered until it does.
 */
describe('NoteGroundingPanel — consent for this visit', () => {
  it('does not send the transcript without it, and says why', async () => {
    render(<NoteGroundingPanel aiConsented={false} transcript={TRANSCRIPT} note={NOTE} />);
    const button = screen.getByRole('button', { name: /check note/i }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(screen.getByText(/Record the patient's consent before sending a transcript/i)).toBeTruthy();
    fireEvent.click(button);
    expect(invoke).not.toHaveBeenCalled();
  });

  it('sends the consent it was given, not a fixed yes', async () => {
    invoke.mockResolvedValue({ data: { claims: [] }, error: null });
    render(<NoteGroundingPanel aiConsented transcript={TRANSCRIPT} note={NOTE} />);
    await check();
    expect(invoke.mock.calls[0]![1].body.aiConsent).toBe(true);
  });
});
