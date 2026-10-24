// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { DEFAULT_NOTE_STYLE } from '@/lib/noteStyle';

const maybeSingle = vi.fn();
const update = vi.fn();
const select = vi.fn();

vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    from: () => ({
      select: (columns: string) => {
        select(columns);
        return { eq: () => ({ maybeSingle }) };
      },
      update: (row: unknown) => ({ eq: () => update(row) }),
    }),
  },
}));

let user: { id: string } | null = { id: 'phys-1' };
vi.mock('./useAuth', () => ({ useAuth: () => ({ user }) }));

const { useNoteStylePreferences } = await import('./useNoteStylePreferences');

beforeEach(() => {
  user = { id: 'phys-1' };
  maybeSingle.mockReset();
  update.mockReset();
  select.mockReset();
  maybeSingle.mockResolvedValue({ data: null, error: null });
  update.mockResolvedValue({ error: null });
});

describe('reading the clinician’s style', () => {
  it('reads it from the profile, not from the browser', async () => {
    maybeSingle.mockResolvedValue({
      data: {
        note_style_length: 'brief',
        note_style_format: 'bullets',
        note_style_organization: 'problem-oriented',
        note_section_order: ['Findings', 'Reason for Visit'],
      },
      error: null,
    });

    const { result } = renderHook(() => useNoteStylePreferences());
    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(result.current.length).toBe('brief');
    expect(result.current.format).toBe('bullets');
    expect(result.current.organization).toBe('problem-oriented');
    expect(result.current.sectionOrder).toEqual(['Findings', 'Reason for Visit']);
    // The whole point of moving off localStorage: it follows the account, so
    // the second workstation sees the same thing.
    expect(localStorage.length).toBe(0);
  });

  it('asks for exactly the four columns it uses', async () => {
    renderHook(() => useNoteStylePreferences());
    await waitFor(() => expect(select).toHaveBeenCalled());
    const columns = select.mock.calls[0]?.[0] as string;
    for (const column of [
      'note_style_length',
      'note_style_format',
      'note_style_organization',
      'note_section_order',
    ]) {
      expect(columns).toContain(column);
    }
  });

  it('reads a profile that predates the migration as the default style', async () => {
    maybeSingle.mockResolvedValue({ data: {}, error: null });
    const { result } = renderHook(() => useNoteStylePreferences());
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current).toMatchObject(DEFAULT_NOTE_STYLE);
    expect(result.current.error).toBeNull();
  });

  it('falls back to the default style and says so when the profile cannot be read', async () => {
    // Silently generating in the default style while showing the clinician
    // their saved settings is the failure that matters here.
    maybeSingle.mockResolvedValue({ data: null, error: { message: 'permission denied' } });
    const { result } = renderHook(() => useNoteStylePreferences());
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current).toMatchObject(DEFAULT_NOTE_STYLE);
    expect(result.current.error).toBe('permission denied');
  });

  it('does not query for a signed-out user', async () => {
    user = null;
    const { result } = renderHook(() => useNoteStylePreferences());
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(maybeSingle).not.toHaveBeenCalled();
    expect(result.current).toMatchObject(DEFAULT_NOTE_STYLE);
  });
});

describe('saving', () => {
  it('writes only the fields that changed, under their column names', async () => {
    const { result } = renderHook(() => useNoteStylePreferences());
    await waitFor(() => expect(result.current.loading).toBe(false));

    await act(async () => {
      await result.current.save({ length: 'brief' });
    });

    expect(update).toHaveBeenCalledWith({ note_style_length: 'brief' });
    expect(result.current.length).toBe('brief');
    expect(result.current.format).toBe('mixed');
  });

  it('writes every field when the whole style is saved', async () => {
    const { result } = renderHook(() => useNoteStylePreferences());
    await waitFor(() => expect(result.current.loading).toBe(false));

    await act(async () => {
      await result.current.save({
        length: 'detailed',
        format: 'prose',
        organization: 'problem-oriented',
        sectionOrder: ['Findings'],
      });
    });

    expect(update).toHaveBeenCalledWith({
      note_style_length: 'detailed',
      note_style_format: 'prose',
      note_style_organization: 'problem-oriented',
      note_section_order: ['Findings'],
    });
  });

  it('saves an emptied section order, rather than reading it as "nothing to change"', async () => {
    // Clearing the order back to the shape's own is a real edit. Treating an
    // empty array as absent would make the reset button do nothing.
    const { result } = renderHook(() => useNoteStylePreferences());
    await waitFor(() => expect(result.current.loading).toBe(false));

    await act(async () => {
      await result.current.save({ sectionOrder: [] });
    });

    expect(update).toHaveBeenCalledWith({ note_section_order: [] });
  });

  it('does not move local state when the write failed', async () => {
    // Showing a saved value that is not saved is how a clinician comes to
    // believe a setting is in force when the next note was generated without it.
    update.mockResolvedValue({ error: { message: 'violates check constraint' } });
    const { result } = renderHook(() => useNoteStylePreferences());
    await waitFor(() => expect(result.current.loading).toBe(false));

    let outcome: { error: unknown } | undefined;
    await act(async () => {
      outcome = await result.current.save({ length: 'brief' });
    });

    expect(outcome?.error).toBeTruthy();
    expect(result.current.length).toBe('standard');
  });

  it('refuses to write for a signed-out user', async () => {
    user = null;
    const { result } = renderHook(() => useNoteStylePreferences());
    await waitFor(() => expect(result.current.loading).toBe(false));

    let outcome: { error: unknown } | undefined;
    await act(async () => {
      outcome = await result.current.save({ length: 'brief' });
    });

    expect(outcome?.error).toBeTruthy();
    expect(update).not.toHaveBeenCalled();
  });
});
