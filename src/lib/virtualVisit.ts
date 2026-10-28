/**
 * Virtual visits: video and phone appointments.
 *
 * The visit itself happens on the clinic's own platform (Zoom for Healthcare,
 * Teams, a phone). This application keeps the link a clinician pastes, opens
 * it, sets the scribe's audio source from the kind of visit, and writes the
 * details a virtual visit's note should carry, as the clinician confirms them.
 * Nothing here infers what happened on the call.
 */
import type { CaptureMode } from './captureSources';
import { inEnglish, type Translate } from './uiMessages';

export type VisitModality = 'video' | 'phone';

/** `telehealth` is the type video visits have always been booked as. */
export function visitModality(appointmentType: string | null | undefined): VisitModality | null {
  if (appointmentType === 'telehealth') return 'video';
  if (appointmentType === 'phone') return 'phone';
  return null;
}

/**
 * Where the scribe listens by default. A video visit's other side is on the
 * call, when this browser can capture a call at all (a phone's cannot). A
 * phone visit is often a desk phone on speaker, which the microphone hears; a
 * call on the computer is one choice away.
 */
export function captureModeFor(visit: VisitModality | null, callAudio: boolean): CaptureMode {
  return visit === 'video' && callAudio ? 'telehealth' : 'microphone';
}

export const CALL_LINK_MAX = 2048;

/** Why a pasted link cannot be saved, or null when it can (or is empty). */
export function callLinkProblem(value: string, t: Translate = inEnglish): string | null {
  const link = value.trim();
  if (!link) return null;
  if (link.length > CALL_LINK_MAX) return t('That link is too long.');
  if (safeCallLink(link) === null) return t('Paste the https link from your video platform.');
  return null;
}

/**
 * The link, if it is one a "Join call" button may open: https, with a host,
 * nothing that is not a URL. The database holds the same rule; this is the
 * check at the point of use, for a row from anywhere.
 */
export function safeCallLink(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const link = value.trim();
  if (!link || link.length > CALL_LINK_MAX || /\s/.test(link)) return null;
  try {
    const url = new URL(link);
    if (url.protocol !== 'https:' || !url.hostname || url.username || url.password) return null;
    return link;
  } catch {
    return null;
  }
}

export interface VirtualVisitDetails {
  modality: VisitModality;
  /** Where the patient is during the call, as the clinician recorded it. */
  location: string;
  consent: boolean;
  identityConfirmed: boolean;
  othersPresent: string;
  /** HH:mm, optional. */
  start: string;
  end: string;
}

/** What still has to be confirmed before the details can go in the note. */
export function missingVirtualVisitDetails(details: VirtualVisitDetails): Array<'location' | 'consent' | 'identity'> {
  const missing: Array<'location' | 'consent' | 'identity'> = [];
  if (!details.location.trim()) missing.push('location');
  if (!details.consent) missing.push('consent');
  if (!details.identityConfirmed) missing.push('identity');
  return missing;
}

function heading(modality: VisitModality, t: Translate): string {
  return modality === 'video' ? t('Virtual visit (video).') : t('Virtual visit (phone).');
}

/**
 * The note's virtual-visit paragraph, in the note's language. Each line is
 * something the clinician entered or confirmed; an empty optional field is
 * left out rather than written as "none".
 */
export function virtualVisitBlock(details: VirtualVisitDetails, t: Translate = inEnglish): string {
  const lines = [
    heading(details.modality, t),
    t('Patient location: {location}.', { location: details.location.trim() }),
    t('Consent to a virtual visit obtained. Patient identity confirmed.'),
  ];
  const others = details.othersPresent.trim();
  if (others) lines.push(t('Others present: {others}.', { others }));
  if (details.start && details.end) lines.push(t('Call: {start}–{end}.', { start: details.start, end: details.end }));
  else if (details.start) lines.push(t('Call started at {start}.', { start: details.start }));
  else if (details.end) lines.push(t('Call ended at {end}.', { end: details.end }));
  return lines.join('\n');
}

/**
 * The note body with the paragraph at the top. Adding it again replaces the
 * paragraph it added before rather than stacking a second one; anything else
 * in the body is left exactly as it was.
 */
export function withVirtualVisitBlock(body: string, block: string, t: Translate = inEnglish): string {
  const headings = [heading('video', t), heading('phone', t)];
  if (headings.includes(body.split('\n', 1)[0].trim())) {
    // The old paragraph ends at the first blank line; what follows is kept as is.
    const end = body.search(/\n[ \t]*\n/);
    return end === -1 ? block : block + body.slice(end);
  }
  return body.trim() ? `${block}\n\n${body}` : block;
}
