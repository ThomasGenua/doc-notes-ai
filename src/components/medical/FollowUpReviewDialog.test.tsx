// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor, act } from '@testing-library/react';

/**
 * The review workflow, end to end in the browser but without a model.
 *
 * The extraction is stubbed because what is under test is what the screen does
 * with an answer, not whether a model produces a good one — that is measured
 * separately, by the eval in server/src/ai/evals. Every case here is about the
 * refusals: what does not arrive selected, what cannot be created, and what
 * happens when the note moves underneath a review.
 */

const invoke = vi.fn();
const rpc = vi.fn();

vi.mock('@/integrations/supabase/client', () => ({
  supabase: { functions: { invoke: (...args: unknown[]) => invoke(...args) } },
}));
vi.mock('@/lib/api/client', () => ({ api: { rpc: (...args: unknown[]) => rpc(...args) } }));
vi.mock('sonner', () => ({
  toast: { success: vi.fn(), warning: vi.fn(), error: vi.fn() },
}));

const { FollowUpReviewDialog } = await import('./FollowUpReviewDialog');

const NOTE = [
  'PLAN:',
  '- I will refer him to cardiology; review in two weeks.',
  '- Patient will book his own physiotherapy.',
  '- Consider an exercise stress test.',
  '- Return immediately if the pain becomes crushing.',
  '- ECG performed in clinic today.',
].join('\n');

function action(overrides: Record<string, unknown> = {}) {
  return {
    disposition: 'clinic-commitment',
    taskType: 'referral',
    title: 'Refer to cardiology',
    description: '',
    quote: 'I will refer him to cardiology',
    timingText: '',
    ambiguity: '',
    ...overrides,
  };
}

const DEFAULTS = {
  open: true,
  onOpenChange: vi.fn(),
  noteId: 'note-1',
  noteVersion: 3,
  noteText: NOTE,
  patientId: 'pat-1',
  patientName: 'Ada Okoye',
  encounterDate: '2026-09-08',
  aiConsented: true,
  onCreateManually: vi.fn(),
};

function mount(props: Partial<typeof DEFAULTS> = {}) {
  return render(<FollowUpReviewDialog {...DEFAULTS} {...props} />);
}

/** Presses "Read follow-up actions" and waits for the proposals to render. */
async function readActions(label = /Read follow-up actions|Read again/) {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: label }));
  });
}

