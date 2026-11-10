// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { useState } from 'react';
import { act, cleanup, render, screen } from '@testing-library/react';
import * as insertModule from '../../extension/lib/insert.js';

/**
 * The one function of the EMR helper that runs inside the clinic's EMR.
 *
 * It types a signed note into a chart, so what matters is where the text
 * lands: in the field the clinician clicked, at the caret, whole, and nowhere
 * else. And where it must not land at all: a password box, a field that cannot
 * be edited, a field too short for it, or two editors at once.
 *
 * jsdom has no execCommand, so the rich-text cases here go down the fallback
 * path unless a test supplies the command. The real command runs in the
 * browser check (scripts/check-emr-helper.mjs).
 */

type Outcome = 'inserted' | 'no-field' | 'refused' | 'too-long' | 'frame';
const insertAtCaret = insertModule.insertAtCaret as (text: string) => Outcome;
const insertIntoTab = insertModule.insertIntoTab as (
  api: unknown,
  tabId: number,
  text: string,
  frameId?: number,
) => Promise<Outcome>;

const NOTE = 'Assessment:\nViral upper respiratory infection.\n\nPlan:\nFluids.';

interface Heard {
  type: string;
  inputType?: string;
  data?: string | null;
}

let stage: HTMLDivElement;

/** What the page's own code would hear, listening above the field as a framework does. */
function listenAbove(root: Node = stage): Heard[] {
  const heard: Heard[] = [];
  for (const type of ['beforeinput', 'input', 'change']) {
    root.addEventListener(type, (event) => {
      const typed = event as InputEvent;
      heard.push(type === 'input' ? { type, inputType: typed.inputType, data: typed.data } : { type });
    });
  }
  return heard;
}

function put<K extends keyof HTMLElementTagNameMap>(tag: K, attributes: Record<string, string> = {}, into: Node = stage) {
  const element = into.ownerDocument!.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
  into.appendChild(element);
  return element as HTMLElementTagNameMap[K];
}

/** Puts the caret (or a selection) in a rich-text editor, as a click or a drag would. */
function select(node: Node, start: number, end = start) {
  const doc = node.ownerDocument!;
  const range = doc.createRange();
  range.setStart(node, start);
  range.setEnd(node, end);
  const selection = doc.defaultView!.getSelection()!;
  selection.removeAllRanges();
  selection.addRange(range);
}

beforeEach(() => {
  stage = document.createElement('div');
  document.body.appendChild(stage);
});

afterEach(() => {
  cleanup();
  stage.remove();
  document.getSelection()?.removeAllRanges();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(document, 'execCommand');
});

