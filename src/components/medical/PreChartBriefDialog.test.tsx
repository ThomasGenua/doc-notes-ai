// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

/**
 * The properties under test are the ones that put the wrong chart under the
 * right name:
 *
 *   - switching appointments clears everything from the previous one, at once;
 *   - a response that arrives for an appointment no longer shown is dropped;
 *   - a brief the chart has moved past is never shown as current;
 *   - a failed refresh keeps the older brief only with its age and status on it.
 *
 * The route is mocked at the boundary the dialog actually calls. Nothing here
 * exercises the comparison itself — that is tested in server/src/clinical.
 */

import { createFakeDb } from '@/hooks/finishDayFakeDb';

const invoke = vi.fn();
/** The appointments the picker can read, filtered as the data API filters them. */
const db = createFakeDb();

vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    functions: { invoke: (...a: unknown[]) => invoke(...a) },
    from: (table: string) => db.from(table),
  },
}));

const { PreChartBriefDialog } = await import('./PreChartBriefDialog');

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const NOW = new Date().toISOString();

function response(overrides: Record<string, unknown> = {}) {
  return {
    data: {
      brief: 'Brief text.',
      cached: false,
      generated_at: NOW,
      window: { from: '2026-08-01T10:00:00Z', to: '2026-09-05T09:00:00Z', fromEncounterId: 'appt-prior' },
      prior: { id: 'appt-prior', scheduledAt: '2026-08-01T10:00:00Z', note: { id: 'note-prior', assessment: 'Stable.', plan: 'Recheck.' } },
      changes: [],
      coverage: [{ category: 'Clinical notes', available: true }],
      stale: false,
      staleReason: '',
      ...overrides,
    },
    error: null,
  };
}

const medicationChange = {
  kind: 'medication-started',
  summary: 'Metformin 500 mg started',
  conflict: false,
  sources: [
    { id: 'rx-000001', type: 'prescription', clinicalDate: null, recordedAt: '2026-08-20T12:00:00Z', version: null, excerpt: 'Metformin 500 mg twice daily' },
  ],
};

const resultChange = {
  kind: 'result-new',
  summary: 'New result: HbA1c',
  conflict: false,
  sources: [
    { id: 'lab-000001', type: 'lab-result', clinicalDate: '2026-08-15T00:00:00Z', recordedAt: '2026-08-28T09:30:00Z', version: null, excerpt: 'HbA1c 7.1 %' },
  ],
};

const noteChange = {
  kind: 'problem-added',
  summary: 'Problem added: Type 2 diabetes',
  conflict: false,
  sources: [
    { id: 'note-000001', type: 'clinical-note', clinicalDate: '2026-08-01T10:00:00Z', recordedAt: '2026-08-01T10:40:00Z', version: 2, excerpt: 'Type 2 diabetes, new' },
  ],
};

/** A visit as the picker reads it. The appointment being briefed is `appt-A` and belongs to `pat-1`. */
function visit(id: string, scheduledAt: string, over: Record<string, unknown> = {}) {
  return { id, patient_id: 'pat-1', status: 'completed', scheduled_at: scheduledAt, ...over };
}

function seedBriefedAppointments() {
  // Both appointments the tests brief belong to the same patient.
  db.tables.appointments = [
    visit('appt-A', '2026-09-05T09:00:00Z', { status: 'scheduled' }),
    visit('appt-A2', '2026-09-05T09:00:00Z', { status: 'scheduled' }),
  ];
}

beforeEach(() => {
  invoke.mockReset();
  db.reset();
  seedBriefedAppointments();
});
afterEach(() => cleanup());

