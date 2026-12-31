// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { buildFindings } from '@/lib/reviewFindings';
import { buildReviewSources } from '@/lib/reviewSources';

const invoke = vi.fn();
vi.mock('@/integrations/supabase/client', () => ({
  supabase: { functions: { invoke: (...a: unknown[]) => invoke(...a) } },
}));

const { FindingRevisionDialog } = await import('./FindingRevisionDialog');

const HEADINGS = ['Subjective', 'Objective', 'Plan'];

const NOTE = [
  'Subjective',
  'Right knee pain since Tuesday.',
  '',
  'Objective',
  'Knee swollen and warm.',
  '',
  'Plan',
  'Ibuprofen 400 mg three times daily.',
].join('\n');

const TRANSCRIPT =
  'Patient: my right knee has been painful since Tuesday. And I am allergic to penicillin.';

const sources = buildReviewSources({ transcript: TRANSCRIPT });

const unsupported = buildFindings(
  [{ text: 'Ibuprofen 400 mg three times daily.', section: 'plan', status: 'unsupported', evidence: '' }],
  [],
  sources,
  NOTE,
)[0]!;

const omission = buildFindings(
  [],
  [{ summary: 'A penicillin allergy was discussed.', quote: 'allergic to penicillin', category: 'allergy' }],
  sources,
  NOTE,
)[0]!;

beforeEach(() => {
  invoke.mockReset();
});
afterEach(() => {
  cleanup();
});

function renderDialog(finding = unsupported, onApply = vi.fn(), note = NOTE, aiConsented = true) {
  render(
    <FindingRevisionDialog aiConsented={aiConsented}
      open
      onOpenChange={() => {}}
      finding={finding}
      note={note}
      sources={TRANSCRIPT}
      headings={HEADINGS}
      onApply={onApply}
    />,
  );
  return onApply;
}