describe('typing into a text box', () => {
  it('types at the caret and leaves the rest of the field alone', () => {
    const area = put('textarea');
    area.value = 'Seen today. Follow up in a week.';
    area.focus();
    area.setSelectionRange(12, 12);

    expect(insertAtCaret(NOTE)).toBe('inserted');
    expect(area.value).toBe(`Seen today. ${NOTE}Follow up in a week.`);
    // The caret ends after what was typed, so the next piece follows it.
    expect([area.selectionStart, area.selectionEnd]).toEqual([12 + NOTE.length, 12 + NOTE.length]);
  });

  it('replaces what the clinician had selected', () => {
    const area = put('textarea');
    area.value = 'Plan: ***. Review in a week.';
    area.focus();
    area.setSelectionRange(6, 9);

    expect(insertAtCaret('fluids')).toBe('inserted');
    expect(area.value).toBe('Plan: fluids. Review in a week.');
  });

  it('types one piece after another, in the order they were sent', () => {
    const area = put('textarea');
    area.focus();
    insertAtCaret('Subjective. ');
    insertAtCaret('Assessment. ');
    insertAtCaret('Plan.');
    expect(area.value).toBe('Subjective. Assessment. Plan.');
  });

  it('tells the page it was typed, where the page listens for typing', () => {
    const heard = listenAbove();
    const area = put('textarea');
    area.focus();

    insertAtCaret(NOTE);
    expect(heard).toEqual([{ type: 'input', inputType: 'insertText', data: NOTE }, { type: 'change' }]);
  });

  it('is noticed by a page built with React, which ignores a value it was not told about', () => {
    function Chart() {
      const [value, setValue] = useState('Seen today.');
      return (
        <>
          <textarea aria-label="Encounter note" value={value} onChange={(event) => setValue(event.target.value)} />
          <output data-testid="saved">{value}</output>
        </>
      );
    }
    render(<Chart />);
    const area = screen.getByLabelText('Encounter note') as HTMLTextAreaElement;
    area.focus();
    area.setSelectionRange(area.value.length, area.value.length);

    let outcome: Outcome | undefined;
    act(() => {
      outcome = insertAtCaret(' Plan: fluids.');
    });
    expect(outcome).toBe('inserted');
    // What the page holds, which is what it would save, and what the field still shows.
    expect(screen.getByTestId('saved').textContent).toBe('Seen today. Plan: fluids.');
    expect(area.value).toBe('Seen today. Plan: fluids.');
  });

  it('keeps the line breaks of a note as line breaks, whatever kind they were', () => {
    const area = put('textarea');
    area.focus();
    insertAtCaret('Plan:\r\nFluids.\rRest.');
    expect(area.value).toBe('Plan:\nFluids.\nRest.');
  });
});

describe('typing into a one-line field', () => {
  it('runs the lines together with spaces, where the field would have dropped the breaks', () => {
    const line = put('input');
    line.focus();

    expect(insertAtCaret('Cough.\n\nThree days.\nNo fever.')).toBe('inserted');
    expect(line.value).toBe('Cough. Three days. No fever.');
  });

  it.each(['text', 'search', 'url', 'tel', 'TEXT'])('types into a %s field', (type) => {
    const line = put('input', { type });
    line.focus();
    expect(insertAtCaret('Cough')).toBe('inserted');
    expect(line.value).toBe('Cough');
  });

  it.each(['password', 'email', 'number', 'date', 'checkbox', 'file', 'color', 'range'])(
    'will not type a note into a %s field',
    (type) => {
      const heard = listenAbove();
      const line = put('input', { type });
      line.focus();
      expect(document.activeElement).toBe(line);
      const before = line.value;

      expect(insertAtCaret('120')).toBe('refused');
      expect(line.value).toBe(before);
      expect(heard).toEqual([]);
    },
  );
});

describe('fields it must leave alone', () => {
  it('will not type into a read-only field', () => {
    const heard = listenAbove();
    const area = put('textarea', { readonly: '' });
    area.value = 'Signed 2026-08-25.';
    area.focus();

    expect(insertAtCaret(NOTE)).toBe('refused');
    expect(area.value).toBe('Signed 2026-08-25.');
    expect(heard).toEqual([]);
  });

  it('will not type into a field that was switched off while it had the caret', () => {
    const area = put('textarea');
    area.focus();
    area.disabled = true;
    expect(document.activeElement).toBe(area);

    expect(insertAtCaret(NOTE)).toBe('refused');
    expect(area.value).toBe('');
  });

  it('types nothing into a field too short for the text, rather than part of a note', () => {
    const heard = listenAbove();
    const area = put('textarea', { maxlength: '40' });
    area.value = 'Reason: ';
    area.focus();
    area.setSelectionRange(8, 8);

    expect(insertAtCaret(NOTE)).toBe('too-long');
    expect(area.value).toBe('Reason: ');
    expect(heard).toEqual([]);
  });

  it('counts the text being replaced as room in a field with a limit', () => {
    const line = put('input', { maxlength: '12' });
    line.value = 'Reason: ****';
    line.focus();
    line.setSelectionRange(8, 12);

    expect(insertAtCaret('pain')).toBe('inserted');
    expect(line.value).toBe('Reason: pain');
    line.setSelectionRange(12, 12);
    expect(insertAtCaret('!')).toBe('too-long');
    expect(line.value).toBe('Reason: pain');
  });
});

