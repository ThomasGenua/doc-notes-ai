/**
 * The right-click route: on any field that takes typing, "GPTDoc EMR helper"
 * offers the whole note or one section.
 *
 * It exists because of pop-up windows. OSCAR and Juno open the chart in one,
 * and a pop-up has no toolbar and no side panel. A right-click works there,
 * and it says exactly which field is meant: the one under the pointer.
 *
 * The menu is rebuilt whenever the held note changes, and removed when there
 * is none, so it never offers a note the helper has already forgotten. Its
 * first line names the patient, because the mistake this must make hard is
 * typing one patient's note into another patient's chart. For the same reason
 * every line carries the id of the hold it was drawn for: a line left over
 * from an earlier note types nothing.
 */
import { WHOLE_KEY, sectionKey } from './held-note.js';

export const MENU_ROOT = 'gptdoc-emr-helper';

const lineId = (held, rest) => `${MENU_ROOT}/${held.holdId}/${rest}`;

/** A menu title treats "&" as a keyboard hint and "%s" as the selected text. */
const title = (value) => value.replace(/&/g, '&&').replace(/%s/g, '% s');

/**
 * @param {typeof chrome} api
 * @param {{ holdId: string, patientLabel: string, encounterDate: string, sections: { heading: string }[] } | null} held
 */
export async function syncMenus(api, held) {
  await api.contextMenus.removeAll();
  if (!held) return;
  // The browser reports a line it could not add through lastError; reading it is all that is wanted.
  const add = (properties) =>
    api.contextMenus.create({ contexts: ['editable'], ...properties }, () => void api.runtime.lastError);
  add({ id: MENU_ROOT, title: 'GPTDoc EMR helper' });
  add({
    id: lineId(held, 'whose'),
    parentId: MENU_ROOT,
    enabled: false,
    title: title([held.patientLabel, held.encounterDate].filter(Boolean).join(' · ')),
  });
  add({ id: lineId(held, 'whole'), parentId: MENU_ROOT, title: 'Insert whole note' });
  held.sections.forEach((section, index) => {
    add({ id: lineId(held, `section/${index}`), parentId: MENU_ROOT, title: title(`Insert ${section.heading}`) });
  });
}

/**
 * What a clicked menu line stands for: the text to type and the key that marks
 * it done. Null for a line that types nothing, a section the note does not
 * have, and any line drawn for a different hold than the one held now.
 *
 * @param {string | number} menuItemId
 * @param {{ holdId: string, whole: string, sections: { heading: string, text: string }[] }} held
 * @returns {{ key: string, text: string } | null}
 */
export function menuChoice(menuItemId, held) {
  const id = String(menuItemId);
  const mine = lineId(held, '');
  if (!id.startsWith(mine)) return null;
  const line = id.slice(mine.length);
  if (line === 'whole') return { key: WHOLE_KEY, text: held.whole };
  const match = /^section\/(\d+)$/.exec(line);
  if (!match) return null;
  const index = Number(match[1]);
  const section = held.sections[index];
  return section ? { key: sectionKey(index), text: section.text } : null;
}