describe('PreChartBriefDialog', () => {
  it('asks the route for the appointment it was opened for, without forcing', async () => {
    invoke.mockResolvedValue(response());
    render(<PreChartBriefDialog open onOpenChange={() => {}} appointmentId="appt-A" patientName="Synthetic Patient" />);

    await screen.findByText('Brief text.');
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(invoke.mock.calls[0][0]).toBe('pre-chart-brief');
    expect(invoke.mock.calls[0][1]).toEqual({ body: { appointmentId: 'appt-A', force: false, priorAppointmentId: undefined } });
    // The comparison period is stated, not implied.
    await screen.findByText(/comparing against the visit of 2026-08-01/i);
  });

  it('clears the previous appointment’s brief the moment the appointment changes', async () => {
    // Before: the dialog kept A's brief on screen under B's name until B's
    // request came back. Now nothing from A survives the switch.
    const b = deferred<unknown>();
    invoke
      .mockResolvedValueOnce(response({ brief: 'Brief for A.' }))
      .mockReturnValueOnce(b.promise);

    const { rerender } = render(
      <PreChartBriefDialog open onOpenChange={() => {}} appointmentId="appt-A" patientName="Patient A" />,
    );
    await screen.findByText('Brief for A.');

    rerender(<PreChartBriefDialog open onOpenChange={() => {}} appointmentId="appt-B" patientName="Patient B" />);

    await waitFor(() => expect(screen.queryByText('Brief for A.')).toBeNull());
    await screen.findByText(/reading the records/i);

    await act(async () => {
      b.resolve(response({ brief: 'Brief for B.' }));
      await b.promise;
    });
    await screen.findByText('Brief for B.');
    expect(screen.queryByText('Brief for A.')).toBeNull();
  });

  it('drops a late response for an appointment that is no longer shown', async () => {
    // A's request is slow. The clinician moves on to B, whose brief arrives
    // first. When A's answer finally lands it must not replace B's.
    const a = deferred<unknown>();
    invoke
      .mockReturnValueOnce(a.promise)
      .mockResolvedValueOnce(response({ brief: 'Brief for B.' }));

    const { rerender } = render(
      <PreChartBriefDialog open onOpenChange={() => {}} appointmentId="appt-A" patientName="Patient A" />,
    );
    await waitFor(() => expect(invoke).toHaveBeenCalledTimes(1));

    rerender(<PreChartBriefDialog open onOpenChange={() => {}} appointmentId="appt-B" patientName="Patient B" />);
    await screen.findByText('Brief for B.');

    await act(async () => {
      a.resolve(response({ brief: 'Brief for A.' }));
      await a.promise;
    });

    // Give any misapplied state a chance to render, then check it did not.
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByText('Brief for A.')).toBeNull();
    await screen.findByText('Brief for B.');
  });

  it('drops a late failure for an appointment that is no longer shown', async () => {
    const a = deferred<unknown>();
    invoke
      .mockReturnValueOnce(a.promise)
      .mockResolvedValueOnce(response({ brief: 'Brief for B.' }));

    const { rerender } = render(
      <PreChartBriefDialog open onOpenChange={() => {}} appointmentId="appt-A" />,
    );
    await waitFor(() => expect(invoke).toHaveBeenCalledTimes(1));
    rerender(<PreChartBriefDialog open onOpenChange={() => {}} appointmentId="appt-B" />);
    await screen.findByText('Brief for B.');

    await act(async () => {
      a.reject(new Error('A timed out'));
      await a.promise.catch(() => {});
    });
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByText(/A timed out/)).toBeNull();
    expect(screen.queryByText(/previous brief/i)).toBeNull();
  });

  it('says exactly that no changes were found, and what was looked at', async () => {
    invoke.mockResolvedValue(
      response({
        brief: 'No changes found in the available records.',
        changes: [],
        coverage: [
          { category: 'Clinical notes', available: true },
          { category: 'Imported documents and reports', available: false, reason: 'not read by this comparison' },
          { category: 'Results', available: true, truncated: true },
        ],
      }),
    );
    render(<PreChartBriefDialog open onOpenChange={() => {}} appointmentId="appt-A" />);

    // Once. The brief text is already that sentence, so the empty state is
    // not repeated under it.
    expect(await screen.findAllByText('No changes found in the available records.')).toHaveLength(1);
    await screen.findByText(/Imported documents and reports: not available — not read by this comparison/);
    await screen.findByText(/Results: read, but cut short by a limit/);
  });

  it('names the empty state when the brief text is something else', async () => {
    invoke.mockResolvedValue(response({ brief: 'Nothing to report.', changes: [] }));
    render(<PreChartBriefDialog open onOpenChange={() => {}} appointmentId="appt-A" />);
    await screen.findByText('Nothing to report.');
    await screen.findByText('No changes found in the available records.');
  });

  it('never labels a brief current once the route reports the chart has moved', async () => {
    invoke
      .mockResolvedValueOnce(
        response({
          cached: true,
          stale: true,
          staleReason: 'A prescription was added after this brief was written.',
          changes: [medicationChange],
        }),
      )
      .mockResolvedValueOnce(response({ cached: false, stale: false, changes: [medicationChange] }));

    render(<PreChartBriefDialog open onOpenChange={() => {}} appointmentId="appt-A" />);

    await screen.findByText(/this brief is out of date/i);
    await screen.findByText('A prescription was added after this brief was written.');
    const regenerate = screen.getByRole('button', { name: /regenerate now/i });

    fireEvent.click(regenerate);
    await waitFor(() => expect(invoke).toHaveBeenCalledTimes(2));
    expect((invoke.mock.calls[1][1] as { body: { force: boolean } }).body.force).toBe(true);

    await waitFor(() => expect(screen.queryByText(/this brief is out of date/i)).toBeNull());
    screen.getByRole('button', { name: /^regenerate$/i });
  });

  it('keeps the previous brief on a failed refresh, labelled as previous and with its age', async () => {
    const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();
    invoke
      .mockResolvedValueOnce(response({ brief: 'Older brief.', generated_at: twoHoursAgo, changes: [resultChange] }))
      .mockRejectedValueOnce(new Error('The AI service is unavailable.'));

    render(<PreChartBriefDialog open onOpenChange={() => {}} appointmentId="appt-A" />);
    await screen.findByText('Older brief.');

    fireEvent.click(screen.getByRole('button', { name: /regenerate/i }));

    await screen.findByText('The AI service is unavailable.');
    // Still on screen — but not as a current brief.
    await screen.findByText('Older brief.');
    await screen.findByText(/this is the previous brief — written 2 h ago/i);
    await screen.findByText(/the refresh failed, so the older brief is shown/i);
  });

  it('clears an error and a stale label with the appointment, not just the brief', async () => {
    invoke
      .mockRejectedValueOnce(new Error('Failed for A'))
      .mockResolvedValueOnce(response({ brief: 'Brief for B.' }));

    const { rerender } = render(<PreChartBriefDialog open onOpenChange={() => {}} appointmentId="appt-A" />);
    await screen.findByText('Failed for A');

    rerender(<PreChartBriefDialog open onOpenChange={() => {}} appointmentId="appt-B" />);
    await screen.findByText('Brief for B.');
    expect(screen.queryByText('Failed for A')).toBeNull();
  });

  it('shows clinical and recorded dates separately, and says when the clinical date is missing', async () => {
    invoke.mockResolvedValue(response({ changes: [medicationChange, resultChange] }));
    render(<PreChartBriefDialog open onOpenChange={() => {}} appointmentId="appt-A" />);

    await screen.findByText('New result: HbA1c');
    // A result uploaded on the 28th for a test on the 15th: both dates, named.
    await screen.findByText(/clinical date 2026-08-15 · recorded 2026-08-28/);
    // A prescription row carries no clinical date, and the line says so rather
    // than dressing the write timestamp up as one.
    await screen.findByText(/clinical date not recorded · recorded 2026-08-20/);
    await screen.findByText('“Metformin 500 mg twice daily”');
  });

  it('opens a clinical-note source in place, and shows other sources as references only', async () => {
    invoke.mockResolvedValue(response({ changes: [noteChange, resultChange] }));
    const onOpenNote = vi.fn();
    render(<PreChartBriefDialog open onOpenChange={() => {}} appointmentId="appt-A" onOpenNote={onOpenNote} />);

    await screen.findByText('Problem added: Type 2 diabetes');
    await screen.findByText(/version 2/);

    const openButtons = screen.getAllByRole('button', { name: /open record/i });
    // One for the note. None for the lab result, which has no screen to open.
    expect(openButtons).toHaveLength(1);
    fireEvent.click(openButtons[0]);
    expect(onOpenNote).toHaveBeenCalledWith('note-000001');

    // The prior visit's note is also openable.
    fireEvent.click(screen.getByRole('button', { name: /open the note/i }));
    expect(onOpenNote).toHaveBeenCalledWith('note-prior');
  });

  it('shows no open buttons at all when the caller cannot open notes', async () => {
    invoke.mockResolvedValue(response({ changes: [noteChange] }));
    render(<PreChartBriefDialog open onOpenChange={() => {}} appointmentId="appt-A" />);

    await screen.findByText('Problem added: Type 2 diabetes');
    expect(screen.queryByRole('button', { name: /open record/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /open the note/i })).toBeNull();
  });

  it('flags a conflict for the clinician to decide, in its own group', async () => {
    invoke.mockResolvedValue(
      response({
        changes: [
          {
            kind: 'conflict',
            summary: 'Two active metformin prescriptions with different doses',
            conflict: true,
            sources: [
              { id: 'rx-000001', type: 'prescription', clinicalDate: null, recordedAt: '2026-08-20T12:00:00Z', version: null, excerpt: 'Metformin 500 mg' },
              { id: 'rx-000002', type: 'prescription', clinicalDate: null, recordedAt: '2026-08-25T12:00:00Z', version: null, excerpt: 'Metformin 1000 mg' },
            ],
          },
        ],
      }),
    );
    render(<PreChartBriefDialog open onOpenChange={() => {}} appointmentId="appt-A" />);

    await screen.findByText('Sources disagree');
    await screen.findByText('Needs your decision');
  });

  it('offers a different prior visit only when there is more than one to choose from', async () => {
    db.tables.appointments!.push(visit('appt-prior', '2026-08-01T10:00:00Z'));
    invoke.mockResolvedValue(response());
    const { rerender } = render(<PreChartBriefDialog open onOpenChange={() => {}} appointmentId="appt-A" />);
    await screen.findByText('Brief text.');
    await new Promise((r) => setTimeout(r, 10));
    expect(screen.queryByLabelText(/compare against a different visit/i)).toBeNull();

    db.tables.appointments!.push(visit('appt-older', '2026-06-01T10:00:00Z'));
    rerender(<PreChartBriefDialog open onOpenChange={() => {}} appointmentId="appt-A2" />);
    await screen.findByText('Brief text.');
    await screen.findByLabelText(/compare against a different visit/i);
  });

  describe('the visits offered for comparison', () => {
    const optionsOf = async () => {
      const trigger = await screen.findByLabelText(/compare against a different visit/i);
      fireEvent.click(trigger);
      return (await screen.findAllByRole('option')).map((o) => o.textContent);
    };

    beforeEach(() => {
      // Mixed with the briefed patient's own: another patient's more recent
      // visit, and this patient's visits that are not completed or come after.
      db.tables.appointments!.push(
        visit('appt-prior', '2026-08-01T10:00:00Z'),
        visit('appt-older', '2026-06-01T10:00:00Z'),
        visit('other-recent', '2026-08-20T10:00:00Z', { patient_id: 'pat-2' }),
        visit('other-older', '2026-07-01T10:00:00Z', { patient_id: 'pat-3' }),
        visit('skipped', '2026-08-10T10:00:00Z', { status: 'scheduled' }),
        visit('cancelled', '2026-08-11T10:00:00Z', { status: 'cancelled' }),
        visit('later', '2026-09-20T10:00:00Z'),
      );
      // jsdom lacks what Radix's select needs to open.
      window.HTMLElement.prototype.scrollIntoView = vi.fn();
      window.HTMLElement.prototype.hasPointerCapture = vi.fn();
      window.HTMLElement.prototype.releasePointerCapture = vi.fn();
    });

    it("lists only the appointment's own patient's earlier completed visits", async () => {
      invoke.mockResolvedValue(response());
      render(<PreChartBriefDialog open onOpenChange={() => {}} appointmentId="appt-A" />);
      await screen.findByText('Brief text.');
      const options = await optionsOf();
      expect(options).toEqual(['Visit of 2026-08-01', 'Visit of 2026-06-01']);
    });

    it("asks for the patient's visits by patient, not for the clinician's last ten of anyone", async () => {
      invoke.mockResolvedValue(response());
      render(<PreChartBriefDialog open onOpenChange={() => {}} appointmentId="appt-A" />);
      await screen.findByText('Brief text.');
      await screen.findByLabelText(/compare against a different visit/i);
      const priors = db.to('appointments').find((q) => q.select === 'id, scheduled_at')!;
      expect(priors.filters).toContainEqual(['eq', 'patient_id', 'pat-1']);
      expect(priors.filters).toContainEqual(['eq', 'status', 'completed']);
    });

    it('offers nothing to compare against when the appointment has no patient', async () => {
      db.tables.appointments!.find((r) => r.id === 'appt-A')!.patient_id = null;
      invoke.mockResolvedValue(response());
      render(<PreChartBriefDialog open onOpenChange={() => {}} appointmentId="appt-A" />);
      await screen.findByText('Brief text.');
      await new Promise((r) => setTimeout(r, 20));
      expect(screen.queryByLabelText(/compare against a different visit/i)).toBeNull();
      // And no list of anyone else's visits was read in its place.
      expect(db.to('appointments').some((q) => q.select === 'id, scheduled_at')).toBe(false);
    });

    it('says so when the route refuses the chosen visit, instead of showing a first-visit brief', async () => {
      invoke.mockResolvedValueOnce(response());
      render(<PreChartBriefDialog open onOpenChange={() => {}} appointmentId="appt-A" />);
      await screen.findByText('Brief text.');
      invoke.mockResolvedValueOnce({ data: { error: "That visit is not one of this patient's visits" }, error: null });
      const trigger = await screen.findByLabelText(/compare against a different visit/i);
      fireEvent.click(trigger);
      fireEvent.click(await screen.findByRole('option', { name: 'Visit of 2026-06-01' }));
      await screen.findByText("That visit is not one of this patient's visits");
      expect(screen.queryByText(/First visit/)).toBeNull();
    });
  });

  it('does not show a brief the client cannot read as though it were one', async () => {
    invoke.mockResolvedValue({ data: { brief: '' }, error: null });
    render(<PreChartBriefDialog open onOpenChange={() => {}} appointmentId="appt-A" />);
    await screen.findByText(/came back in a form this screen cannot read/i);
  });
});
