import { useEffect, useRef, useState } from 'react';
import { AUTOSAVE_DELAY_MS, type SaveState } from '@/lib/noteDraft';
import {
  hasWords, keepNewNoteDraft, latestNewNoteDraft, newNoteSignature, removeNewNoteDraft,
  type NewNoteDraft, type NewNoteFields,
} from '@/lib/newNoteDraft';

/** How long the same text waits after it could not be kept. New typing tries again sooner. */
const RETRY_DELAY_MS = 15_000;

interface Options {
  physicianId: string | null;
  /** A new note is on screen, and it is a real account's. */
  enabled: boolean;
  /** Whether an earlier unfinished note may be offered: not over text brought here from elsewhere. */
  offer: boolean;
  fields: NewNoteFields;
}

/**
 * Keeps a new note while it is being typed, and offers back one that was never
 * saved.
 *
 * This never creates a note. What it keeps is on no chart and in no list, and
 * is removed as soon as the note is saved or the text thrown away.
 */
export function useNewNoteDraft({ physicianId, enabled, offer, fields }: Options) {
  const [earlier, setEarlier] = useState<NewNoteDraft | null>(null);
  const [state, setState] = useState<SaveState>('clean');
  const [failures, setFailures] = useState(0);
  const [ownId] = useState(() => crypto.randomUUID());
  const id = useRef<string>(ownId);
  /** What the server holds for this editor; null when it holds nothing. */
  const kept = useRef<string | null>(null);
  /** Whether the server may hold a row, from the moment one is first sent. */
  const sent = useRef(false);
  const failedOn = useRef<string | null>(null);
  /**
   * Bumped when the text goes into the record, is thrown away, or the session
   * ends. A write that began under an earlier value must not land after it.
   */
  const epoch = useRef(0);
  const writing = useRef<Promise<void>>(Promise.resolve());
  const latest = useRef(fields);
  latest.current = fields;

  useEffect(() => {
    setEarlier(null);
    if (!enabled || !offer || !physicianId) return;
    let cancelled = false;
    void latestNewNoteDraft(physicianId).then(({ data }) => {
      if (!cancelled && data && data.id !== id.current && hasWords(data)) setEarlier(data);
    });
    return () => { cancelled = true; };
  }, [enabled, offer, physicianId]);

  const signature = newNoteSignature(fields);
  useEffect(() => {
    if (!enabled || !physicianId) return;
    // Already kept, or nothing typed yet.
    if (signature === kept.current || (!hasWords(latest.current) && !sent.current)) {
      setState((now) => (now === 'unsaved' || now === 'failed' ? (kept.current ? 'saved' : 'clean') : now));
      return;
    }
    // A failure stays on screen until the text is safe, not until the next try.
    setState((now) => (now === 'failed' ? now : 'unsaved'));
    const mine = epoch.current;

    const write = async () => {
      if (mine !== epoch.current) return;
      const text = latest.current;
      const written = newNoteSignature(text);
      const words = hasWords(text);
      setState((now) => (now === 'failed' ? now : 'saving'));
      if (words) sent.current = true;
      const { error } = await (words ? keepNewNoteDraft(physicianId, id.current, text) : removeNewNoteDraft(id.current))
        .catch((cause: unknown) => ({ error: { message: String(cause) } }));
      if (mine !== epoch.current) return;
      if (error) {
        failedOn.current = written;
        setState('failed');
        setFailures((count) => count + 1);
        return;
      }
      failedOn.current = null;
      kept.current = words ? written : null;
      if (!words) sent.current = false;
      const current = newNoteSignature(latest.current) === written;
      setState(current ? (words ? 'saved' : 'clean') : 'unsaved');
    };
    const timer = setTimeout(() => {
      // One after another: an older text must never land on top of a newer one.
      writing.current = writing.current.then(write);
    }, failedOn.current === signature ? RETRY_DELAY_MS : AUTOSAVE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [enabled, physicianId, signature, failures]);

  /** Puts the earlier note's id behind this editor and hands its text over. */
  const restore = (): NewNoteDraft | null => {
    if (!earlier) return null;
    if (sent.current && id.current !== earlier.id) void removeNewNoteDraft(id.current);
    id.current = earlier.id;
    sent.current = true;
    kept.current = newNoteSignature(earlier);
    setEarlier(null);
    setState('saved');
    return earlier;
  };

  /** Throws the earlier note away. The message when it could not be, else null. */
  const discardEarlier = async (): Promise<string | null> => {
    if (!earlier) return null;
    const { error } = await removeNewNoteDraft(earlier.id);
    if (error) return error.message;
    setEarlier(null);
    return null;
  };

  /** The text is in the record now, or was thrown away: there is nothing to offer back. */
  const settle = async (): Promise<void> => {
    epoch.current += 1;
    await writing.current;
    kept.current = null;
    failedOn.current = null;
    setState('clean');
    if (!sent.current) return;
    sent.current = false;
    const { error } = await removeNewNoteDraft(id.current);
    if (error) console.error('could not clear the new note draft', error.message);
  };

  return {
    /** Offered only while this editor is empty, so taking it never overwrites typing. */
    earlier: hasWords(fields) ? null : earlier,
    state,
    restore,
    discardEarlier,
    settle,
    /** The session is over. What the server has, it keeps. */
    stop: () => { epoch.current += 1; },
    /** Whether the server holds exactly what is on screen. */
    isKept: () => kept.current !== null && kept.current === newNoteSignature(latest.current),
  };
}
