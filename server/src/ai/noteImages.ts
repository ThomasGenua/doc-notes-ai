import { z } from 'zod';

// Six MiB of JPEGs fits inside the API's 10 MiB JSON limit after base64 encoding.
const PAGE_BYTES = 2 * 1024 * 1024;
const TOTAL_BYTES = 6 * 1024 * 1024;
const page = z.object({ mimeType: z.literal('image/jpeg'), data: z.string().min(4) }).strict();
const request = z.object({
  pages: z.array(page).min(1).max(5),
  patientId: z.string().uuid().nullable().optional(),
  aiConsent: z.boolean(),
}).strict();

export function validateNoteImages(body: unknown): string | null {
  const parsed = request.safeParse(body);
  if (!parsed.success) return 'Provide one to five JPEG pages and a valid patient reference.';
  let total = 0;
  for (const { data } of parsed.data.pages) {
    if (data.length > 4 * Math.ceil(PAGE_BYTES / 3)) return 'Each page must be 2 MiB or smaller.';
    if (data.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) return 'Invalid base64 page.';
    const padding = data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0;
    const bytes = data.length / 4 * 3 - padding;
    if (bytes > PAGE_BYTES) return 'Each page must be 2 MiB or smaller.';
    total += bytes;
    if (total > TOTAL_BYTES) return 'Pages must total 6 MiB or less.';
    if (!Buffer.from(data.slice(0, 4), 'base64').equals(Buffer.from([0xff, 0xd8, 0xff]))) {
      return 'The page content does not match its JPEG type.';
    }
  }
  return null;
}

/** Fail closed if structuring loses even one occurrence of an unresolved reading. */
export function retainsSourceMarkers(source: string, draft: string): boolean {
  const markers = /\[illegible\]|\[\?[^\]\r\n]+\]/g;
  const counts = new Map<string, number>();
  for (const marker of draft.match(markers) ?? []) counts.set(marker, (counts.get(marker) ?? 0) + 1);
  for (const marker of source.match(markers) ?? []) {
    const remaining = counts.get(marker) ?? 0;
    if (!remaining) return false;
    counts.set(marker, remaining - 1);
  }
  return true;
}
