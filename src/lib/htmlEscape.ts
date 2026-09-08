/**
 * Escapes a value for interpolation into an HTML string built by hand.
 *
 * Several screens assemble a print/preview document as a template literal and
 * write it into a popup with `document.write` — a window opened with
 * `window.open("", "_blank")` starts as `about:blank` and is same-origin with
 * the opener, so anything unescaped in that HTML runs as script on the app's
 * own origin, with access to whatever a same-origin script can reach.
 *
 * Every value going into one of these templates should be escaped, including
 * ones that look like they can only ever be clinician-typed text: a lab
 * result's test name, unit and reference range can arrive from an inbound
 * HL7 message (server/src/interop/routes.ts) with no character restriction,
 * and reach the screen exactly as filed.
 */
export function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}
