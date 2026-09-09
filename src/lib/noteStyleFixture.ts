/**
 * The caption shown beside a note-style preview.
 *
 * The transcript itself moved to the server (server/src/ai/noteStylePreview.ts).
 * It was sent up with every preview request, which made "no patient is
 * involved" something the browser asserted rather than something the call
 * could not do otherwise — and that assertion was what let the preview skip
 * the recorded-consent check, by going to `voice-to-note` with no patient id.
 * Nothing here displayed the transcript, so only the trust moved.
 */

/** Shown above the preview so nobody mistakes it for their own recording. */
export const STYLE_PREVIEW_CAPTION =
  'A fixed, invented encounter — no patient is involved and nothing is saved to a chart. The same transcript is used every time so the two notes differ only by style.';
