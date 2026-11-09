export function deploymentDiffers(body: unknown, revision: unknown): boolean {
  const valid = (value: unknown): value is string => typeof value === 'string' && value.length === 40 && /^[a-f0-9]{40}$/.test(value);
  if (!body || typeof body !== 'object') return false;
  const data = body as Record<string, unknown>;
  return data.schemaVersion === 1 && valid(data.revision) && valid(revision) && data.revision !== revision;
}
