// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

/**
 * The properties under test are the ones that decide whether dictation is a
 * convenience or a way to write fiction into a chart:
 *
 *   the clinician's classification is what is sent, not the guess;
 *   what was dictated is on the record before anything is generated;
 *   a contradiction is lifted out of the note and shown above the diff;
 *   nothing reaches the note until a person accepts a diff;
 *   a note that moved under the request cannot be overwritten by it;
 *   an accepted supplement is stamped, and a failed stamp applies nothing.
 */

const invoke = vi.fn();
const inserted: unknown[] = [];
const updated: unknown[] = [];
let insertError: { message: string } | null = null;
let updateError: { message: string } | null = null;

vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    functions: { invoke: (...a: unknown[]) => invoke(...a) },
    from: () => ({
      insert: (row: unknown) => {
        if (!insertError) inserted.push(row);
        return {
          select: () => ({
            maybeSingle: async () =>
              insertError ? { data: null, error: insertError } : { data: { id: `sup-${inserted.length}` }, error: null },
          }),
        };
      },
      update: (patch: unknown) => {
        const filters: Record<string, string> = {};
        const builder = {
          eq: (col: string, value: string) => {
            filters[col] = value;
            return builder;
          },
          select: () => ({
            maybeSingle: async () => {
              const { id } = filters;
              const matches = filters.note_id === 'note-1' && filters.physician_id === 'phys-1';
              if (!updateError && matches) updated.push({ patch, id });
              return { data: updateError || !matches ? null : { id }, error: updateError };
            },
          }),
        };
        return builder;
      },
    }),
  },
}));

vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'phys-1' } }) }));
/** What the dialog last asked the dictation hook for, and what the hook reports back. */
let dictationOptions: { patientId?: string | null; aiConsent?: boolean; browserPreview?: boolean } = {};
let dictationError: string | null = null;
vi.mock('@/hooks/useVoiceDictation', () => ({
  useVoiceDictation: (options: typeof dictationOptions) => {
    dictationOptions = options;
    return {
      isListening: false,
      isTranscribing: false,
      error: dictationError,
      transcript: '',
      interimTranscript: '',
      isSupported: true,
      toggleListening: vi.fn(),
      clearTranscript: vi.fn(),
    };
  },
}));

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
  Element.prototype.hasPointerCapture = vi.fn(() => false);
  Element.prototype.releasePointerCapture = vi.fn();
});

const { DictationSupplementDialog } = await import('./DictationSupplementDialog');

const NOTE = `Subjective:
Right ankle injury on Saturday.

Objective:
Not documented.

Assessment:
Likely sprain.

Plan:
Ibuprofen 400 mg three times daily.`;

const TRANSCRIPT = 'clinician i will have a proper look at it now';
const HEADINGS = ['Subjective', 'Objective', 'Assessment', 'Plan'];

function renderDialog(props: Partial<React.ComponentProps<typeof DictationSupplementDialog>> = {}) {
  const onApply = vi.fn();
  const result = render(
    <DictationSupplementDialog
      open
      onOpenChange={() => {}}
      noteId="note-1"
      patientId="pat-1"
      note={NOTE}
      transcript={TRANSCRIPT}
      headings={HEADINGS}
      aiConsented
      onApply={onApply}
      {...props}
    />,
  );
  return { ...result, onApply };
}

function type(text: string) {
  fireEvent.change(screen.getByLabelText('What do you want to add?'), { target: { value: text } });
}

async function generate() {
  fireEvent.click(screen.getByRole('button', { name: 'Add to the note' }));
  await waitFor(() => expect(invoke).toHaveBeenCalled());
}

/** The body the route was sent on the most recent call. */
function sentBody() {
  return (invoke.mock.calls.at(-1)?.[1] as { body: Record<string, unknown> }).body;
}

beforeEach(() => {
  invoke.mockReset();
  inserted.length = 0;
  updated.length = 0;
  insertError = null;
  updateError = null;
  dictationError = null;
  dictationOptions = {};
  invoke.mockResolvedValue({ data: { content: `${NOTE}\n\nAdded line.` }, error: null });
});
afterEach(() => cleanup());

