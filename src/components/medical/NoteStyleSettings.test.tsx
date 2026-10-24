// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { DEFAULT_NOTE_STYLE, type NoteStyle } from '@/lib/noteStyle';
import { SOAP_SECTIONS } from '@/lib/noteTemplate';

const invoke = vi.fn();
const readObservations = vi.fn();
vi.mock('@/integrations/supabase/client', () => ({
  supabase: { functions: { invoke: (name: string, options: unknown) => invoke(name, options) }, from: () => {
    const query = { select: () => query, eq: () => query, order: () => query, limit: () => readObservations() };
    return query;
  } },
}));

const { NoteStyleSettings } = await import('./NoteStyleSettings');

const onSave = vi.fn();

beforeEach(() => {
  cleanup();
  invoke.mockReset();
  readObservations.mockReset();
  readObservations.mockResolvedValue({ data: [], error: null });
  onSave.mockReset();
  onSave.mockResolvedValue({ error: null });
  invoke.mockResolvedValue({ data: { soapNote: 'Subjective:\nCough.' }, error: null });
});

function renderPanel(style: NoteStyle = DEFAULT_NOTE_STYLE) {
  return render(
    <NoteStyleSettings style={style} sections={SOAP_SECTIONS} onSave={onSave} />,
  );
}

async function openPanel() {
  fireEvent.click(screen.getByRole('button', { name: 'Note style' }));
  await screen.findByText('How your notes are written');
}

describe('explicit edit-pattern suggestions', () => {
  it('can restore the last saved style explicitly', async () => {
    const view = render(<NoteStyleSettings style={DEFAULT_NOTE_STYLE} sections={SOAP_SECTIONS} onSave={onSave} />);
    await openPanel();
    choose('note-style-length-brief');
    fireEvent.click(screen.getByRole('button', { name: 'Save note style' }));
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    const saved = onSave.mock.calls[0][0] as NoteStyle;
    view.rerender(<NoteStyleSettings style={saved} sections={SOAP_SECTIONS} onSave={onSave} />);
    await openPanel();
    fireEvent.click(screen.getByRole('button', { name: 'Undo last style change' }));
    await waitFor(() => expect(onSave).toHaveBeenLastCalledWith(DEFAULT_NOTE_STYLE));
  });
  it('offers repeated patterns without saving a preference automatically', async () => {
    readObservations.mockResolvedValue({ data: ['a','b','c'].map(note_id => ({ note_id, format_change: 'bullets', length_change: null })), error: null });
    render(<NoteStyleSettings physicianId="physician" style={DEFAULT_NOTE_STYLE} sections={SOAP_SECTIONS} onSave={onSave} />);
    await openPanel();
    await screen.findByText('3 notes changed toward bullets');
    expect(onSave).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Try in draft settings' }));
    expect(onSave).not.toHaveBeenCalled();
    expect(invoke).not.toHaveBeenCalled();
    expect(document.getElementById('note-style-format-bullets')?.getAttribute('data-state')).toBe('checked');
  });
  it('keeps saved settings intact when observations cannot be loaded', async () => {
    readObservations.mockResolvedValue({ data: null, error: { message: 'Unavailable' } });
    render(<NoteStyleSettings physicianId="physician" style={DEFAULT_NOTE_STYLE} sections={SOAP_SECTIONS} onSave={onSave} />);
    await openPanel();
    await screen.findByText('Edit-pattern suggestions could not be loaded. Your saved style is unchanged.');
    expect(onSave).not.toHaveBeenCalled();
  });
});

/**
 * Radix radios are buttons with role="radio"; clicking the label does not check
 * them. Addressed by id rather than by name: each option's hint is part of its
 * accessible name, so a name match can resolve to a neighbouring option.
 */
function choose(id: string) {
  fireEvent.click(document.getElementById(id)!);
}