describe('when no field has the caret', () => {
  it('types nothing when nothing was clicked', () => {
    put('textarea');
    expect(insertAtCaret(NOTE)).toBe('no-field');
    expect(document.body.textContent).toBe('');
  });

  it('types nothing when what was clicked is not somewhere to type', () => {
    const button = put('button');
    button.textContent = 'Save';
    button.focus();
    expect(insertAtCaret(NOTE)).toBe('no-field');
    expect(button.textContent).toBe('Save');

    const link = put('a', { href: '#chart' });
    link.focus();
    expect(insertAtCaret(NOTE)).toBe('no-field');
    expect(link.textContent).toBe('');
  });

  it('types nothing into a part of an editor marked as not editable', () => {
    const editor = put('div', { contenteditable: 'true' });
    const locked = put('p', { contenteditable: 'false', tabindex: '0' }, editor);
    locked.textContent = 'Signed by Dr. A.';
    locked.focus();

    expect(insertAtCaret(NOTE)).toBe('no-field');
    expect(editor.textContent).toBe('Signed by Dr. A.');
  });
});

describe('typing into a rich-text editor', () => {
  it('types at the caret, with a line break for each line break', () => {
    const heard = listenAbove();
    const editor = put('div', { contenteditable: 'true' });
    editor.textContent = 'Seen today. Follow up in a week.';
    editor.focus();
    select(editor.firstChild!, 12);

    expect(insertAtCaret('Plan:\nFluids. ')).toBe('inserted');
    expect(editor.innerHTML).toBe('Seen today. Plan:<br>Fluids. Follow up in a week.');
    expect(heard).toEqual([{ type: 'input', inputType: 'insertText', data: 'Plan:\nFluids. ' }]);
  });

  it('leaves the caret after what it typed, so the next piece follows it', () => {
    const editor = put('div', { contenteditable: 'true' });
    editor.textContent = 'Start. End.';
    editor.focus();
    select(editor.firstChild!, 7);

    insertAtCaret('One. ');
    insertAtCaret('Two. ');
    expect(editor.textContent).toBe('Start. One. Two. End.');
  });

  it('replaces what the clinician had selected', () => {
    const editor = put('div', { contenteditable: 'true' });
    editor.textContent = 'Plan: ***. Review in a week.';
    editor.focus();
    select(editor.firstChild!, 6, 9);

    expect(insertAtCaret('fluids')).toBe('inserted');
    expect(editor.textContent).toBe('Plan: fluids. Review in a week.');
  });

  it('types at the end when the editor has the focus but the caret is somewhere else', () => {
    const elsewhere = put('p');
    elsewhere.textContent = 'Patient banner';
    const editor = put('div', { contenteditable: 'true' });
    editor.innerHTML = '<p>Seen today.</p>';
    editor.focus();
    select(elsewhere.firstChild!, 3);

    expect(insertAtCaret('Plan: fluids.')).toBe('inserted');
    expect(editor.innerHTML).toBe('<p>Seen today.</p>Plan: fluids.');
    expect(elsewhere.textContent).toBe('Patient banner');
  });

  it('types at the end when there is no caret anywhere', () => {
    const editor = put('div', { contenteditable: 'plaintext-only' });
    editor.textContent = 'Seen today. ';
    editor.focus();
    document.getSelection()!.removeAllRanges();

    expect(insertAtCaret('Plan: fluids.')).toBe('inserted');
    expect(editor.textContent).toBe('Seen today. Plan: fluids.');
  });

  it('types into the editor, not into a button inside it that happens to have the focus', () => {
    const editor = put('div', { contenteditable: 'true' });
    editor.innerHTML = '<p>Seen today.</p>';
    const bold = put('button', {}, editor);
    bold.textContent = 'B';
    bold.focus();
    document.getSelection()!.removeAllRanges();

    expect(insertAtCaret('Plan: fluids.')).toBe('inserted');
    expect(bold.textContent).toBe('B');
    expect(editor.lastChild!.textContent).toBe('Plan: fluids.');
  });

  it("uses the browser's own typing when the browser has it, and adds nothing of its own", () => {
    const heard = listenAbove();
    const execCommand = vi.fn(() => true);
    Object.defineProperty(document, 'execCommand', { value: execCommand, configurable: true });
    const editor = put('div', { contenteditable: 'true' });
    editor.textContent = 'Seen today.';
    editor.focus();
    select(editor.firstChild!, 11);

    expect(insertAtCaret(NOTE)).toBe('inserted');
    expect(execCommand).toHaveBeenCalledWith('insertText', false, NOTE);
    // The browser would have typed it and told the page; nothing is typed twice.
    expect(editor.textContent).toBe('Seen today.');
    expect(heard).toEqual([]);
  });

  it('types it by hand when the browser turns the command down', () => {
    Object.defineProperty(document, 'execCommand', { value: vi.fn(() => false), configurable: true });
    const editor = put('div', { contenteditable: 'true' });
    editor.focus();

    expect(insertAtCaret('Plan: fluids.')).toBe('inserted');
    expect(editor.textContent).toBe('Plan: fluids.');
  });
});

