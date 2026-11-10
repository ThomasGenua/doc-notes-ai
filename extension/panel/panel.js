/**
 * The helper's side panel: whose note is held, and a button for each piece.
 *
 * Pressing Insert types that piece into the field with the caret in the tab
 * showing beside the panel. It never types anywhere the clinician did not
 * click, never into GPTDoc itself, and it says so when it typed nothing.
 *
 * The panel shows whose note it is and the names of its sections. It does not
 * show the note's text: a panel stays on screen while other things happen in
 * the room.
 *
 * WHERE THE HELPER IS ALLOWED TO TYPE
 *
 * It is installed with no access to any site. Pressing its toolbar button on a
 * tab lets it type into that tab until the tab leaves the site. "Always allow"
 * asks the browser to keep that for one site, so the button need not be
 * pressed again. Either way the browser, not the helper, decides, and the
 * clinician can take it back in the browser's extension settings.
 */
import {
  createHeldNoteStore,
  HOLD_MINUTES,
  POINTED_KEY,
  STORAGE_KEY,
  WHOLE_KEY,
  sectionKey,
} from '../lib/held-note.js';
import { insertIntoTab } from '../lib/insert.js';
import { isGptdocOrigin, isWebPage, originOf } from '../lib/protocol.js';

export const SAY = {
  inserted: (label) => `Typed in: ${label}.`,
  'no-field': 'Nothing was typed. Click into the field in your EMR first, then press Insert.',
  refused: 'Nothing was typed. That field is read-only, switched off, or not a text field.',
  'too-long': 'Nothing was typed. That field is too short to hold this text, and part of a note is worse than none. Pick a larger field.',
  frame: 'Nothing was typed. That field is inside a frame from another site, which the helper cannot reach. Use Copy in GPTDoc for this one.',
  noTab: 'Show your EMR tab in this window, then press Insert.',
  notWeb: 'This tab is not a web page. Show your EMR tab, then press Insert.',
  gptdoc: 'This tab is GPTDoc. Show your EMR tab, then press Insert.',
  point: 'The helper is not allowed on this tab yet. Press the GPTDoc EMR helper button in the toolbar while your EMR tab is showing, then press Insert again.',
  blocked: (origin) => `The helper is not allowed on ${origin} yet.`,
  cannot: 'Nothing was typed. The browser does not let extensions type into this page.',
  declined: 'Not allowed. Nothing was typed.',
  kept: (origin) => `The helper may now type into ${origin} whenever you press Insert.`,
  gone: 'The note is no longer held. Send it from GPTDoc again.',
  changed: 'Nothing was typed. A different note has just arrived. Check whose note is shown, then press Insert.',
  cleared: 'Cleared. The helper holds nothing.',
};

/** The answers insertAtCaret gives when it typed nothing. Each has its own line in SAY. */
const NOTHING_TYPED = ['no-field', 'refused', 'too-long', 'frame'];

/** The pieces of a held note that can be typed, the whole note first. */
const piecesOf = (held) => [
  { key: WHOLE_KEY, label: 'whole note', text: held.whole },
  ...held.sections.map((section, index) => ({ key: sectionKey(index), label: section.heading, text: section.text })),
];

/**
 * @param {typeof chrome} api
 * @param {Document} doc
 */
