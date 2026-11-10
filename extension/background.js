/**
 * GPTDoc EMR helper: the part that holds the note.
 *
 * A signed note arrives from a GPTDoc page (content/gptdoc-page.js passes it
 * on), is held in memory for a few minutes, and is typed into the EMR field
 * the clinician picks, from the side panel or from the right-click menu.
 *
 * This file makes no network request and neither does anything it imports.
 * The helper has no server. What it holds leaves it one way only: as text
 * typed into the field the clinician chose.
 */
import { createHeldNoteStore, EXPIRY_ALARM, POINTED_KEY, STORAGE_KEY } from './lib/held-note.js';
import { insertIntoTab } from './lib/insert.js';
import { menuChoice, syncMenus } from './lib/menus.js';
import { TYPES, isGptdocOrigin, isWebPage, originOf, parseOffer } from './lib/protocol.js';

const store = createHeldNoteStore(chrome);

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  // Only the helper's own script, and only from the top of a GPTDoc page.
  const from = sender.origin ?? originOf(sender.url);
  if (sender.id !== chrome.runtime.id || !sender.tab || sender.frameId !== 0 || !isGptdocOrigin(from)) return false;

  if (message?.type === TYPES.offer) {
    const note = parseOffer(message.payload);
    if (!note) {
      respond({ ok: false, reason: 'not-accepted' });
      return false;
    }
    store.hold(note).then(
      () => respond({ ok: true }),
      () => respond({ ok: false, reason: 'not-held' }),
    );
    return true;
  }
  if (message?.type === TYPES.clear) {
    store.clear().then(
      () => respond({ ok: true }),
      () => respond({ ok: false, reason: 'not-cleared' }),
    );
    return true;
  }
  return false;
});

// The right-click menu is redrawn one change at a time, in the order the
// changes happened. Two close together (a note arrives, then Clear) would
// otherwise overlap and could leave the menu offering the earlier one.
let menusDrawn = Promise.resolve();
function showInMenus(held) {
  menusDrawn = menusDrawn.then(() => syncMenus(chrome, held)).catch(() => {});
}

// One place keeps the menu in step with the held note, whoever changed it:
// a new note, Clear in the panel, or the fifteen minutes running out.
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'session' || !(STORAGE_KEY in changes)) return;
  const { oldValue, newValue } = changes[STORAGE_KEY];
  // Marking a section as typed changes the record, not what the menu offers.
  if (oldValue && newValue && oldValue.holdId === newValue.holdId) return;
  showInMenus(newValue ?? null);
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === EXPIRY_ALARM) void store.clear();
});

// The browser keeps menu entries across a restart; the note does not survive
// one. Without this the menu would offer a note that is no longer held.
chrome.runtime.onStartup.addListener(() => {
  showInMenus(null);
});
chrome.runtime.onInstalled.addListener(() => {
  void store.read().then(showInMenus, () => showInMenus(null));
});

chrome.action.onClicked.addListener((tab) => {
  // open() has to be the first thing the click does: the browser allows it
  // only while it still counts as the clinician's own action. Where there is
  // no panel to open (a pop-up window has none), the right-click menu is the way in.
  if (chrome.sidePanel?.open && tab.windowId !== undefined) {
    chrome.sidePanel.open({ windowId: tab.windowId }).catch(() => {});
  }
  const origin = isWebPage(tab.url) ? originOf(tab.url) : null;
  void chrome.storage.session.set({
    [POINTED_KEY]: tab.id !== undefined && origin ? { tabId: tab.id, origin } : null,
  });
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  void insertFromMenu(info, tab);
});

async function insertFromMenu(info, tab) {
  if (tab?.id === undefined) return;
  const page = originOf(info.pageUrl ?? tab.url);
  // Not into GPTDoc itself, and not into anything that is not a web page.
  if (!page || !isWebPage(info.pageUrl ?? tab.url) || isGptdocOrigin(page)) return;
  const held = await store.read();
  const choice = held ? menuChoice(info.menuItemId, held) : null;
  if (!choice) return;
  try {
    const outcome = await insertIntoTab(chrome, tab.id, choice.text, info.frameId ?? 0);
    if (outcome === 'inserted') await store.markInserted(choice.key, held.holdId);
  } catch {
    // A page the helper may not touch, such as a frame from another site.
    // Nothing was typed, and the field shows that.
  }
}
