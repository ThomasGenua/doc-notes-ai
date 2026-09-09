import { useCallback, useEffect, useState } from 'react';
import { isSupportedLanguage, MIXED_LANGUAGE } from '@/lib/languages';

/**
 * What the scribe was last set to: which note template, and which languages.
 *
 * Kept in the browser rather than on the profile because these follow the room
 * rather than the person — a clinician running a French-language clinic on
 * Tuesdays sets it once on that machine — and because none of it is patient
 * data. The key is classified in src/lib/phiStorage.ts alongside every other
 * key the app writes, which is what stops it being quietly forgotten at
 * sign-out review.
 *
 * Values are validated on read. A template that has since been deleted, or a
 * language code that is no longer offered, reads as unset instead of being
 * sent to the server and rejected after the encounter has already been
 * recorded.
 */

export const SCRIBE_PREFERENCES_KEY = 'scribe_preferences_v1';

export interface ScribePreferences {
  /** note_templates.id, or null for the built-in SOAP shape. */
  templateId: string | null;
  /** Spoken language, or null to let the model detect it. */
  encounterLanguage: string | null;
  /** Language to write the note in, or null to follow the transcript. */
  noteLanguage: string | null;
}

const EMPTY: ScribePreferences = {
  templateId: null,
  encounterLanguage: null,
  noteLanguage: null,
};

function read(): ScribePreferences {
  try {
    const raw = localStorage.getItem(SCRIBE_PREFERENCES_KEY);
    if (!raw) return EMPTY;
    const parsed = JSON.parse(raw) as Partial<ScribePreferences>;
    return {
      templateId: typeof parsed.templateId === 'string' ? parsed.templateId : null,
      // A code dropped from the list would 400 at the point of use, which is
      // after the clinician has finished speaking. Treat it as unset instead.
      encounterLanguage:
        typeof parsed.encounterLanguage === 'string' && (parsed.encounterLanguage === MIXED_LANGUAGE || isSupportedLanguage(parsed.encounterLanguage))
          ? parsed.encounterLanguage
          : null,
      noteLanguage:
        typeof parsed.noteLanguage === 'string' && isSupportedLanguage(parsed.noteLanguage)
          ? parsed.noteLanguage
          : null,
    };
  } catch {
    return EMPTY;
  }
}

export function useScribePreferences() {
  const [preferences, setPreferences] = useState<ScribePreferences>(read);

  useEffect(() => {
    try {
      localStorage.setItem(SCRIBE_PREFERENCES_KEY, JSON.stringify(preferences));
    } catch {
      // Storage disabled or full. The selection still applies for this
      // session; only remembering it fails, which is not worth interrupting a
      // consultation for.
    }
  }, [preferences]);

  const update = useCallback((patch: Partial<ScribePreferences>) => {
    setPreferences((prev) => ({ ...prev, ...patch }));
  }, []);

  return { preferences, update };
}