export function startPanel(api, doc) {
  const store = createHeldNoteStore(api);
  const at = (id) => doc.getElementById(id);
  const empty = at('empty');
  const heldBox = at('held');
  const choices = at('choices');
  const status = at('status');
  const allowBox = at('allow');
  const allowButton = at('allow-button');
  const view = doc.defaultView;
  let forgetTimer = null;
  let onAllow = null;

  const say = (message) => {
    status.textContent = message;
  };
  const hideAllow = () => {
    allowBox.hidden = true;
    onAllow = null;
  };
  const pattern = (origin) => ({ origins: [`${origin}/*`] });
  const allowed = (origin) => api.permissions.contains(pattern(origin));

  /** Offers to let the helper onto one site. `after` runs once the browser says yes. */
  function offerAllow(origin, label, after) {
    allowButton.textContent = label;
    allowBox.hidden = false;
    onAllow = () => {
      // Asked for inside the click itself: the browser only shows its own
      // question when it comes straight from the clinician's action.
      const asked = api.permissions.request(pattern(origin));
      hideAllow();
      void Promise.resolve(asked).then(
        (granted) => {
          if (!granted) say(SAY.declined);
          else if (after) void after();
          else say(SAY.kept(origin));
        },
        () => say(SAY.declined),
      );
    };
  }

  function render(held) {
    if (forgetTimer !== null) view.clearTimeout(forgetTimer);
    forgetTimer = null;
    empty.hidden = Boolean(held);
    heldBox.hidden = !held;
    if (!held) {
      choices.replaceChildren();
      delete choices.dataset.hold;
      return;
    }

    at('held-title').textContent = `Note for ${held.patientLabel}`;
    const until = new Date(held.heldAt + HOLD_MINUTES * 60_000);
    at('held-meta').textContent = [
      held.encounterDate,
      held.profileLabel ? `formatted for ${held.profileLabel}` : '',
      `held until ${until.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`,
    ].filter(Boolean).join(' · ');

    const pieces = piecesOf(held);
    // The same note with one more piece typed: keep the buttons, and with them
    // the keyboard's place, and only change what they say.
    if (choices.dataset.hold !== held.holdId) {
      choices.replaceChildren();
      choices.dataset.hold = held.holdId;
      for (const piece of pieces) {
        const button = doc.createElement('button');
        button.type = 'button';
        button.dataset.key = piece.key;
        // A button holds no text of its own. It names a piece, and the press
        // says which note was on screen at that moment.
        button.addEventListener('click', () => void insert(piece.key, choices.dataset.hold));
        const item = doc.createElement('li');
        item.appendChild(button);
        choices.appendChild(item);
      }
    }
    for (const button of choices.querySelectorAll('button')) {
      const piece = pieces.find((candidate) => candidate.key === button.dataset.key);
      const done = held.inserted.includes(piece.key);
      button.dataset.inserted = String(done);
      button.textContent = done ? `✓ Insert ${piece.label} again` : `Insert ${piece.label}`;
    }
    // The panel empties itself when the note's time is up, open or not.
    forgetTimer = view.setTimeout(() => void store.read().then(render), Math.max(0, until.getTime() - Date.now()) + 500);
  }

  /**
   * @param {string} key which piece
   * @param {string | undefined} shown the hold the panel was showing when the button was pressed
   */
  async function insert(key, shown) {
    hideAllow();
    const held = await store.read();
    if (!held) {
      render(null);
      say(SAY.gone);
      return;
    }
    // The text comes from what is held now, and only if that is still the note
    // the panel was showing: a note that arrived in between is not typed under
    // the earlier patient's name.
    const piece = held.holdId === shown ? piecesOf(held).find((candidate) => candidate.key === key) : null;
    if (!piece) {
      render(held);
      say(SAY.changed);
      return;
    }

    const [tab] = await api.tabs.query({ active: true, currentWindow: true });
    if (!tab || tab.id === undefined) {
      say(SAY.noTab);
      return;
    }
    // The browser shows the helper a tab's address only where it is allowed.
    const url = tab.url ?? null;
    if (url && !isWebPage(url)) {
      say(SAY.notWeb);
      return;
    }
    let origin = url ? originOf(url) : null;
    if (origin && isGptdocOrigin(origin)) {
      say(SAY.gptdoc);
      return;
    }

    let outcome;
    try {
      outcome = await insertIntoTab(api, tab.id, piece.text);
    } catch {
      if (!origin) {
        const pointed = (await api.storage.session.get(POINTED_KEY))[POINTED_KEY];
        if (pointed && pointed.tabId === tab.id) origin = pointed.origin;
      }
      if (!origin) {
        say(SAY.point);
      } else if (await allowed(origin)) {
        say(SAY.cannot);
      } else {
        say(SAY.blocked(origin));
        offerAllow(origin, `Allow the helper on ${origin}`, () => insert(key, shown));
      }
      return;
    }

    if (outcome !== 'inserted') {
      say(SAY[NOTHING_TYPED.includes(outcome) ? outcome : 'no-field']);
      return;
    }
    await store.markInserted(piece.key, held.holdId);
    say(SAY.inserted(piece.label));
    if (origin && !(await allowed(origin))) offerAllow(origin, `Always allow the helper on ${origin}`, null);
  }

  allowButton.addEventListener('click', () => {
    if (onAllow) onAllow();
  });
  at('clear').addEventListener('click', () => {
    hideAllow();
    void store.clear().then(() => say(SAY.cleared));
  });
  api.storage.onChanged.addListener((changes, area) => {
    if (area === 'session' && STORAGE_KEY in changes) render(changes[STORAGE_KEY].newValue ?? null);
  });
  return store.read().then(render);
}
