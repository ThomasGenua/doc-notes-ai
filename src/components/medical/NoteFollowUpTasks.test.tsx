// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor, act } from '@testing-library/react';

/**
 * The follow-up tasks a note produced, on the note.
 *
 * The task screen is not in the pilot surface, so this is the only place a
 * pilot clinician sees them — which makes the failure path matter more than
 * usual: a list that renders empty because the read failed would say this
 * visit committed the clinic to nothing.
 */

const rpc = vi.fn();
vi.mock('@/lib/api/client', () => ({ api: { rpc: (...args: unknown[]) => rpc(...args) } }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const { NoteFollowUpTasks } = await import('./NoteFollowUpTasks');
const { LanguageContext } = await import('@/lib/uiLanguageContext');
const { uiMessage } = await import('@/lib/uiMessages');

function task(overrides: Record<string, unknown> = {}) {
  return {
    id: 'task-1',
    title: 'Refer to cardiology',
    proposal_fingerprint: 'fp-1',
    due_date: '2026-09-22',
    status: 'pending',
    source_changed: false,
    source_note_version: 3,
    source_quote: 'I will refer him to cardiology',
    updated_at: '2026-09-22T13:00:00.123456+00:00',
    completed_at: null,
    closure_outcome: null,
    closure_note: null,
    event_count: 0,
    ...overrides,
  };
}

/** Answers the list read, and lets a lifecycle call be scripted separately. */
function serve(rows: Array<Record<string, unknown>>, act?: () => unknown) {
  rpc.mockImplementation(async (name: string) => {
    if (name === 'act_on_follow_up_task') return act ? act() : { data: {}, error: null };
    if (name === 'note_follow_up_tasks') return { data: rows, error: null };
    return { data: {}, error: null };
  });
}

const click = async (name: RegExp) => {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name }));
  });
};

const actCall = () => rpc.mock.calls.find(([name]) => name === 'act_on_follow_up_task');