describe('FindingRevisionDialog — correcting a claim', () => {
  it('opens with the finding restated and an instruction the clinician can read', async () => {
    renderDialog();
    // Not a hidden prompt assembled from the finding: what will be sent is on
    // screen and editable before it goes.
    const box = screen.getByLabelText(/what should change/i) as HTMLTextAreaElement;
    expect(box.value).toContain('Ibuprofen 400 mg three times daily.');
    expect(screen.getByText('Ibuprofen 400 mg three times daily.')).toBeTruthy();
  });

  it('applies nothing until a diff has been reviewed', async () => {
    const onApply = renderDialog();
    // Nothing has been proposed, so there is nothing to accept.
    expect(screen.getByRole('button', { name: /accept revision/i })).toHaveProperty('disabled', true);
    expect(onApply).not.toHaveBeenCalled();
  });

  it('shows the diff and names the section that changed', async () => {
    invoke.mockResolvedValue({
      data: { content: NOTE.replace('Ibuprofen 400 mg three times daily.', 'Analgesia as needed.') },
      error: null,
    });
    renderDialog();

    fireEvent.click(screen.getByRole('button', { name: /propose a revision/i }));
    await waitFor(() => expect(invoke).toHaveBeenCalled());

    await screen.findByText(/changes in: plan/i);
    expect(screen.getByText(/\+ Analgesia as needed\./)).toBeTruthy();
  });

  it('warns when the revision also changed a section nobody asked about', async () => {
    invoke.mockResolvedValue({
      data: {
        content: NOTE.replace('Ibuprofen 400 mg three times daily.', 'Analgesia as needed.').replace(
          'Knee swollen and warm.',
          'Knee swollen, warm and tender.',
        ),
      },
      error: null,
    });
    renderDialog();

    fireEvent.click(screen.getByRole('button', { name: /propose a revision/i }));
    await waitFor(() => expect(invoke).toHaveBeenCalled());

    // "Change only the Plan" is an instruction to a model, not a guarantee.
    await screen.findByText(/this also changes Objective, which you did not ask for/i);
  });

  it('hands back the previous text so the revision can be undone', async () => {
    const revised = NOTE.replace('Ibuprofen 400 mg three times daily.', 'Analgesia as needed.');
    invoke.mockResolvedValue({ data: { content: revised }, error: null });
    const onApply = renderDialog();

    fireEvent.click(screen.getByRole('button', { name: /propose a revision/i }));
    await waitFor(() => expect(invoke).toHaveBeenCalled());
    await screen.findByText(/changes in: plan/i);
    expect(screen.getByText('Missing from draft')).toBeTruthy();
    expect(screen.getByRole('button', { name: /accept revision/i })).toHaveProperty('disabled', true);
    fireEvent.click(screen.getByLabelText(/I checked these changes/));
    fireEvent.click(screen.getByRole('button', { name: /accept revision/i }));

    expect(onApply).toHaveBeenCalledWith(revised, NOTE);
  });

  it('invalidates a proposal when only the visit sources change', async () => {
    invoke.mockResolvedValue({ data: { content: NOTE.replace('three times daily', 'weekly') }, error: null });
    const props = { open: true, onOpenChange: vi.fn(), onApply: vi.fn(), aiConsented: true,
      finding: unsupported, headings: HEADINGS, note: NOTE, sources: TRANSCRIPT };
    const view = render(<FindingRevisionDialog {...props} />);
    fireEvent.click(screen.getByRole('button', { name: /propose a revision/i }));
    fireEvent.click(await screen.findByLabelText(/I checked these changes/));
    expect(screen.getByRole('button', { name: /accept revision/i })).toHaveProperty('disabled', false);
    view.rerender(<FindingRevisionDialog {...props} sources="Updated transcript" />);
    expect(screen.getByRole('button', { name: /accept revision/i })).toHaveProperty('disabled', true);
    expect(props.onApply).not.toHaveBeenCalled();
  });

  it('refuses to apply a revision computed against a note that has since changed', async () => {
    // The whole reason a diff is reviewable: an edit made while reading it
    // would be silently discarded, and would not appear in the diff that was
    // approved because the diff was computed against a note that is gone.
    let settle: (value: unknown) => void = () => {};
    invoke.mockImplementation(() => new Promise((resolve) => (settle = resolve)));

    const onApply = vi.fn();
    const { rerender } = render(
      <FindingRevisionDialog aiConsented
        open
        onOpenChange={() => {}}
        finding={unsupported}
        note={NOTE}
        sources={TRANSCRIPT}
        headings={HEADINGS}
        onApply={onApply}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /propose a revision/i }));
    await waitFor(() => expect(invoke).toHaveBeenCalled());

    const revised = NOTE.replace('Ibuprofen 400 mg three times daily.', 'Analgesia as needed.');
    await act(async () => {
      settle({ data: { content: revised }, error: null });
    });

    // The clinician kept typing while the revision was being prepared.
    const edited = `${NOTE}\nSafety-netting advice given.`;
    await act(async () => {
      rerender(
        <FindingRevisionDialog aiConsented
          open
          onOpenChange={() => {}}
          finding={unsupported}
          note={edited}
          sources={TRANSCRIPT}
          headings={HEADINGS}
          onApply={onApply}
        />,
      );
    });

    fireEvent.click(screen.getByRole('button', { name: /accept revision/i }));

    expect(onApply).not.toHaveBeenCalled();
    await screen.findByText(/the note changed while this revision was being prepared/i);
  });

  it('applies nothing when the revision is cancelled', async () => {
    invoke.mockResolvedValue({
      data: { content: NOTE.replace('Ibuprofen 400 mg three times daily.', 'Analgesia as needed.') },
      error: null,
    });
    const onApply = vi.fn();
    const closed: boolean[] = [];
    render(
      <FindingRevisionDialog aiConsented
        open
        onOpenChange={(next) => closed.push(next)}
        finding={unsupported}
        note={NOTE}
        sources={TRANSCRIPT}
        headings={HEADINGS}
        onApply={onApply}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /propose a revision/i }));
    await screen.findByText(/changes in: plan/i);
    fireEvent.click(screen.getByRole('button', { name: /^cancel$/i }));

    expect(onApply).not.toHaveBeenCalled();
    expect(closed).toContain(false);
  });

  it('reports a refusal above the diff rather than filing it as clinical text', async () => {
    invoke.mockResolvedValue({
      data: {
        content: `${NOTE.replace('Ibuprofen 400 mg three times daily.', 'Analgesia as needed.')}\nNOT APPLIED: the transcript does not name a dose.`,
      },
      error: null,
    });
    renderDialog();

    fireEvent.click(screen.getByRole('button', { name: /propose a revision/i }));
    await waitFor(() => expect(invoke).toHaveBeenCalled());

    await screen.findByText(/the transcript does not name a dose/i);
    // Lifted out of the note text, so it cannot reach the chart.
    expect(screen.queryByText(/\+ NOT APPLIED/)).toBeNull();
  });

  it('says so when the revision came back identical', async () => {
    invoke.mockResolvedValue({ data: { content: NOTE }, error: null });
    renderDialog();

    fireEvent.click(screen.getByRole('button', { name: /propose a revision/i }));
    await waitFor(() => expect(invoke).toHaveBeenCalled());

    await screen.findByText(/came back identical to the current note/i);
    expect(screen.getByRole('button', { name: /accept revision/i })).toHaveProperty('disabled', true);
  });

  it('surfaces a failed request without applying anything', async () => {
    invoke.mockRejectedValue(new Error('gateway unavailable'));
    const onApply = renderDialog();

    fireEvent.click(screen.getByRole('button', { name: /propose a revision/i }));
    await screen.findByText(/gateway unavailable/i);
    expect(onApply).not.toHaveBeenCalled();
  });
});

