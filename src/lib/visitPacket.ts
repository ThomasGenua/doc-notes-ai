/**
 * The downloadable visit packet, as the screen holds it.
 *
 * The packet itself is built and kept by the server (server/src/clinical/
 * visit-packet.ts, migration 0015): the screen asks for what could go in it,
 * sends a selection, and either gets the finished zip back directly (a small
 * selection, built inline) or a row to poll until it is ready (a larger one,
 * built in the background). What stays here is the part decided next to that
 * response — turning a base64 zip into a real download, and reading the
 * manifest's included/excluded lists into copy a clinician can act on.
 */

export interface PacketSources {
  note: { id: string; patientId: string | null; patientName: string; signed: boolean; signedAt: string | null; updatedAt: string };
  addenda: Array<{ id: string; reason: string; createdAt: string; preview: string }>;
  instructions: Array<{ id: string; title: string; reviewed: boolean }>;
  attachments: Array<{ id: string; fileName: string; fileType: string; fileSize: number; category: string | null }>;
}

export interface PacketSelection {
  includeNote: boolean;
  addendumIds: string[];
  instructionIds: string[];
  attachmentIds: string[];
}

export interface PacketManifestExclusion {
  item: string;
  reason: string;
}

export interface PacketManifest {
  patientName: string;
  visitDate: string;
  builtAt: string;
  builtBy: string;
  draftIncluded: boolean;
  included: string[];
  excluded: PacketManifestExclusion[];
  attachmentBytes: number;
}

export type PacketStatus = 'queued' | 'building' | 'ready' | 'failed' | 'expired';

export interface VisitPacket {
  id: string;
  noteId: string;
  status: PacketStatus;
  delivery: 'inline' | 'stored';
  attempts: number;
  failure: string | null;
  bytes: number | null;
  expiresAt: string | null;
  manifest: PacketManifest | null;
  createdAt: string;
  readyAt: string | null;
  downloadCount: number;
  canRetry: boolean;
  /** Present only on the response that built an inline packet. */
  zipBase64?: string;
}

/** An empty selection with nothing chosen yet, for the dialog's initial state. */
export function emptySelection(): PacketSelection {
  return { includeNote: false, addendumIds: [], instructionIds: [], attachmentIds: [] };
}

export function selectionCount(selection: PacketSelection): number {
  return (selection.includeNote ? 1 : 0) + selection.addendumIds.length + selection.instructionIds.length + selection.attachmentIds.length;
}

/** 1288 -> "1.3 KB"; used for both an attachment's own size and the packet's total. */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function base64ToBlob(base64: string, type: string): Blob {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type });
}

/**
 * Saves an inline packet's base64 zip as a file, the same click-through a
 * signed download URL gets. There is nothing to hold on to afterward -- an
 * inline packet was never written to storage, so this is the one chance.
 */
export function saveInlinePacket(zipBase64: string, patientName: string, builtAt: string): void {
  const blob = base64ToBlob(zipBase64, 'application/zip');
  const url = URL.createObjectURL(blob);
  try {
    const a = document.createElement('a');
    a.href = url;
    a.download = packetFileName(patientName, builtAt);
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function packetFileName(patientName: string, builtAt: string): string {
  const safe = patientName.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '') || 'visit';
  const date = new Date(builtAt);
  const stamp = Number.isNaN(date.getTime()) ? 'packet' : date.toISOString().slice(0, 10);
  return `visit-packet-${safe}-${stamp}.zip`;
}
