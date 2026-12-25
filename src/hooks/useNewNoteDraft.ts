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
  const [discardingEarlier, setDiscardingEarlier] = useState(false);
  const [state, setState] = useState<SaveState>('clean');
  const [failures, setFailures] = useState(0);
  const [ownId] = useState(() => crypto.randomUUID());
  const id = useRef<string>(ownId);
  /** The last confirmed text, or null while the server's copy is uncertain. */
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
      // A queued timer can see the same text the previous write just confirmed.
      if (written === kept.current || (!words && !sent.current)) return;
      // An undo may return to the previous text before this request finishes.
      // That text is no longer safe to skip, even if the request later times out.
      kept.current = null;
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

  // Do not switch row ids while a write or deletion from this editor can
  // still land. A selected chart or visit must agree with the recovered text.
  const offered = enabled && offer && !sent.current && !hasWords(fields)
    && (!fields.patientId || fields.patientId === earlier?.patientId)
    && (!fields.appointmentId || fields.appointmentId === earlier?.appointmentId)
    ? earlier : null;

  /** Puts the earlier note's id behind this editor and hands its text over. */
  const restore = (): NewNoteDraft | null => {
    if (!offered || discardingEarlier) return null;
    epoch.current += 1;
    id.current = offered.id;
    sent.current = true;
    kept.current = newNoteSignature(offered);
    setEarlier(null);
    setState('saved');
    return offered;
  };

  /** Throws the earlier note away. The message when it could not be, else null. */
  const discardEarlier = async (): Promise<string | null> => {
    if (!offered || discardingEarlier) return null;
    setDiscardingEarlier(true);
    try {
      const { error } = await removeNewNoteDraft(offered.id);
      if (error) return error.message;
      setEarlier(current => current?.id === offered.id ? null : current);
      return null;
    } finally {
      setDiscardingEarlier(false);
    }
  };

  /** Wait for any pending write before removing this editor's recovery row. */
  const settle = async (): Promise<boolean> => {
    epoch.current += 1;
    await writing.current;
    kept.current = null;
    failedOn.current = null;
    if (sent.current) {
      const removed = await removeNewNoteDraft(id.current).then(result => !result.error, () => false);
      if (!removed) {
        // Keep the id so an explicit discard can be retried without losing the text.
        setState('failed');
        return false;
      }
      sent.current = false;
    }
    setState('clean');
    return true;
  };

  return {
    /** Offered only while this editor is empty, so taking it never overwrites typing. */
    earlier: offered,
    discardingEarlier,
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