describe('FindingRevisionDialog — adding an omission', () => {
  it('previews the exact insertion without calling a model', async () => {
    const onApply = renderDialog(omission);

    // The clinician has read the quote and picks the section; nothing here is
    // a judgement worth handing to a model.
    fireEvent.change(screen.getByLabelText(/add it to/i), { target: { value: 'Subjective' } });

    await screen.findByText(/changes in: subjective/i);
    expect(screen.getByText(/\+ allergic to penicillin/)).toBeTruthy();
    expect(invoke).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: /^insert$/i }));
    const [next, previous] = onApply.mock.calls[0]!;
    expect(previous).toBe(NOTE);
    expect(next).toContain('Right knee pain since Tuesday.\nallergic to penicillin');
    // Every other section untouched.
    expect((next as string).slice((next as string).indexOf('Objective'))).toBe(
      NOTE.slice(NOTE.indexOf('Objective')),
    );
  });

  it('seeds the line from the source quote rather than a summary of it', async () => {
    renderDialog(omission);
    const box = screen.getByLabelText(/line to add/i) as HTMLTextAreaElement;
    expect(box.value).toBe('allergic to penicillin');
  });

  it('does not offer to ask a model for an insertion', async () => {
    renderDialog(omission);
    expect(screen.queryByRole('button', { name: /propose a revision/i })).toBeNull();
  });
});


describe('FindingRevisionDialog — consent for this visit', () => {
  it('does not ask the AI service for a rewrite without it, and says why', () => {
    renderDialog(unsupported, vi.fn(), NOTE, false);
    expect((screen.getByRole('button', { name: /propose a revision/i }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/Record the patient's consent before sending a transcript/i)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /propose a revision/i }));
    expect(invoke).not.toHaveBeenCalled();
  });

  it('still inserts an omission, which involves no AI service', () => {
    const onApply = renderDialog(omission, vi.fn(), NOTE, false);
    expect(screen.queryByText(/Record the patient's consent/i)).toBeNull();
    expect(invoke).not.toHaveBeenCalled();
    expect(onApply).not.toHaveBeenCalled();
  });

  it('sends the consent it was given', async () => {
    invoke.mockResolvedValue({ data: { content: NOTE }, error: null });
    renderDialog();
    fireEvent.click(screen.getByRole('button', { name: /propose a revision/i }));
    await waitFor(() => expect(invoke).toHaveBeenCalled());
    expect(invoke.mock.calls[0]![1].body.aiConsent).toBe(true);
  });
});
