import type { AiBoundary } from '@/lib/api/client';
import type { ConsentKind } from '../../server/src/ai/consent-copy';
export { consentNotice, type ConsentKind, type ConsentPurpose } from '../../server/src/ai/consent-copy';

export function consentKindOf(boundary: AiBoundary | null): ConsentKind {
  return boundary?.residesInCanada ? 'in-canada' : 'cross-border';
}
