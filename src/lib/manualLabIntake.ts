import {parseHL7Batch, parseHL7Document} from '@/utils/hl7Parser';
import {validateHL7} from '@/utils/hl7Ack';

// A preview is deliberately not an ACK. Only /interop/hl7/inbound can give
// the caller a receipt. Keep the unmodified source for that explicit request.
export function previewManualLab(raw: string) {
  if (new TextEncoder().encode(raw).length > 1_000_000) return {kind: 'oversize'} as const;
  const lines = raw.split(/\r\n|\r|\n/).filter(line => line.trim());
  const headers = lines.filter(line => line.startsWith('MSH|'));
  // Concatenated messages have separate control IDs. Never treat them as one
  // receipt or pick a patient from one of their reports.
  if (headers.length !== 1 || headers[0] !== lines[0] || lines.some(line => /^(?:FHS|BHS|BTS|FTS)\|/.test(line))) return {kind: 'envelope'} as const;
  const controls = headers[0].split('|');
  const control = (controls[9] ?? '').trim(), type = controls[8] ?? '';
  if (!control || control.length > 128) return {kind: 'envelope'} as const;
  const display = lines.join('\n'); // display parsers accept LF; do not send this normalized version
  const singlePatient = lines.filter(line => line.startsWith('PID|')).length === 1;
  if (/^MDM\^/.test(type)) return {kind: 'document', document: singlePatient ? parseHL7Document(display) : null} as const;
  if (!/^ORU\^R01(?:$|\^)/.test(type)) return {kind: 'unsupported'} as const;
  return {kind: 'lab', control, singlePatient, facility: controls[3] ?? '',
    groups: singlePatient ? parseHL7Batch(display) : [], issues: validateHL7(display).issues} as const;
}
export type ManualLabPreview = ReturnType<typeof previewManualLab>;

export interface LabReceipt {intakeId: string; ack: string; idempotent: boolean; duplicate: boolean}
export function isHeldLabReceipt(value: unknown, control: string): value is LabReceipt {
  if (!value || typeof value !== 'object') return false;
  const receipt = value as Partial<LabReceipt>;
  if (typeof receipt.intakeId !== 'string' || !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(receipt.intakeId) ||
      typeof receipt.idempotent !== 'boolean' || typeof receipt.duplicate !== 'boolean' || typeof receipt.ack !== 'string') return false;
  const msa = receipt.ack.split(/\r\n|\r|\n/).filter(line => line.startsWith('MSA|'));
  return msa.length === 1 && msa[0].split('|')[1] === 'AA' && msa[0].split('|')[2] === control;
}
