import { useCallback, useLayoutEffect, useRef, type KeyboardEvent, type RefObject } from 'react';
import { expandAtCaret, nextBlank, type SmartPhrase } from '@/lib/smartPhrases';

/**
 * Keyboard handling for smart phrases in a controlled textarea:
 *   - Space, Tab or Enter right after a known shortcut expands it.
 *   - F2 selects the next "***" blank.
 * Returns the onKeyDown handler and an insert() for picking a phrase from a list.
 */
export function useSmartPhraseKeys(
  ref: RefObject<HTMLTextAreaElement | null>,
  value: string,
  onChange: (next: string) => void,
  phrases: SmartPhrase[],
) {
  const pendingSelection = useRef<[number, number] | null>(null);

  // Applied after React has written the new value, or the browser puts the
  // caret at the end of the text.
  useLayoutEffect(() => {
    const sel = pendingSelection.current;
    const el = ref.current;
    if (!sel || !el) return;
    pendingSelection.current = null;
    el.focus();
    el.setSelectionRange(sel[0], sel[1]);
  }, [value, ref]);

  const onKeyDown = useCallback(
    (e: KeyboardEvent<HTMLTextAreaElement>) => {
      const el = e.currentTarget;
      if (e.key === 'F2') {
        const blank = nextBlank(el.value, el.selectionEnd);
        if (blank) {
          e.preventDefault();
          el.setSelectionRange(blank.start, blank.end);
        }
        return;
      }
      if (e.key !== ' ' && e.key !== 'Tab' && e.key !== 'Enter') return;
      if (e.shiftKey || e.ctrlKey || e.metaKey || e.altKey) return;
      if (el.selectionStart !== el.selectionEnd) return;
      const suffix = e.key === ' ' ? ' ' : e.key === 'Enter' ? '\n' : '';
      const result = expandAtCaret(el.value, el.selectionStart, phrases, suffix);
      if (!result) return;
      e.preventDefault();
      pendingSelection.current = [result.selectionStart, result.selectionEnd];
      onChange(result.text);
    },
    [onChange, phrases],
  );

  /** Inserts a phrase at the caret (or the end), selecting its first blank. */
  const insert = useCallback(
    (phrase: SmartPhrase) => {
      const el = ref.current;
      const caret = el && document.activeElement === el ? el.selectionStart : value.length;
      const before = value.slice(0, caret);
      const spacer = before && !/\s$/.test(before) ? ' ' : '';
      const withTrigger = before + spacer + phrase.trigger + value.slice(caret);
      const result = expandAtCaret(withTrigger, caret + spacer.length + phrase.trigger.length, [phrase]);
      if (!result) return;
      pendingSelection.current = [result.selectionStart, result.selectionEnd];
      onChange(result.text);
    },
    [onChange, ref, value],
  );

  return { onKeyDown, insert };
}