beforeEach(() => {
  rpc.mockReset();
  vi.setSystemTime(new Date('2026-09-22T14:00:00Z'));
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const mount = (epoch = 0) => render(<NoteFollowUpTasks noteId="note-1" epoch={epoch} />);

describe('NoteFollowUpTasks', () => {
  it('lists what the note produced, with the passage each came from', async () => {
    rpc.mockResolvedValue({ data: [task()], error: null });
    mount();
    await waitFor(() => expect(screen.getByText('Refer to cardiology')).toBeTruthy());
    expect(screen.getByText(/I will refer him to cardiology/)).toBeTruthy();
  });

  it('shows nothing at all when the note produced nothing', async () => {
    rpc.mockResolvedValue({ data: [], error: null });
    const { container } = mount();
    await waitFor(() => expect(container.textContent).not.toMatch(/Loading/));
    expect(container.textContent).toBe('');
  });

  it('says the read failed rather than rendering an empty list', async () => {
    rpc.mockResolvedValue({ data: null, error: { message: 'connection reset' } });
    mount();
    await waitFor(() => expect(screen.getByText(/could not be loaded/i)).toBeTruthy());
    expect(screen.getByText(/connection reset/)).toBeTruthy();
    expect(screen.getByText(/not an empty list/i)).toBeTruthy();
  });

  it('prints a due date on the day it was stored', async () => {
    rpc.mockResolvedValue({ data: [task({ due_date: '2026-09-30' })], error: null });
    mount();
    await waitFor(() => expect(screen.getByText(/September 30, 2026/)).toBeTruthy());
  });

  it('switches the displayed date without changing clinical text or writing data', async () => {
    const row = task({ due_date: '2026-09-30' });
    rpc.mockResolvedValue({ data: [row], error: null });
    const panel = (language: 'en' | 'fr') => (
      <LanguageContext.Provider value={{
        language,
        setLanguage: () => {},
        t: (key) => key,
        ui: (source, params) => uiMessage(language, source, params),
      }}>
        <NoteFollowUpTasks noteId="note-1" epoch={0} />
      </LanguageContext.Provider>
    );
    const { rerender } = render(panel('en'));
    await screen.findByText(/September 30, 2026/);

    rerender(panel('fr'));
    await screen.findByText(/30 septembre 2026/);
    expect(screen.getByText('Refer to cardiology')).toBeTruthy();
    expect(screen.getByText(/I will refer him to cardiology/)).toBeTruthy();
    expect(row.due_date).toBe('2026-09-30');

    rerender(panel('en'));
    await screen.findByText(/September 30, 2026/);
    // The existing language-dependent loader can re-read, but must never write.
    for (const call of rpc.mock.calls) {
      expect(call).toEqual(['note_follow_up_tasks', { p_note_id: 'note-1' }]);
    }
  });

  it('calls a task due today due today, not overdue', async () => {
    rpc.mockResolvedValue({ data: [task({ due_date: '2026-09-22' })], error: null });
    mount();
    await waitFor(() => expect(screen.getByText(/due today/)).toBeTruthy());
    expect(screen.queryByText(/overdue/)).toBeNull();
  });

  it('calls an open task past its date overdue', async () => {
    for (const status of ['pending', 'in-progress']) {
      cleanup();
      rpc.mockResolvedValue({ data: [task({ due_date: '2026-09-10', status })], error: null });
      mount();
      await waitFor(() => expect(screen.getByText(/\(overdue\)/)).toBeTruthy());
    }
  });

  it.each([
    ['completed', 'no-action-needed'],
    ['cancelled', 'created-in-error'],
  ])('does not call a %s task overdue, whatever its date', async (status, outcome) => {
    // A withdrawn reminder kept saying "(overdue)": its date passed, but nothing
    // was missed. Only work that is still open can be late.
    rpc.mockResolvedValue({
      data: [task({ due_date: '2026-09-10', status, closure_outcome: outcome })],
      error: null,
    });
    mount();
    await waitFor(() => expect(screen.getByText(/September 10, 2026/)).toBeTruthy());
    expect(screen.queryByText(/overdue/)).toBeNull();
  });

  it('flags a task whose source note has changed, without changing the task', async () => {
    rpc.mockResolvedValue({ data: [task({ source_changed: true })], error: null });
    mount();
    await waitFor(() => expect(screen.getByText(/edited since this task was created/i)).toBeTruthy());
    // Reported, and nothing else: the status and the title are untouched.
    expect(screen.getByText('Pending')).toBeTruthy();
    expect(screen.getByText('Refer to cardiology')).toBeTruthy();
    expect(screen.getByText(/The task is unchanged/i)).toBeTruthy();
  });

  it('records that the clinician checked, without touching the task', async () => {
    rpc.mockImplementation(async (name: string) => {
      if (name === 'reconcile_task_source') return { data: {}, error: null };
      return { data: [task({ source_changed: true })], error: null };
    });
    mount();
    await waitFor(() => expect(screen.getByRole('button', { name: /I have checked this/ })).toBeTruthy());

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /I have checked this/ }));
    });

    const call = rpc.mock.calls.find(([name]) => name === 'reconcile_task_source');
    expect(call?.[1]).toEqual({ p_task_id: 'task-1' });
  });

  it('says what a task does not mean', async () => {
    rpc.mockResolvedValue({ data: [task()], error: null });
    mount();
    await waitFor(() =>
      expect(screen.getByText(/did not place an order, send a referral/i)).toBeTruthy(),
    );
  });

  it('re-reads when the review dialog reports new tasks', async () => {
    rpc.mockResolvedValue({ data: [task()], error: null });
    const { rerender } = mount(0);
    await waitFor(() => expect(screen.getByText('Refer to cardiology')).toBeTruthy());
    const before = rpc.mock.calls.length;

    await act(async () => {
      rerender(<NoteFollowUpTasks noteId="note-1" epoch={1} />);
    });
    expect(rpc.mock.calls.length).toBeGreaterThan(before);
  });
});

/**
 * Closing, reopening, moving and withdrawing a commitment.
 *
 * The screen-level claim these make, which the pure helpers cannot: a
 * clinician cannot get from "Complete" to a saved row without passing the
 * sentence that says what completing does not mean, and every write carries
 * the token the row was read at.
 */