beforeEach(() => {
  invoke.mockReset();
  rpc.mockReset();
  vi.setSystemTime(new Date('2026-09-08T14:00:00Z'));
  // The default: no tasks yet from this note.
  rpc.mockImplementation(async (name: string) => {
    if (name === 'note_follow_up_tasks') return { data: [], error: null };
    return { data: { created: [], already_existed: [] }, error: null };
  });
  invoke.mockResolvedValue({ data: { actions: [action()] }, error: null });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('reading the plan', () => {
  it('sends the note and the encounter date, and asks for consent', async () => {
    mount();
    await readActions();
    const [name, options] = invoke.mock.calls[0]!;
    expect(name).toBe('extract-follow-up-actions');
    expect(options.body).toMatchObject({
      note: NOTE,
      encounterDate: '2026-09-08',
      patientId: 'pat-1',
      aiConsent: true,
    });
  });

  it('will not read the note without a recorded consent', async () => {
    mount({ aiConsented: false });
    expect((screen.getByRole('button', { name: /Read follow-up actions/ }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/no recorded consent/i)).toBeTruthy();
    // And the manual path is still there, which is the point of saying why.
    expect(screen.getByRole('button', { name: /by hand/i })).toBeTruthy();
  });

  it('reports a failed extraction rather than showing an empty plan', async () => {
    invoke.mockResolvedValue({ data: null, error: { message: 'gateway timeout' } });
    mount();
    await readActions();
    expect(screen.getByText(/gateway timeout/)).toBeTruthy();
  });

  it('says an empty result is a normal one', async () => {
    invoke.mockResolvedValue({ data: { actions: [] }, error: null });
    mount();
    await readActions();
    expect(screen.getByText(/normal one/i)).toBeTruthy();
  });
});

describe('what is offered', () => {
  it('pre-selects the clinic commitment and nothing else', async () => {
    invoke.mockResolvedValue({
      data: {
        actions: [
          action(),
          action({ disposition: 'patient-responsibility', title: 'Book physiotherapy', quote: 'Patient will book his own physiotherapy' }),
          action({ disposition: 'considered', title: 'Exercise stress test', quote: 'Consider an exercise stress test' }),
          action({ disposition: 'return-precaution', title: 'Return if crushing', quote: 'Return immediately if the pain becomes crushing' }),
          action({ disposition: 'completed', title: 'ECG', quote: 'ECG performed in clinic today' }),
        ],
      },
      error: null,
    });
    mount();
    await readActions();

    const boxes = screen.getAllByRole('checkbox', { name: /^Create task:/ });
    expect(boxes).toHaveLength(5);
    const checked = boxes.filter((b) => b.getAttribute('data-state') === 'checked');
    expect(checked).toHaveLength(1);
    expect(checked[0].getAttribute('aria-label')).toMatch(/Refer to cardiology/);
  });

  it('will not let a return precaution or a completed action be selected', async () => {
    invoke.mockResolvedValue({
      data: {
        actions: [
          action({ disposition: 'return-precaution', title: 'Return if crushing', quote: 'Return immediately if the pain becomes crushing' }),
          action({ disposition: 'completed', title: 'ECG', quote: 'ECG performed in clinic today' }),
        ],
      },
      error: null,
    });
    mount();
    await readActions();

    for (const box of screen.getAllByRole('checkbox', { name: /^Create task:/ })) {
      expect(box.getAttribute('data-disabled')).not.toBeNull();
    }
  });

  it('says why a row was not offered', async () => {
    invoke.mockResolvedValue({
      data: { actions: [action({ disposition: 'considered', title: 'Stress test', quote: 'Consider an exercise stress test' })] },
      error: null,
    });
    mount();
    await readActions();
    expect(screen.getByText(/turns a consideration into an instruction/i)).toBeTruthy();
  });

  it('shows the passage a proposal came from', async () => {
    mount();
    await readActions();
    expect(screen.getByText(/These words are in this source/i)).toBeTruthy();
  });

  it('refuses to print a quote that is not in the note', async () => {
    // The model is what is being checked, so a quote it invented must not be
    // rendered in the place a clinician reads for evidence.
    invoke.mockResolvedValue({
      data: { actions: [action({ quote: 'I will refer him to neurology urgently' })] },
      error: null,
    });
    mount();
    await readActions();
    expect(screen.getByText(/could not be verified/i)).toBeTruthy();
    expect(screen.queryByText(/refer him to neurology urgently/)).toBeNull();
  });
});

describe('dates', () => {
  it('shows the documented wording beside the date it produced', async () => {
    invoke.mockResolvedValue({
      data: { actions: [action({ timingText: 'in two weeks' })] },
      error: null,
    });
    mount();
    await readActions();
    // Twice on purpose: once in the source passage, once beside the date it
    // produced. The clinician confirms an interpretation, not a number.
    expect(screen.getAllByText(/in two weeks/).length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText(/September 22, 2026/)).toBeTruthy();
  });

  it('will not create a calculated date until it is confirmed', async () => {
    invoke.mockResolvedValue({
      data: { actions: [action({ timingText: 'in two weeks' })] },
      error: null,
    });
    mount();
    await readActions();

    expect(screen.getByText(/Confirm the calculated due date/i)).toBeTruthy();
    const create = screen.getByRole('button', { name: /Create selected/ }) as HTMLButtonElement;
    expect(create.disabled).toBe(true);

    await act(async () => {
      fireEvent.click(screen.getByRole('checkbox', { name: /This date is right/i }));
    });
    expect((screen.getByRole('button', { name: /Create selected/ }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('will not create the rest while a selected row still needs a date confirmed', async () => {
    // Two commitments, one of which has a calculated date. Creating only the
    // other one would report "1 task created" for a selection of two, and the
    // clinician would believe both exist.
    invoke.mockResolvedValue({
      data: {
        actions: [
          action(),
          action({ title: 'Review appointment', taskType: 'follow-up', timingText: 'in two weeks' }),
        ],
      },
      error: null,
    });
    mount();
    await readActions();

    expect(screen.getByText(/1 selected action needs attention/i)).toBeTruthy();
    expect((screen.getByRole('button', { name: /Create selected/ }) as HTMLButtonElement).disabled).toBe(true);

    await act(async () => {
      fireEvent.click(screen.getByRole('checkbox', { name: /This date is right/i }));
    });
    expect((screen.getByRole('button', { name: /Create selected/ }) as HTMLButtonElement).disabled).toBe(false);

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Create selected/ })); });
    const call = rpc.mock.calls.find(([name]) => name === 'create_note_follow_up_tasks')!;
    expect(JSON.parse(call[1].p_tasks)).toHaveLength(2);
  });

  it('leaves vague timing unset and says why', async () => {
    invoke.mockResolvedValue({
      data: { actions: [action({ timingText: 'soon' })] },
      error: null,
    });
    mount();
    await readActions();
    expect(screen.getByText(/does not name an interval/i)).toBeTruthy();
    expect((screen.getByLabelText('Due date') as HTMLInputElement).value).toBe('');
  });
});

describe('creating', () => {
  it('sends only the selected tasks, with the reviewed note version', async () => {
    invoke.mockResolvedValue({
      data: {
        actions: [
          action(),
          action({ disposition: 'considered', title: 'Stress test', quote: 'Consider an exercise stress test' }),
        ],
      },
      error: null,
    });
    mount();
    await readActions();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Create selected/ }));
    });

    const call = rpc.mock.calls.find(([name]) => name === 'create_note_follow_up_tasks')!;
    expect(call[1].p_note_id).toBe('note-1');
    expect(call[1].p_note_version).toBe(3);
    // Serialised: a JS array becomes a Postgres ARRAY literal, not jsonb.
    const sent = JSON.parse(call[1].p_tasks);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      title: 'Refer to cardiology',
      source_quote: 'I will refer him to cardiology',
    });
    expect(call[1].p_idempotency_key).toBeTruthy();
  });

  it('retries under the same key after a failure, so a timeout cannot duplicate', async () => {
    mount();
    await readActions();
    rpc.mockImplementation(async (name: string) => {
      if (name === 'note_follow_up_tasks') return { data: [], error: null };
      return { data: null, error: { message: 'network error' } };
    });

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Create selected/ })); });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Create selected/ })); });

    const keys = rpc.mock.calls
      .filter(([name]) => name === 'create_note_follow_up_tasks')
      .map(([, args]) => args.p_idempotency_key);
    expect(keys).toHaveLength(2);
    expect(keys[0]).toBe(keys[1]);
  });

  it('keeps the selection when creation fails', async () => {
    mount();
    await readActions();
    rpc.mockImplementation(async (name: string) => {
      if (name === 'note_follow_up_tasks') return { data: [], error: null };
      return { data: null, error: { message: 'network error' } };
    });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Create selected/ })); });

    expect(screen.getByText(/network error.*selection has been kept/i)).toBeTruthy();
    const checked = screen
      .getAllByRole('checkbox', { name: /^Create task:/ })
      .filter((b) => b.getAttribute('data-state') === 'checked');
    expect(checked).toHaveLength(1);
  });

  it('reports proposals that were already created rather than dropping them', async () => {
    mount();
    await readActions();
    rpc.mockImplementation(async (name: string) => {
      if (name === 'note_follow_up_tasks') return { data: [], error: null };
      return {
        data: { created: [], already_existed: ['i will refer him to cardiology refer to cardiology'] },
        error: null,
      };
    });
    const { toast } = await import('sonner');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Create selected/ })); });
    expect(toast.warning).toHaveBeenCalledWith(expect.stringMatching(/already created/i));
  });

  it('says what a created task does not mean', async () => {
    // In the dialog, where somebody is deciding that pressing Create means the
    // referral has gone.
    mount();
    expect(screen.getByText(/does not place an order, send a\s+referral/i)).toBeTruthy();
  });
});

