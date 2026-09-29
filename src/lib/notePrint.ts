import { addendaBlocks, type NoteAddendum } from '@/lib/addenda';
import { formatDocumentDate } from '@/lib/clinicTime';
import { escapeHtml } from '@/lib/htmlEscape';
import { addendaIntro } from '@/lib/noteAddendaText';

/**
 * The HTML the note screen's Print button hands to the print window.
 *
 * Printing a signed note is a handoff attempt (the screen records it on the EMR
 * ledger), so what it prints has to be the note as it now stands: the signed
 * text, then every correction written after signing, dated and with its reason.
 * It used to print the body alone, so a corrected note could be printed, filed
 * and confirmed without the correction.
 *
 * Everything user-supplied is escaped: the popup is same-origin with the app
 * (see src/lib/htmlEscape.ts).
 */
export function buildNotePrintHtml(input: {
  patientName: string;
  chiefComplaint: string;
  notes: string;
  createdAt?: Date | null;
  addenda?: readonly NoteAddendum[];
}): string {
  const addenda = input.addenda ?? [];
  const addendaHtml =
    addenda.length === 0
      ? ''
      : `
      <h3 style="margin-top: 28px; margin-bottom: 4px;">Addenda</h3>
      <p style="margin-top: 0; font-size: 12px; color: #666;">${escapeHtml(addendaIntro(addenda.length))}</p>
      ${addendaBlocks(addenda, (d) => formatDocumentDate(d))
        .map(
          (block) => `
      <div style="margin-top: 14px; padding-top: 8px; border-top: 1px solid #ccc;">
        <strong>${escapeHtml(block.heading)}</strong>
        <div style="white-space: pre-wrap; line-height: 1.6;">${escapeHtml(block.body)}</div>
      </div>`,
        )
        .join('')}`;

  return `
      <h2 style="margin-bottom: 8px;">Patient: ${escapeHtml(input.patientName)}</h2>
      <p style="margin-bottom: 16px;"><strong>Chief Complaint:</strong> ${escapeHtml(input.chiefComplaint)}</p>
      <div style="white-space: pre-wrap; line-height: 1.6;">${escapeHtml(input.notes)}</div>${addendaHtml}
      ${input.createdAt ? `<p style="margin-top: 24px; font-size: 12px; color: #666;">Created: ${escapeHtml(input.createdAt.toLocaleString())}</p>` : ''}
    `;
}