describe('NoteFollowUpTasks — acting on a commitment', () => {
  it('offers the actions the status allows, and no others', async () => {
    serve([task()]);
    mount();
    await waitFor(() => expect(screen.getByRole('button', { name: /^Complete$/ })).toBeTruthy());
    expect(screen.getByRole('button', { name: /^Reschedule$/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /^Withdraw$/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Reopen$/ })).toBeNull();
  });

  it('offers only reopening once it is closed', async () => {
    serve([task({ status: 'completed', closure_outcome: 'actioned-elsewhere' })]);
    mount();
    await waitFor(() => expect(screen.getByRole('button', { name: /^Reopen$/ })).toBeTruthy());
    expect(screen.queryByRole('button', { name: /^Complete$/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Reschedule$/ })).toBeNull();
  });

  it('says what completing does not mean, before it can be confirmed', async () => {
    // The whole feature in one assertion. A tick that closed the reminder
    // without this sentence in front of it would be the thing a later reader
    // turns into "the referral was sent".
    serve([task()]);
    mount();
    await waitFor(() => expect(screen.getByRole('button', { name: /^Complete$/ })).toBeTruthy());
    await click(/^Complete$/);

    expect(screen.getByText(/does not send a referral, place an order/i)).toBeTruthy();
    expect(screen.getByText(/cannot check whether they happened/i)).toBeTruthy();
  });

  it('will not close a reminder until the clinician says what closing it means', async () => {
    serve([task()]);
    mount();
    await waitFor(() => expect(screen.getByRole('button', { name: /^Complete$/ })).toBeTruthy());
    await click(/^Complete$/);
    await click(/^Confirm$/);

    expect(actCall()).toBeUndefined();
    expect(screen.getByRole('alert').textContent).toMatch(/Choose what closing this reminder means/);
  });

  it('sends the choice, the note and the token the row was read at', async () => {
    serve([task()]);
    mount();
    await waitFor(() => expect(screen.getByRole('button', { name: /^Complete$/ })).toBeTruthy());
    await click(/^Complete$/);

    await act(async () => {
      fireEvent.click(screen.getByRole('radio', { name: /carried out elsewhere/i }));
      fireEvent.change(screen.getByLabelText(/Note \(optional\)/), {
        target: { value: 'Faxed from the EMR.' },
      });
    });
    await click(/^Confirm$/);

    const [, args] = actCall()!;
    expect(args).toMatchObject({
      p_task_id: 'task-1',
      p_action: 'complete',
      p_outcome: 'actioned-elsewhere',
      p_note: 'Faxed from the EMR.',
      // Opaque and untouched: the microseconds are what make it match, and
      // parsing it into a Date would lose them.
      p_expected_updated_at: '2026-09-22T13:00:00.123456+00:00',
    });
    expect(typeof (args as { p_idempotency_key: string }).p_idempotency_key).toBe('string');
  });

  it('keeps one key across a retry of the same decision', async () => {
    // The timeout case. Pressing Confirm again after a network failure must
    // replay the first attempt, not close the reminder a second time.
    serve([task()], () => ({ data: null, error: { message: 'Network error' } }));
    mount();
    await waitFor(() => expect(screen.getByRole('button', { name: /^Complete$/ })).toBeTruthy());
    await click(/^Complete$/);
    await act(async () => {
      fireEvent.click(screen.getByRole('radio', { name: /carried out elsewhere/i }));
    });
    await click(/^Confirm$/);
    await click(/^Confirm$/);

    const keys = rpc.mock.calls
      .filter(([name]) => name === 'act_on_follow_up_task')
      .map(([, args]) => (args as { p_idempotency_key: string }).p_idempotency_key);
    expect(keys).toHaveLength(2);
    expect(keys[0]).toBe(keys[1]);
  });

  it('reloads and explains when the reminder moved somewhere else', async () => {
    serve([task()], () => ({ data: null, error: { status: 409, code: '40001', message: 'x' } }));
    mount();
    await waitFor(() => expect(screen.getByRole('button', { name: /^Complete$/ })).toBeTruthy());
    await click(/^Complete$/);
    await act(async () => {
      fireEvent.click(screen.getByRole('radio', { name: /Reviewed, and nothing was needed/i }));
    });
    const readsBefore = rpc.mock.calls.filter(([n]) => n === 'note_follow_up_tasks').length;
    await click(/^Confirm$/);

    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/changed somewhere else/));
    const readsAfter = rpc.mock.calls.filter(([n]) => n === 'note_follow_up_tasks').length;
    expect(readsAfter).toBeGreaterThan(readsBefore);
    // The form is gone: the decision was made about a row that has since moved.
    expect(screen.queryByRole('radio', { name: /carried out elsewhere/i })).toBeNull();
  });

  it('does not act at all when the list has no token to act with', async () => {
    // A server that predates the lifecycle migration. Acting anyway would be
    // writing over whatever is there now.
    const { updated_at: _omitted, ...withoutToken } = task();
    serve([withoutToken]);
    mount();
    await waitFor(() => expect(screen.getByRole('button', { name: /^Withdraw$/ })).toBeTruthy());
    await click(/^Withdraw$/);
    await act(async () => {
      fireEvent.click(screen.getByRole('radio', { name: /Created in error/i }));
    });
    await click(/^Confirm$/);

    expect(actCall()).toBeUndefined();
    expect(screen.getByRole('alert').textContent).toMatch(/out of date/i);
  });

  it('refuses a due date that has already passed, without asking the server', async () => {
    serve([task({ due_date: '2026-10-15' })]);
    mount();
    await waitFor(() => expect(screen.getByRole('button', { name: /^Reschedule$/ })).toBeTruthy());
    await click(/^Reschedule$/);
    await act(async () => {
      fireEvent.change(screen.getByLabelText(/New due date/), { target: { value: '2026-09-01' } });
    });
    await click(/^Confirm$/);

    expect(actCall()).toBeUndefined();
    expect(screen.getByRole('alert').textContent).toMatch(/already passed/);
  });

  it('sends an empty due date to clear one, which is a real answer', async () => {
    serve([task({ due_date: '2026-10-15' })]);
    mount();
    await waitFor(() => expect(screen.getByRole('button', { name: /^Reschedule$/ })).toBeTruthy());
    await click(/^Reschedule$/);
    await act(async () => {
      fireEvent.change(screen.getByLabelText(/New due date/), { target: { value: '' } });
    });
    await click(/^Confirm$/);

    expect(actCall()?.[1]).toMatchObject({ p_action: 'reschedule', p_due_date: '' });
  });

  it('shows how a closed reminder was closed, in the words that were chosen', async () => {
    serve([
      task({
        status: 'completed',
        closure_outcome: 'actioned-elsewhere',
        closure_note: 'Faxed from the EMR.',
        event_count: 1,
      }),
    ]);
    mount();
    await waitFor(() => expect(screen.getByText(/Closed — The work was carried out elsewhere/)).toBeTruthy());
    expect(screen.getByText(/Faxed from the EMR\./)).toBeTruthy();
  });

  it('says so when a closed reminder carries no recorded reason', async () => {
    // Closed on the task screen, or before this existed. A bare "completed"
    // would read as a decision somebody recorded here.
    serve([task({ status: 'completed', closure_outcome: null, event_count: 0 })]);
    mount();
    await waitFor(() => expect(screen.getByText(/Closed — no reason recorded/)).toBeTruthy());
  });

  it('shows the history on request, and says when it could not be read', async () => {
    rpc.mockImplementation(async (name: string) => {
      if (name === 'follow_up_task_history') {
        return {
          data: {
            task_id: 'task-1',
            origin: 'note-review',
            created_at: '2026-09-20T10:00:00Z',
            events: [
              {
                id: 'e1',
                action: 'rescheduled',
                from_status: 'pending',
                to_status: 'pending',
                from_due_date: '2026-09-22',
                to_due_date: '2026-10-15',
                outcome: null,
                note: 'Patient away.',
                created_at: '2026-09-21T10:00:00Z',
              },
            ],
          },
          error: null,
        };
      }
      return { data: [task({ event_count: 1 })], error: null };
    });
    mount();
    await waitFor(() => expect(screen.getByRole('button', { name: /History \(1\)/ })).toBeTruthy());
    await click(/History \(1\)/);

    await waitFor(() => expect(screen.getByTestId('follow-up-history')).toBeTruthy());
    expect(screen.getByTestId('follow-up-history').textContent).toMatch(
      /Rescheduled — 2026-09-22 → 2026-10-15 — “Patient away\.”/,
    );
  });

  it('does not report a failed history read as an empty one', async () => {
    rpc.mockImplementation(async (name: string) => {
      if (name === 'follow_up_task_history') return { data: null, error: { message: 'down' } };
      return { data: [task({ event_count: 2 })], error: null };
    });
    mount();
    await waitFor(() => expect(screen.getByRole('button', { name: /History \(2\)/ })).toBeTruthy());
    await click(/History \(2\)/);
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toMatch(/does not mean nothing happened/i),
    );
  });

  it('says closing one does not send anything either', async () => {
    serve([task()]);
    mount();
    await waitFor(() =>
      expect(screen.getByText(/did not place an order, send a referral/i)).toBeTruthy(),
    );
    expect(screen.getByText(/neither does closing one/i)).toBeTruthy();
  });
});