describe('when the note moves', () => {
  it('blocks creation and keeps the review when the note changes underneath', async () => {
    const { rerender } = mount();
    await readActions();
    expect((screen.getByRole('button', { name: /Create selected/ }) as HTMLButtonElement).disabled).toBe(false);

    await act(async () => {
      rerender(
        <FollowUpReviewDialog {...DEFAULTS} noteVersion={4} noteText={`${NOTE}\n- Added later.`} />,
      );
    });

    expect(screen.getByText(/changed since these actions were read/i)).toBeTruthy();
    expect((screen.getByRole('button', { name: /Create selected/ }) as HTMLButtonElement).disabled).toBe(true);
    // The clinician's work survives — losing it would be a second penalty for
    // an edit they may have made deliberately.
    const checked = screen
      .getAllByRole('checkbox', { name: /^Create task:/ })
      .filter((b) => b.getAttribute('data-state') === 'checked');
    expect(checked).toHaveLength(1);
  });

  it('reports a server-side staleness refusal without creating anything', async () => {
    mount();
    await readActions();
    rpc.mockImplementation(async (name: string) => {
      if (name === 'note_follow_up_tasks') return { data: [], error: null };
      return { data: null, error: { message: 'note changed during review' } };
    });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Create selected/ })); });
    expect(screen.getByText(/Nothing was created/i)).toBeTruthy();
  });

  it('warns that it reads the saved note when the editor has unsaved changes', async () => {
    // A task cannot cite text that is not in the record yet, and a quote
    // verified against the editor would look sound and be absent from the
    // stored version.
    mount({ hasUnsavedEdits: true } as never);
    expect(screen.getByText(/reads the saved note/i)).toBeTruthy();
  });
});

