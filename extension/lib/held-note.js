/**
 * The one note the helper is holding.
 *
 * It lives in chrome.storage.session: memory only, never written to disk, gone
 * when the browser closes, and readable only by the helper's own pages (a
 * content script cannot read it). A new note replaces the old one. It is
 * forgotten after HOLD_MINUTES whether or not anything was typed, because a
 * note left behind on a shared workstation is the thing this must not do. The
 * alarm does that; the age check on every read does it again in case the
 * alarm is late.
 */
export const HOLD_MINUTES = 15;
export const STORAGE_KEY = 'heldNote';
export const EXPIRY_ALARM = 'forget-held-note';

/**
 * Kept beside the note, and as short-lived: the tab the toolbar button was
 * last pressed on and its site, so the panel can name the site it is asking
 * to be allowed on. No page content, only `{ tabId, origin }`.
 */
export const POINTED_KEY = 'pointedTab';

/** The key that marks the whole note as typed. Sections are `section:<index>`. */
export const WHOLE_KEY = 'whole';
export const sectionKey = (index) => `section:${index}`;

/**
 * @param {typeof chrome} api
 * @param {() => number} now
 * @param {() => string} newHoldId
 */
export function createHeldNoteStore(api, now = () => Date.now(), newHoldId = () => crypto.randomUUID()) {
  const area = api.storage.session;

  async function clear() {
    await area.remove(STORAGE_KEY);
    await api.alarms.clear(EXPIRY_ALARM);
  }

  async function read() {
    const held = (await area.get(STORAGE_KEY))[STORAGE_KEY] ?? null;
    if (!held) return null;
    if (now() - held.heldAt >= HOLD_MINUTES * 60_000) {
      await clear();
      return null;
    }
    return held;
  }

  /**
   * Every hold gets its own `holdId`, the same note sent twice included. The
   * Insert buttons and the right-click menu are drawn for one hold and carry
   * its id, so neither can type a note other than the one it was showing.
   */
  async function hold(note) {
    await area.set({ [STORAGE_KEY]: { ...note, heldAt: now(), holdId: newHoldId(), inserted: [] } });
    await api.alarms.create(EXPIRY_ALARM, { delayInMinutes: HOLD_MINUTES });
  }

  /**
   * Remembers that a piece was typed, so the panel can show which are done.
   * Only on the hold it was typed from: a note that arrived meanwhile starts unmarked.
   */
  async function markInserted(key, holdId) {
    const held = await read();
    if (!held || held.holdId !== holdId || held.inserted.includes(key)) return;
    await area.set({ [STORAGE_KEY]: { ...held, inserted: [...held.inserted, key] } });
  }

  return { read, hold, clear, markInserted };
}