describe('DictationSupplementDialog — consent and dictation errors', () => {
  it('passes the patient\'s recorded consent to the microphone and keeps the browser preview off', () => {
    renderDialog();
    expect(dictationOptions.aiConsent).toBe(true);
    expect(dictationOptions.patientId).toBe('pat-1');
    // Not asked for: the browser vendor's speech service is never started here.
    expect(dictationOptions.browserPreview ?? false).toBe(false);
  });

  it('turns the microphone and the edit off, with the reason, when no consent is on file', () => {
    renderDialog({ aiConsented: false });
    expect(dictationOptions.aiConsent).toBe(false);
    expect((screen.getByRole('button', { name: 'Dictate' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/needs this patient's consent on file/i)).toBeTruthy();
    type('The chest was clear');
    expect((screen.getByRole('button', { name: 'Add to the note' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Add to the note' }));
    expect(invoke).not.toHaveBeenCalled();
    expect(inserted).toEqual([]);
  });

  it('shows the dictation error instead of failing silently', () => {
    dictationError = 'Record the patient\'s consent first (aiConsent).';
    renderDialog();
    expect(screen.getByRole('alert').textContent).toContain('Record the patient');
  });
});

describe('DictationSupplementDialog', () => {
  it('guesses the kind from the wording, and sends the guess when it is left alone', async () => {
    renderDialog();
    type('Move the differential into the plan');
    // The guess is a seed, and it is visible as one: the control shows it.
    expect((screen.getByLabelText(/An instruction to edit/) as HTMLInputElement).getAttribute('data-state')).toBe('checked');
    await generate();
    expect(sentBody().supplement).toEqual({ body: 'Move the differential into the plan', kind: 'instruction' });
  });

  it('sends the clinician’s choice, not the guess, once they change it', async () => {
    // The case the guess gets wrong: "add that ..." reads as an imperative and
    // is a clinical finding. The clinician overrides, and the override is what
    // decides whether the note may assert it.
    renderDialog();
    type('Add that the chest was clear with no added sounds');
    fireEvent.click(screen.getByLabelText(/Clinical findings/));
    await generate();
    expect(sentBody().supplement).toMatchObject({ kind: 'finding' });
  });

  it('keeps the clinician’s choice when they keep typing afterwards', async () => {
    // The guess follows the text until it is touched. After that it must not
    // silently revert — the classification would change under them.
    renderDialog();
    type('On examination the ankle was swollen');
    fireEvent.click(screen.getByLabelText(/An instruction to edit/));
    type('On examination the ankle was swollen and tender');
    expect((screen.getByLabelText(/An instruction to edit/) as HTMLInputElement).getAttribute('data-state')).toBe('checked');
    await generate();
    expect(sentBody().supplement).toMatchObject({ kind: 'instruction' });
  });

  it('records what was dictated before it generates anything', async () => {
    renderDialog();
    type('Swelling over the lateral malleolus');
    await generate();
    // Written first, so a generation that fails still leaves the dictation on
    // the record rather than losing it.
    expect(inserted).toEqual([
      {
        note_id: 'note-1',
        patient_id: 'pat-1',
        physician_id: 'phys-1',
        body: 'Swelling over the lateral malleolus',
        kind: 'finding',
        target_section: null,
      },
    ]);
    expect(updated).toEqual([]);
  });

  it('keeps the record when the generation fails, and does not record it twice on retry', async () => {
    invoke.mockRejectedValueOnce(new Error('The AI service is unavailable.'));
    renderDialog();
    type('Swelling over the lateral malleolus');
    await generate();
    await screen.findByText('The AI service is unavailable.');
    expect(inserted).toHaveLength(1);

    invoke.mockResolvedValue({ data: { content: `${NOTE}\n\nAdded line.` }, error: null });
    fireEvent.click(screen.getByRole('button', { name: 'Add to the note' }));
    await screen.findByRole('button', { name: 'Apply' });
    expect(inserted).toHaveLength(1);
  });

  it('records an edited addition separately and stamps only the reviewed version', async () => {
    const { onApply } = renderDialog();
    type('Ankle was swollen');
    await generate();
    fireEvent.click(await screen.findByRole('button', { name: 'Back' }));
    type('Ankle was tender');
    invoke.mockResolvedValueOnce({ data: { content: `${NOTE}\nAnkle was tender.` }, error: null });
    await generate();
    fireEvent.click(await screen.findByRole('button', { name: 'Apply' }));
    await waitFor(() => expect(onApply).toHaveBeenCalledWith(`${NOTE}\nAnkle was tender.`));
    expect(inserted).toMatchObject([{ body: 'Ankle was swollen' }, { body: 'Ankle was tender' }]);
    expect(updated).toEqual([{ patch: { applied_at: expect.any(String) }, id: 'sup-2' }]);
  });

  it('requires confirmation for a changed schedule with the same dose', async () => {
    const revised = NOTE.replace('three times daily', 'weekly');
    invoke.mockResolvedValue({ data: { content: revised }, error: null });
    const { onApply } = renderDialog();
    type('Ibuprofen 400 mg weekly');
    fireEvent.click(screen.getByLabelText(/Clinical findings/));
    await generate();
    const apply = await screen.findByRole('button', { name: 'Apply' });
    expect(screen.getByText('Dosing frequency')).toBeTruthy();
    expect(screen.getByText('Dictated findings')).toBeTruthy();
    expect(apply).toHaveProperty('disabled', true);
    fireEvent.click(screen.getByLabelText(/I checked these changes/));
    fireEvent.click(apply);
    await waitFor(() => expect(onApply).toHaveBeenCalledWith(revised));
  });

  it('does not treat an editing instruction as a source of medication directions', async () => {
    renderDialog();
    type('Remove the line about ramipril 5 mg daily');
    fireEvent.click(screen.getByLabelText(/An instruction to edit/));
    await generate();
    await screen.findByRole('button', { name: 'Apply' });
    expect(screen.queryByText('Review medication directions')).toBeNull();
  });

  it('does not apply when the stamp matched no owned note row', async () => {
    const { onApply } = renderDialog({ noteId: 'note-2' });
    type('Ankle was tender');
    await generate();
    fireEvent.click(await screen.findByRole('button', { name: 'Apply' }));
    await screen.findByText(/Could not confirm the saved dictation/);
    expect(onApply).not.toHaveBeenCalled();
  });

  it('sends the section the clinician aimed at', async () => {
    renderDialog();
    type('Swelling over the lateral malleolus');
    fireEvent.click(screen.getByLabelText('Where should it go?'));
    fireEvent.click(await screen.findByRole('option', { name: 'Objective' }));
    await generate();
    expect(sentBody().section).toBe('Objective');
  });

  it('applies nothing until the clinician accepts the diff', async () => {
    const { onApply } = renderDialog();
    type('Swelling over the lateral malleolus');
    await generate();
    await screen.findByRole('button', { name: 'Apply' });
    expect(onApply).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    await waitFor(() => expect(onApply).toHaveBeenCalledWith(`${NOTE}\n\nAdded line.`));
    // Accepting is what stamps it. Only then is it composed into sources.
    expect(updated).toEqual([{ patch: { applied_at: expect.any(String) }, id: 'sup-1' }]);
  });

  it('lifts a contradiction out of the note and shows it above the diff', async () => {
    invoke.mockResolvedValue({
      data: {
        content: `${NOTE}\n\nSwelling over the lateral malleolus.\nCONTRADICTS: the note says no swelling was recorded, the dictation says there was swelling`,
      },
      error: null,
    });
    const { onApply } = renderDialog();
    type('Swelling over the lateral malleolus');
    await generate();

    await screen.findByText(/disagrees with what the note already says/i);
    await screen.findByText(/the note says no swelling was recorded/);
    // Nothing has been resolved, and the marker is not left in the chart text.
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    await waitFor(() => expect(onApply).toHaveBeenCalled());
    expect(onApply.mock.calls[0][0]).not.toMatch(/CONTRADICTS:/);
  });

  it('refuses to apply an addition written against a note that has since moved', async () => {
    const { rerender, onApply } = renderDialog();
    type('Swelling over the lateral malleolus');
    await generate();
    await screen.findByRole('button', { name: 'Apply' });

    // The clinician kept typing while the request was in flight. Applying now
    // would discard that, and it would not show in the diff they approved.
    rerender(
      <DictationSupplementDialog
        open
        onOpenChange={() => {}}
        noteId="note-1"
        patientId="pat-1"
        note={`${NOTE}\nSomething typed meanwhile.`}
        transcript={TRANSCRIPT}
        headings={HEADINGS}
        onApply={onApply}
      />,
    );

    await screen.findByText(/the note changed while this was being prepared/i);
    expect((screen.getByRole('button', { name: 'Apply' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('applies nothing when the acceptance could not be recorded', async () => {
    // Otherwise the note would carry an addition the record does not agree was
    // accepted, and composeSources would not count it as a source.
    updateError = { message: 'stamp failed' };
    const { onApply } = renderDialog();
    type('Swelling over the lateral malleolus');
    await generate();
    fireEvent.click(await screen.findByRole('button', { name: 'Apply' }));

    await screen.findByText(/could not be marked as accepted, so nothing was applied/i);
    expect(onApply).not.toHaveBeenCalled();
  });

  it('does not generate when the dictation could not be recorded at all', async () => {
    insertError = { message: 'insert refused' };
    renderDialog();
    type('Swelling over the lateral malleolus');
    fireEvent.click(screen.getByRole('button', { name: 'Add to the note' }));
    await screen.findByText('insert refused');
    expect(invoke).not.toHaveBeenCalled();
  });

  it('says so when there is no transcript to add to', async () => {
    renderDialog({ transcript: '' });
    await screen.findByText(/no transcript is stored for this note/i);
  });

  it('reports an unchanged note rather than offering an empty apply', async () => {
    invoke.mockResolvedValue({ data: { content: NOTE }, error: null });
    renderDialog();
    type('Swelling over the lateral malleolus');
    await generate();
    await screen.findByText(/came back unchanged/i);
    expect((screen.getByRole('button', { name: 'Apply' }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('DictationSupplementDialog — sections the addition touched', () => {
  const withObjective = NOTE.replace('Objective:\nNot documented.', 'Objective:\nSwelling over the lateral malleolus.');

  async function aimAt(heading: string) {
    fireEvent.click(screen.getByLabelText('Where should it go?'));
    fireEvent.click(await screen.findByRole('option', { name: heading }));
  }

  it('names a section the model changed that the clinician did not aim at, and still lets them decide', async () => {
    invoke.mockResolvedValue({
      data: { content: withObjective.replace('Ibuprofen 400 mg three times daily.', 'Ibuprofen 600 mg three times daily.') },
      error: null,
    });
    const { onApply } = renderDialog();
    type('Swelling over the lateral malleolus');
    await aimAt('Objective');
    await generate();

    const warning = await screen.findByText(/Requested section: Objective/);
    expect(warning.textContent).toContain('Requested section: Objective');
    expect(warning.textContent).toContain('Other changed sections: Plan');
    expect(screen.getByRole('button', { name: 'Apply' })).toHaveProperty('disabled', true);
    fireEvent.click(screen.getByLabelText(/I checked these changes/));
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    await waitFor(() => expect(onApply).toHaveBeenCalled());
  });

  it('says nothing extra when only the aimed-at section changed', async () => {
    invoke.mockResolvedValue({ data: { content: withObjective }, error: null });
    renderDialog();
    type('Swelling over the lateral malleolus');
    await aimAt('Objective');
    await generate();

    await screen.findByRole('button', { name: 'Apply' });
    expect(screen.queryByText(/Other changed sections/)).toBeNull();
    expect(screen.queryByText(/Sections this changes/)).toBeNull();
  });

  it('does not count a re-wrapped paragraph as a change', async () => {
    invoke.mockResolvedValue({
      data: { content: withObjective.replace('Right ankle injury on Saturday.', 'Right ankle injury\non Saturday.') },
      error: null,
    });
    renderDialog();
    type('Swelling over the lateral malleolus');
    await aimAt('Objective');
    await generate();

    await screen.findByRole('button', { name: 'Apply' });
    expect(screen.queryByText(/Other changed sections/)).toBeNull();
  });

  it('lists where an addition aimed at no particular section landed', async () => {
    invoke.mockResolvedValue({
      data: { content: withObjective.replace('Likely sprain.', 'Likely lateral ankle sprain.') },
      error: null,
    });
    renderDialog();
    type('Swelling over the lateral malleolus');
    await generate();

    expect((await screen.findByRole('status')).textContent).toBe('Sections this changes: Objective, Assessment.');
    expect(screen.queryByText(/Other changed sections/)).toBeNull();
  });
});