describe('fields inside frames', () => {
  function frame() {
    const element = put('iframe');
    return { element, inner: element.contentDocument!, view: element.contentWindow! };
  }

  it('follows the caret into a frame from the same site', () => {
    const { element, inner } = frame();
    const heard = listenAbove(inner);
    const area = put('textarea', {}, inner.body);
    area.value = 'Seen today. ';
    area.focus();
    area.setSelectionRange(12, 12);
    expect(document.activeElement).toBe(element);

    expect(insertAtCaret('Plan: fluids.')).toBe('inserted');
    expect(area.value).toBe('Seen today. Plan: fluids.');
    expect(heard.map((event) => event.type)).toEqual(['input', 'change']);
  });

  it('types into an editor that is a whole frame', () => {
    const { inner } = frame();
    inner.body.setAttribute('contenteditable', 'true');
    inner.body.textContent = 'Seen today. ';
    inner.body.focus();
    select(inner.body.firstChild!, 12);

    expect(insertAtCaret('Plan:\nFluids.')).toBe('inserted');
    expect(inner.body.innerHTML).toBe('Seen today. Plan:<br>Fluids.');
  });

  it('types into a frame whose whole document is editable', () => {
    const { element, inner } = frame();
    Object.defineProperty(inner, 'designMode', { value: 'on', configurable: true });
    element.focus();
    expect(document.activeElement).toBe(element);
    inner.defaultView!.getSelection()!.removeAllRanges();

    expect(insertAtCaret('Plan: fluids.')).toBe('inserted');
    expect(inner.body.textContent).toBe('Plan: fluids.');
  });

  it('types into the one editor that was clicked when the page has two', () => {
    // Why the walk starts at the top: each frame, asked on its own, would say
    // its editor has the focus, and the note would be typed into both.
    const first = frame();
    const second = frame();
    for (const { inner } of [first, second]) inner.body.setAttribute('contenteditable', 'true');
    first.inner.body.focus();
    second.inner.body.focus();
    expect(document.activeElement).toBe(second.element);

    expect(insertAtCaret('Plan: fluids.')).toBe('inserted');
    expect(second.inner.body.textContent).toBe('Plan: fluids.');
    expect(first.inner.body.textContent).toBe('');
  });

  it('says so, and types nothing, when the field is in a frame from another site', () => {
    const { element } = frame();
    element.focus();
    // What the browser gives for a frame the page may not look inside.
    Object.defineProperty(element, 'contentDocument', { get: () => null, configurable: true });
    expect(insertAtCaret(NOTE)).toBe('frame');

    Object.defineProperty(element, 'contentDocument', {
      get: () => {
        throw new DOMException('Blocked a frame from accessing a cross-origin frame.', 'SecurityError');
      },
      configurable: true,
    });
    expect(insertAtCaret(NOTE)).toBe('frame');
  });
});