describe('the preview', () => {
  it('sends no encounter content at all', async () => {
    // The whole reason a preview is safe to run at all. It used to be
    // `voice-to-note` with the patient omitted, and it carried the transcript
    // up from here — so "no patient is involved" was a claim this component
    // made about itself, on the one request shape that skipped the recorded
    // consent check.
    //
    // Now it is a function of its own and the transcript is the server's. The
    // assertion is about absence rather than about the right value being sent,
    // because there is no longer a right value to send: any transcript in this
    // body would be encounter content going out under a consent exemption.
    renderPanel();
    await openPanel();

    fireEvent.click(screen.getByRole('button', { name: /sample note/i }));
    await waitFor(() => expect(invoke).toHaveBeenCalled());

    const [name, options] = invoke.mock.calls[0] as [string, { body: Record<string, unknown> }];
    expect(name).toBe('note-style-preview');
    expect(options.body.transcript).toBeUndefined();
    expect(options.body.patientId).toBeUndefined();
    expect(options.body.patientContext).toBeUndefined();
    // No consent flag either: there is no patient to have consented.
    expect(options.body.aiConsent).toBeUndefined();
  });

  it('generates both sides so the clinician sees the change, not just the result', async () => {
    renderPanel();
    await openPanel();

    choose('note-style-length-brief');
    fireEvent.click(screen.getByRole('button', { name: /Compare with your current style/i }));

    await waitFor(() => expect(invoke).toHaveBeenCalledTimes(2));
    const styles = invoke.mock.calls.map(
      ([, options]) => (options as { body: Record<string, unknown> }).body.noteLength,
    );
    expect(new Set(styles)).toEqual(new Set(['brief', 'standard']));
  });

  it('sends the reordered headings, so the preview shows the order that would be used', async () => {
    renderPanel();
    await openPanel();

    fireEvent.click(screen.getByRole('button', { name: 'Move Plan up' }));
    fireEvent.click(screen.getByRole('button', { name: /Compare with your current style/i }));

    await waitFor(() => expect(invoke).toHaveBeenCalled());
    const body = (invoke.mock.calls[0]?.[1] as { body: Record<string, unknown> }).body;
    const headings = (body.sections as Array<{ heading: string }>).map((s) => s.heading);
    expect(headings).toEqual(['Subjective', 'Objective', 'Plan', 'Assessment']);
  });

  it('reports a failure instead of showing an empty note', async () => {
    invoke.mockResolvedValue({ data: null, error: { message: 'gateway unavailable' } });
    renderPanel();
    await openPanel();

    fireEvent.click(screen.getByRole('button', { name: /sample note/i }));
    expect(await screen.findByText('gateway unavailable')).toBeTruthy();
  });
});

describe('saving', () => {
  it('saves nothing until Save is pressed', async () => {
    // "A preview before saving" is only true if changing a control does not
    // save it.
    renderPanel();
    await openPanel();

    choose('note-style-format-bullets');
    expect(onSave).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Save note style' }));
    await waitFor(() => expect(onSave).toHaveBeenCalled());
    expect(onSave.mock.calls[0]?.[0]).toMatchObject({ format: 'bullets' });
  });

  it('discards pending changes when the panel is cancelled and reopened', async () => {
    renderPanel();
    await openPanel();

    choose('note-style-length-detailed');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    await openPanel();
    expect(document.getElementById('note-style-length-standard')?.getAttribute('aria-checked')).toBe(
      'true',
    );
    expect(onSave).not.toHaveBeenCalled();
  });

  it('keeps the panel open and names the reason when the save fails', async () => {
    onSave.mockResolvedValue({ error: { message: 'violates check constraint' } });
    renderPanel();
    await openPanel();

    fireEvent.click(screen.getByRole('button', { name: 'Save note style' }));
    expect(await screen.findByText('violates check constraint')).toBeTruthy();
    expect(screen.getByText('How your notes are written')).toBeTruthy();
  });
});

describe('section order', () => {
  it('shows the shape’s own order again when the order is cleared', async () => {
    // The panel is handed the shape *before* the stored order is applied, for
    // exactly this: given the ordered list, clearing the order would redisplay
    // the order it was clearing, and the reset would look broken until a save
    // and a reload.
    render(
      <NoteStyleSettings
        style={{ ...DEFAULT_NOTE_STYLE, sectionOrder: ['Plan', 'Assessment'] }}
        sections={SOAP_SECTIONS}
        onSave={onSave}
      />,
    );
    await openPanel();

    const order = () =>
      screen
        .getAllByRole('listitem')
        .map((li) => li.textContent?.replace(/Move.*/, '').trim());
    expect(order()).toEqual(['Plan', 'Assessment', 'Subjective', 'Objective']);

    fireEvent.click(screen.getByRole('button', { name: /Use the order this shape defines/ }));
    expect(order()).toEqual(['Subjective', 'Objective', 'Assessment', 'Plan']);

    fireEvent.click(screen.getByRole('button', { name: 'Save note style' }));
    await waitFor(() => expect(onSave).toHaveBeenCalled());
    expect(onSave.mock.calls[0]?.[0]).toMatchObject({ sectionOrder: [] });
  });

  it('saves the full heading list, not just the two that were swapped', async () => {
    // applySectionOrder drops headings the shape no longer has and appends ones
    // it gained. A partial list would silently reorder the rest on the next
    // read.
    render(<NoteStyleSettings style={DEFAULT_NOTE_STYLE} sections={SOAP_SECTIONS} onSave={onSave} />);
    await openPanel();

    fireEvent.click(screen.getByRole('button', { name: 'Move Plan up' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save note style' }));

    await waitFor(() => expect(onSave).toHaveBeenCalled());
    expect(onSave.mock.calls[0]?.[0]).toMatchObject({
      sectionOrder: ['Subjective', 'Objective', 'Plan', 'Assessment'],
    });
  });
});

describe('organisation', () => {
  it('is disabled, and says why, while a template owns the shape', async () => {
    render(
      <NoteStyleSettings
        style={DEFAULT_NOTE_STYLE}
        sections={SOAP_SECTIONS}
        templateName="Physiotherapy"
        onSave={onSave}
      />,
    );
    await openPanel();

    expect(
      document.getElementById('note-style-organization-problem-oriented')?.hasAttribute('disabled'),
    ).toBe(true);
    expect(screen.getByText(/applies only without a template/)).toBeTruthy();
  });
});
