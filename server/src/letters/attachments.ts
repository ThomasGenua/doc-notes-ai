/** A line claims documents are attached, unless it says they are not. */
export function claimsAttachment(text: string): boolean {
  return text.split('\n').some(line => {
    if (!/\b(attached|attachment|ci-joint(?:e|es|s)?)\b/i.test(line)) return false;
    if (/\b(not|no|nothing|without|aucun|aucune|pas|rien|non)\b/i.test(line)) return false;
    return true;
  });
}

export const LETTER_ATTACHMENT_TYPES = new Set([
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'image/jpeg',
  'image/png',
  'image/gif',
  'image/webp',
]);

export const LETTER_ATTACHMENT_MAX_BYTES = 25 * 1024 * 1024;

export interface FrozenAttachment {
  documentId: string;
  position: number;
  fileName: string;
  fileType: string;
  fileSize: number;
}