/**
 * The interface language is not the record's language.
 *
 * Rendered under a Japanese provider: every sentence this panel wrote is
 * Japanese, and every word that came from the database — the task title, the
 * quoted passage, the clinician's closure note — is exactly as stored. There
 * is no path from a stored value to the catalog: statuses and outcomes go
 * through vocabulary maps, and free text is printed, never looked up.
 */
describe('NoteFollowUpTasks in another interface language', () => {
  const inJapanese = (ui: React.ReactElement) =>
    render(
      <LanguageContext.Provider
        value={{
          language: 'ja',
          setLanguage: () => {},
          t: (key: string) => key,
          ui: (source: string, params?: Record<string, string | number>) => uiMessage('ja', source, params),
        }}
      >
        {ui}
      </LanguageContext.Provider>,
    );

  it('translates the frame and leaves the record alone', async () => {
    serve([
      task({
        title: 'Refer to cardiology',
        source_quote: 'I will refer him to cardiology',
        status: 'completed',
        closure_outcome: 'actioned-elsewhere',
        closure_note: 'Faxed from the EMR.',
        event_count: 1,
      }),
    ]);
    inJapanese(<NoteFollowUpTasks noteId="note-1" epoch={0} />);

    await waitFor(() => expect(screen.getByText('Refer to cardiology')).toBeTruthy());
    // Interface: the heading, the status word, the closure frame and reason.
    expect(screen.getByText(uiMessage('ja', 'Follow-up tasks from this note'))).toBeTruthy();
    expect(screen.getByText(uiMessage('ja', 'Completed'))).toBeTruthy();
    expect(
      screen.getByText(
        new RegExp(uiMessage('ja', 'Closed — {reason}', { reason: uiMessage('ja', 'The work was carried out elsewhere') })),
      ),
    ).toBeTruthy();
    // Record: untouched, and not in the catalog to begin with.
    expect(screen.getByText(/I will refer him to cardiology/)).toBeTruthy();
    expect(screen.getByText(/Faxed from the EMR\./)).toBeTruthy();
    expect(uiMessage('ja', 'Refer to cardiology')).toBe('Refer to cardiology');
    expect(uiMessage('ja', 'Faxed from the EMR.')).toBe('Faxed from the EMR.');
    // Nothing English is left of the panel's own copy.
    expect(screen.queryByText(/Follow-up tasks from this note/)).toBeNull();
    expect(screen.queryByText(/^Completed$/)).toBeNull();
  });

  it('puts the sentence about what closing does not mean in front of the Confirm button, translated', async () => {
    serve([task()]);
    inJapanese(<NoteFollowUpTasks noteId="note-1" epoch={0} />);
    await waitFor(() => expect(screen.getByRole('button', { name: uiMessage('ja', 'Complete') })).toBeTruthy());
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: uiMessage('ja', 'Complete') }));
    });
    expect(
      screen.getByText(
        uiMessage(
          'ja',
          'This closes the reminder. It does not send a referral, place an order, book an appointment or contact the patient — this app cannot do any of those, and cannot check whether they happened.',
        ),
      ),
    ).toBeTruthy();
    expect(screen.getByRole('radio', { name: new RegExp(uiMessage('ja', 'The work was carried out elsewhere')) })).toBeTruthy();
  });
});
