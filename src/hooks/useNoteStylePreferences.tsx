import { useCallback, useEffect, useState } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from './useAuth';
import { DEFAULT_NOTE_STYLE, parseNoteStyle, type NoteStyle } from '@/lib/noteStyle';

/**
 * The clinician's house style, held on `profiles`.
 *
 * On the profile rather than in the browser, unlike `useScribePreferences`.
 * That hook's reasoning — the template and the languages follow the room, not
 * the person — genuinely holds for a French-language clinic on a shared
 * workstation. It does not hold for how someone writes: a physician who has
 * spent an afternoon getting notes to read the way they write should not lose
 * it by moving to the second exam room. This follows `usePdfTemplatePreferences`
 * instead, which made the same move for the same reason.
 *
 * There is no localStorage import path here, because there was never a browser
 * copy of this to import. A profile that predates the migration reads as the
 * neutral style, which is exactly what it was doing before.
 *
 * `loading` is distinct from "the neutral style". A panel that rendered the
 * defaults while the profile was still in flight would show a clinician their
 * settings reset, and a save from that state would write the reset.
 */

export interface NoteStylePreferences extends NoteStyle {
  loading: boolean;
  /** Set when the profile could not be read. The panel says so rather than lying. */
  error: string | null;
}

export function useNoteStylePreferences() {
  const { user } = useAuth();
  const userId = user?.id;
  const [state, setState] = useState<NoteStylePreferences>({
    ...DEFAULT_NOTE_STYLE,
    loading: true,
    error: null,
  });

  useEffect(() => {
    if (!userId) {
      setState({ ...DEFAULT_NOTE_STYLE, loading: false, error: null });
      return;
    }
    let cancelled = false;

    void (async () => {
      const { data, error } = await supabase
        .from('profiles')
        .select(
          'note_style_length, note_style_format, note_style_organization, note_section_order',
        )
        .eq('user_id', userId)
        .maybeSingle();

      if (cancelled) return;

      if (error) {
        // Left at the neutral style, and said so. Guessing at a style the
        // clinician may have set and silently generating with it would be
        // worse than generating with the default and naming the failure.
        setState({
          ...DEFAULT_NOTE_STYLE,
          loading: false,
          error: error.message || 'Could not read your note style.',
        });
        return;
      }

      setState({ ...parseNoteStyle(data), loading: false, error: null });
    })();

    return () => {
      cancelled = true;
    };
  }, [userId]);

  /**
   * Writes a patch and reflects it locally on success.
   *
   * Local state moves only after the write lands, the same order
   * `usePdfTemplatePreferences` uses: showing a saved value that is not saved
   * is how a clinician comes to believe a setting is in force when the next
   * note was generated without it.
   */
  const save = useCallback(
    async (patch: Partial<NoteStyle>) => {
      if (!userId) return { error: new Error('Not signed in') };

      const row: Record<string, unknown> = {};
      if (patch.length !== undefined) row.note_style_length = patch.length;
      if (patch.format !== undefined) row.note_style_format = patch.format;
      if (patch.organization !== undefined) row.note_style_organization = patch.organization;
      if (patch.sectionOrder !== undefined) row.note_section_order = patch.sectionOrder;
      if (Object.keys(row).length === 0) return { error: null };

      const { error } = await supabase.from('profiles').update(row).eq('user_id', userId);
      if (error) return { error };

      setState((prev) => ({ ...prev, ...patch, error: null }));
      return { error: null };
    },
    [userId],
  );

  return { ...state, save };
}