describe('what already exists', () => {
  it('lists tasks already created from this note', async () => {
    rpc.mockImplementation(async (name: string) => {
      if (name === 'note_follow_up_tasks') {
        return {
          data: [
            {
              id: 't1',
              title: 'Refer to cardiology',
              proposal_fingerprint: 'i will refer him to cardiology refer to cardiology',
              due_date: '2026-09-22',
              status: 'pending',
              source_changed: false,
              source_note_version: 3,
            },
          ],
          error: null,
        };
      }
      return { data: { created: [], already_existed: [] }, error: null };
    });
    mount();
    await waitFor(() => expect(screen.getByText(/Already created from this note/i)).toBeTruthy());
    expect(screen.getByText(/September 22, 2026/)).toBeTruthy();
  });

  it('does not re-offer a proposal that has already been created', async () => {
    rpc.mockImplementation(async (name: string) => {
      if (name === 'note_follow_up_tasks') {
        return {
          data: [
            {
              id: 't1',
              title: 'Refer to cardiology',
              proposal_fingerprint: 'i will refer him to cardiology refer to cardiology',
              due_date: null,
              status: 'pending',
              source_changed: false,
              source_note_version: 3,
            },
          ],
          error: null,
        };
      }
      return { data: { created: [], already_existed: [] }, error: null };
    });
    mount();
    await readActions();

    expect(screen.getAllByText(/Already created/).length).toBeGreaterThan(0);
    const box = screen.getByRole('checkbox', { name: /^Create task: Refer to cardiology/ });
    expect(box.getAttribute('data-state')).toBe('unchecked');
    expect(box.getAttribute('data-disabled')).not.toBeNull();
  });

  it('says so when existing tasks could not be read, rather than showing none', async () => {
    // An empty list that means "the read failed" is the most dangerous thing
    // this dialog could show: it invites creating them all again.
    rpc.mockImplementation(async (name: string) => {
      if (name === 'note_follow_up_tasks') return { data: null, error: { message: 'timeout' } };
      return { data: { created: [], already_existed: [] }, error: null };
    });
    mount();
    await waitFor(() =>
      expect(screen.getByText(/Existing follow-up tasks could not be loaded/i)).toBeTruthy(),
    );
    expect(screen.getByText(/check the task list before creating more/i)).toBeTruthy();
  });
});