describe('fields inside components', () => {
  it('follows the caret into a component that keeps its field to itself', () => {
    const host = put('div');
    const area = put('textarea', {}, host.attachShadow({ mode: 'open' }));
    area.focus();
    expect(document.activeElement).toBe(host);

    expect(insertAtCaret(NOTE)).toBe('inserted');
    expect(area.value).toBe(NOTE);
  });

  it('follows it into a closed component too, which the browser allows only an extension', () => {
    const host = put('div');
    const closed = host.attachShadow({ mode: 'closed' });
    const area = put('textarea', {}, closed);
    area.focus();
    expect(host.shadowRoot).toBeNull();

    // A page, which is what this test is without the extension's `chrome`, cannot see in.
    expect(insertAtCaret(NOTE)).toBe('no-field');
    expect(area.value).toBe('');

    vi.stubGlobal('chrome', { dom: { openOrClosedShadowRoot: (element: Element) => (element === host ? closed : null) } });
    expect(insertAtCaret(NOTE)).toBe('inserted');
    expect(area.value).toBe(NOTE);
  });

  it('types into an editor inside a component', () => {
    const host = put('div');
    const editor = put('div', { contenteditable: 'true' }, host.attachShadow({ mode: 'open' }));
    editor.textContent = 'Seen today. ';
    editor.focus();
    host.ownerDocument.getSelection()!.removeAllRanges();

    expect(insertAtCaret('Plan: fluids.')).toBe('inserted');
    expect(editor.textContent).toBe('Seen today. Plan: fluids.');
  });
});

describe('as the browser runs it', () => {
  it('works as the copy the browser makes of it, with nothing else from the helper beside it', () => {
    // chrome.scripting.executeScript sends the function's text to the EMR page.
    // A name it borrowed from the rest of the helper would not exist there.
    const copy = new Function(`return (${insertAtCaret.toString()});`)() as typeof insertAtCaret;
    const area = put('textarea');
    area.focus();

    expect(copy(NOTE)).toBe('inserted');
    expect(area.value).toBe(NOTE);
  });

  it('answers with one word, and nothing from the chart', () => {
    const area = put('textarea');
    area.value = 'Jane Doe, DOB 1980-01-01, HIV positive.';
    area.focus();
    expect(insertAtCaret(' Plan.')).toBe('inserted');
  });

  it('runs in the one frame it is given, the top one unless told otherwise', async () => {
    const executeScript = vi.fn(async () => [{ result: 'inserted' }]);
    const api = { scripting: { executeScript } };

    expect(await insertIntoTab(api, 7, NOTE)).toBe('inserted');
    expect(executeScript).toHaveBeenLastCalledWith({ target: { tabId: 7, frameIds: [0] }, func: insertAtCaret, args: [NOTE] });

    await insertIntoTab(api, 7, NOTE, 3);
    expect(executeScript).toHaveBeenLastCalledWith({ target: { tabId: 7, frameIds: [3] }, func: insertAtCaret, args: [NOTE] });
  });

  it('passes on what the page-side function answered, and reads silence as nothing typed', async () => {
    const executeScript = vi.fn();
    const api = { scripting: { executeScript } };

    executeScript.mockResolvedValueOnce([{ result: 'refused' }]);
    expect(await insertIntoTab(api, 7, NOTE)).toBe('refused');
    for (const silence of [[], [{}], undefined, [{ result: null }]]) {
      executeScript.mockResolvedValueOnce(silence);
      expect(await insertIntoTab(api, 7, NOTE)).toBe('no-field');
    }
  });

  it('does not swallow the browser refusing the page, so the caller can say so', async () => {
    const api = {
      scripting: { executeScript: vi.fn().mockRejectedValue(new Error('Cannot access contents of the page.')) },
    };
    await expect(insertIntoTab(api, 7, NOTE)).rejects.toThrow('Cannot access contents of the page.');
  });
});
