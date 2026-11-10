/**
 * Typing the text into the field the clinician clicked.
 *
 * insertAtCaret is handed to chrome.scripting.executeScript, which copies the
 * function's source into the EMR page and runs it there. So it has to stand
 * alone: nothing outside its own braces exists where it runs.
 *
 * It writes and does not read. It finds the field that has the caret, puts the
 * text there, and answers with one word. Nothing from the page comes back.
 *
 * WHY IT STARTS FROM ONE FRAME AND WALKS DOWN, INSTEAD OF RUNNING IN EVERY FRAME
 *
 * A page with two rich-text editors, each in its own frame, has a "focused"
 * editable body in both: a frame cannot tell on its own whether it is the one
 * the clinician clicked. Run in every frame, this would type the note into
 * both. The outer document does know (its active element is the frame that
 * was clicked), so the walk starts there and follows the caret inward.
 * A frame from another site cannot be walked into, and is reported instead.
 *
 * @param {string} text
 * @returns {'inserted' | 'no-field' | 'refused' | 'too-long' | 'frame'}
 */
export function insertAtCaret(text) {
  let doc = document;
  let field = doc.activeElement;
  for (let depth = 0; depth < 10 && field; depth += 1) {
    if (field.tagName === 'IFRAME' || field.tagName === 'FRAME') {
      let inner = null;
      try {
        inner = field.contentDocument;
      } catch {
        inner = null;
      }
      if (!inner) return 'frame';
      doc = inner;
      field = doc.activeElement;
      continue;
    }
    if (field.tagName === 'TEXTAREA' || field.tagName === 'INPUT') break;
    // A component may keep its field in a shadow root, and may close it. The
    // browser lets an extension see into a closed one, and only an extension.
    let shadow = field.shadowRoot;
    if (!shadow) {
      try {
        shadow = chrome.dom.openOrClosedShadowRoot(field);
      } catch {
        shadow = null;
      }
    }
    if (!shadow || !shadow.activeElement) break;
    field = shadow.activeElement;
  }
  const view = doc.defaultView;
  if (!field || !view) return 'no-field';
  const typed = (data) => new view.InputEvent('input', { bubbles: true, inputType: 'insertText', data });
  const lines = String(text).replace(/\r\n?/g, '\n');

  if (field.tagName === 'TEXTAREA' || field.tagName === 'INPUT') {
    // Only inputs that hold free text. A password, a number or a date is not
    // somewhere a note goes, and most of the others have no caret to type at.
    const kind = (field.getAttribute('type') || 'text').toLowerCase();
    if (field.tagName === 'INPUT' && !['text', 'search', 'url', 'tel'].includes(kind)) return 'refused';
    if (field.disabled || field.readOnly) return 'refused';
    // A single-line field cannot hold line breaks; it would drop them and run the words together.
    const value = field.tagName === 'INPUT' ? lines.replace(/\s*\n+\s*/g, ' ') : lines;
    const start = field.selectionStart ?? field.value.length;
    const end = field.selectionEnd ?? field.value.length;
    // A field with a limit would be left holding more than its EMR accepts,
    // to be cut short or thrown out when the chart is saved. Part of a note is
    // worse than none, so nothing is typed. (Pasting cuts it short silently.)
    if (field.maxLength >= 0 && field.value.length - (end - start) + value.length > field.maxLength) return 'too-long';
    try {
      // setRangeText, not `value =`: it leaves the rest of the field alone, and a
      // page built with React only notices a change that did not go through `value`.
      field.setRangeText(value, start, end, 'end');
    } catch {
      return 'refused';
    }
    field.dispatchEvent(typed(value));
    field.dispatchEvent(new view.Event('change', { bubbles: true }));
    return 'inserted';
  }

  // Editable text that is not a form field: a rich-text editor. The editor is
  // the nearest element that says whether it can be edited (worked out from the
  // attribute rather than isContentEditable, so it is the same rule everywhere),
  // or the whole page of a document that is editable throughout.
  let editor = doc.designMode === 'on' ? doc.body : null;
  for (let node = field; node && node.nodeType === 1; node = node.parentElement) {
    const flag = node.getAttribute('contenteditable');
    if (flag === null) continue;
    editor = flag.toLowerCase() === 'false' ? null : node;
    break;
  }
  const selection = editor ? view.getSelection() : null;
  if (!editor || !selection) return 'no-field';

  const atEnd = () => {
    const end = doc.createRange();
    end.selectNodeContents(editor);
    end.collapse(false);
    selection.removeAllRanges();
    selection.addRange(end);
    return end;
  };
  try {
    let range = selection.rangeCount > 0 ? selection.getRangeAt(0) : null;
    if (range && !editor.contains(range.commonAncestorContainer)) range = null;
    // No caret in the editor: the text goes at the end of it. Except inside a
    // shadow root, where the caret cannot be seen from out here; the editor has
    // the focus, so the caret is taken to be in it and is left where it is.
    if (!range && editor.getRootNode() === doc) range = atEnd();
    // insertText is what typing does, so an editor's own handlers see it as typing.
    let done = false;
    try {
      done = doc.execCommand('insertText', false, lines) === true;
    } catch {
      done = false;
    }
    if (!done) {
      if (!range) range = atEnd();
      range.deleteContents();
      const pieces = doc.createDocumentFragment();
      lines.split('\n').forEach((line, index) => {
        if (index > 0) pieces.appendChild(doc.createElement('br'));
        if (line) pieces.appendChild(doc.createTextNode(line));
      });
      const last = pieces.lastChild;
      range.insertNode(pieces);
      if (last) {
        range.setStartAfter(last);
        range.collapse(true);
        selection.removeAllRanges();
        selection.addRange(range);
      }
      editor.dispatchEvent(typed(lines));
    }
  } catch {
    return 'refused';
  }
  return 'inserted';
}

/**
 * Runs insertAtCaret in one tab, starting from one frame (the top one unless
 * the clinician right-clicked inside another).
 *
 * Throws when the helper is not allowed on that page; the caller says so.
 *
 * @param {typeof chrome} api
 * @param {number} tabId
 * @param {string} text
 * @param {number} frameId
 * @returns {Promise<'inserted' | 'no-field' | 'refused' | 'too-long' | 'frame'>}
 */
export async function insertIntoTab(api, tabId, text, frameId = 0) {
  const results = await api.scripting.executeScript({
    target: { tabId, frameIds: [frameId] },
    func: insertAtCaret,
    args: [text],
  });
  return results?.[0]?.result ?? 'no-field';
}
