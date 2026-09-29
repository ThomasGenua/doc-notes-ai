import { addendaBlocks, type NoteAddendum } from '@/lib/addenda';
import { formatDocumentDate } from '@/lib/clinicTime';

/**
 * The corrections written after signing, as plain document text.
 *
 * The exported PDF has carried these since src/lib/addenda.ts; the two other
 * ways a signed note leaves the screen — the per-EMR copy/download and the
 * browser print — printed the note body alone. So a note corrected after
 * signing could be filed in the EMR, marked confirmed, and still say the old
 * dose. Everything that reproduces the signed note goes through here so the
 * three cannot disagree about what "the note" is.
 */

/** The sentence that frames the addenda, so the signed text above them still reads as what was signed. */
export function addendaIntro(count: number): string {
  return (
    `This note was signed and then corrected ${count} time${count === 1 ? '' : 's'}. ` +
    'The text above is the note as signed; each correction below was written afterwards and is part of the record.'
  );
}

/** Dated, with the reason for each, chronological. Empty when there are none. */
export function addendaPlainText(addenda: readonly NoteAddendum[] | undefined): string {
  if (!addenda || addenda.length === 0) return '';
  const blocks = addendaBlocks(addenda, (d) => formatDocumentDate(d));
  return [
    'ADDENDA',
    addendaIntro(addenda.length),
    ...blocks.flatMap((block) => ['', block.heading, block.body]),
  ].join('\n');
}
