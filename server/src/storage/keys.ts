/**
 * Whether an object key sits inside a physician's own storage prefix.
 *
 * Exact match on the first path segment. A prefix comparison would let
 * `<uuid>-other/...` pass, and normalising away `..` first matters because
 * `<uuid>/../<other>/x` would otherwise satisfy a naive check.
 *
 * Used wherever a key from a request or a database row is about to be acted
 * on with bucket-wide credentials: the storage routes and the encounter-audio
 * retention purge. Rows are written through the generic data API, which scopes
 * by row ownership but has no opinion about the key text inside the row, so the
 * row saying "mine" is not the same as the object being theirs.
 */
export function ownsKey(key: string, userId: string): boolean {
  if (key.includes('..') || key.startsWith('/')) return false;
  return key.split('/')[0] === userId;
}
