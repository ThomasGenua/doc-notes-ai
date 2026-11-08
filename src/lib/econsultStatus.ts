/**
 * Whether a new message may be posted on an e-consult.
 *
 * Posting a reply moves the consult to awaiting_specialist/answered, so
 * allowing it on a closed (already billed) or cancelled consult would
 * silently reopen it.
 */
export function canReplyToEconsult(status: string | null | undefined): boolean {
  return status !== "closed" && status !== "cancelled";
}
