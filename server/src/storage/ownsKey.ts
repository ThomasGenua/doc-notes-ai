/**
 * Whether an object key sits inside a physician's own storage prefix.
 *
 * Exact match on the first path segment. A prefix comparison would let
 * `<uuid>-other/...` pass, and refusing `..` first matters because
 * `<uuid>/../<other>/x` would otherwise satisfy a naive check.
 *
 * Used wherever a key from a database row is about to be acted on with
 * bucket-wide credentials — a request to delete a document, and the retention
 * purge. Rows are written through the generic data API, which scopes by row
 * ownership but has no opinion about the key text inside the row, so the row
 * saying "mine" is not the same as the object being theirs.
 */
export function ownsKey(key: unknown, userId: string): boolean {
  // A query-string parameter can arrive as an array, and the string methods below
  // would run on its join. Accept one string only; anything else is not a key.
  if (typeof key !== 'string' || key.includes('..') || key.startsWith('/')) return false;
  return key.split('/')[0] === userId;
}
