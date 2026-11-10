import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { extractSoapNote } from '@/lib/scribe';
import type { NoteFormat, NoteLength } from '@/lib/noteStyle';
import type { PreviousVisit } from '@/lib/previousVisits';

/**
 * Keeps a provisional SOAP note in step with a recording that is still running.
 *
 * Generation used to happen only after the clinician stopped recording, so a
 * twenty-minute consultation showed nothing at all until it ended and then made
 * them wait again. This regenerates from the transcript so far while the
 * encounter is in progress, so there is a reviewable draft the moment the
 * recording stops.
 *
 * Two throttles keep this from becoming a request per utterance:
 *
 *   MIN_INTERVAL_MS  a floor on wall-clock time between calls, so a fast talker
 *                    does not trigger back-to-back generations.
 *   MIN_NEW_CHARS    a floor on how much new transcript has arrived, so a long
 *                    pause does not regenerate a note from unchanged input.
 *
 * Only one request is ever in flight; transcript that lands while a generation
 * is running is picked up by the next pass rather than queued. Errors are
 * swallowed deliberately — a failed draft is not worth interrupting a
 * consultation for, and the authoritative generation still runs on stop.
 */

const MIN_INTERVAL_MS = 25_000;
const MIN_NEW_CHARS = 350;

/** Below this there is not enough of an encounter to draft anything useful. */
const MIN_TRANSCRIPT_CHARS = 200;

interface PatientContext {
  id?: string;
  name?: string;
  age?: number;
  allergies?: string[];
  medications?: string[];
  problems?: string[];
}

interface UseLiveSoapDraftArgs {
  transcript: string;
  /** True while the encounter is being recorded. */
  active: boolean;
  patientContext?: PatientContext;
  /** The encounter's patient, however it was chosen; see VoiceNoteGenerator. */
  patientId?: string | null;
  onDraft: (soapNote: string) => void;
  /**
   * The template's headings, the note language, and the clinician's style.
   *
   * Passed through so the mid-encounter draft has the same shape, language and
   * style as the note that replaces it. Without this the draft would be SOAP in
   * English and the final note the clinician's template in French, and the
   * screen would appear to rewrite itself from scratch on stop — which is also
   * why the style is here and not only on the final pass.
   */
  sections?: readonly { heading: string; instruction?: string }[];
  noteLanguage?: string | null;
  noteLength?: NoteLength;
  noteFormat?: NoteFormat;
  /** Earlier signed visits sent as background, the same ones the final pass sends. */
  previousVisits?: readonly PreviousVisit[];
}

export function useLiveSoapDraft({
  transcript,
  active,
  patientContext,
  patientId = null,
  onDraft,
  sections,
  noteLanguage = null,
  noteLength,
  noteFormat,
  previousVisits,
}: UseLiveSoapDraftArgs) {
  const [isDrafting, setIsDrafting] = useState(false);
  const inFlightRef = useRef(false);
  const lastRunAtRef = useRef(0);
  const lastLengthRef = useRef(0);

  // Held in refs so the polling effect does not need to re-subscribe every time
  // the transcript grows, which would reset the interval on every utterance.
  const transcriptRef = useRef(transcript);
  const onDraftRef = useRef(onDraft);
  const contextRef = useRef(patientContext);
  const patientIdRef = useRef(patientId);
  const shapeRef = useRef({ sections, noteLanguage, noteLength, noteFormat });
  const previousVisitsRef = useRef(previousVisits);
  previousVisitsRef.current = previousVisits;
  transcriptRef.current = transcript;
  onDraftRef.current = onDraft;
  contextRef.current = patientContext;
  patientIdRef.current = patientId;
  shapeRef.current = { sections, noteLanguage, noteLength, noteFormat };

  const reset = useCallback(() => {
    lastRunAtRef.current = 0;
    lastLengthRef.current = 0;
  }, []);

  useEffect(() => {
    if (!active) return;

    const maybeDraft = async () => {
      if (inFlightRef.current) return;

      const text = transcriptRef.current.trim();
      if (text.length < MIN_TRANSCRIPT_CHARS) return;
      if (text.length - lastLengthRef.current < MIN_NEW_CHARS) return;
      if (Date.now() - lastRunAtRef.current < MIN_INTERVAL_MS) return;

      inFlightRef.current = true;
      lastRunAtRef.current = Date.now();
      lastLengthRef.current = text.length;
      setIsDrafting(true);
      try {
        const { data, error } = await supabase.functions.invoke('voice-to-note', {
          body: {
            transcript: text,
            patientContext: contextRef.current,
            patientId: patientIdRef.current,
            sections: shapeRef.current.sections,
            noteLanguage: shapeRef.current.noteLanguage,
            noteLength: shapeRef.current.noteLength,
            noteFormat: shapeRef.current.noteFormat,
            ...(previousVisitsRef.current?.length ? { previousVisits: previousVisitsRef.current } : {}),
            aiConsent: true,
          },
        });
        if (error) throw error;
        const soapNote = extractSoapNote(data);
        if (soapNote) onDraftRef.current(soapNote);
      } catch (e) {
        // Deliberately quiet: the clinician is mid-encounter and the final
        // generation on stop is the one that matters.
        console.warn('live SOAP draft failed', e);
      } finally {
        inFlightRef.current = false;
        setIsDrafting(false);
      }
    };

    // Polled rather than driven off transcript changes: recognition emits
    // results in bursts, and a timer makes the throttle behaviour independent
    // of how the browser chooses to chunk them.
    const timer = window.setInterval(maybeDraft, 5_000);
    return () => window.clearInterval(timer);
  }, [active]);

  return { isDrafting, reset };
}
