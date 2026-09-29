import { InstructionError } from '../instructions/shared.js';

/**
 * (Kept apart from workspaces.ts, which loads the database and therefore the
 * server's configuration; this module and its test need neither.)
 *
 * Database failures that are the request's fault, or another device's, told
 * apart from a genuinely unconfirmed operation. A 500 makes the client hold the
 * same request for retry with no reason; a 4xx tells it the write did not
 * commit and why.
 */
export function workspaceFailure(error: unknown): InstructionError | null {
  if (error instanceof InstructionError) return error;
  const code = (error as { code?: unknown } | null)?.code;
  if (code === '23505') return new InstructionError(409, 'This visit was just opened on another device. Reload to continue.');
  if (code === '23503') return new InstructionError(409, 'The chart, visit or note for this workspace no longer exists. Reload to continue.');
  if (code === '40001') return new InstructionError(409, 'This visit changed on another device. Reload to continue.');
  if (code === '42501') return new InstructionError(403, 'This chart can no longer be edited here.');
  if (code === '23514') return new InstructionError(400, 'Invalid workspace contents: the saved visit is too large');
  if (code === '22P02' || code === '22023') return new InstructionError(400, 'Invalid workspace reference');
  return null;
}
