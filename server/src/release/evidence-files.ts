import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat, readFile, realpath } from 'node:fs/promises';
import { isAbsolute, relative, resolve, sep, win32 } from 'node:path';
import { z } from 'zod';
import { digestSchema } from './pilot-metrics.js';

export const artifactReferenceSchema = z.object({
  path: z.string().min(1).max(240), sha256: digestSchema,
}).strict();
export type ArtifactReference = z.infer<typeof artifactReferenceSchema>;

export class EvidenceFileError extends Error {
  constructor(readonly code: 'unreadable' | 'unsafe_path' | 'size_limit' | 'hash_mismatch' | 'invalid_json') {
    super(code);
  }
}

async function boundedPath(directory: string, name: string, maximum: number, minimum = 1) {
  if (isAbsolute(name) || win32.isAbsolute(name)) throw new EvidenceFileError('unsafe_path');
  try {
    const root = await realpath(directory);
    const path = resolve(root, name);
    const rel = relative(root, path);
    if (!rel || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
      throw new EvidenceFileError('unsafe_path');
    }
    const actual = await realpath(path);
    const stat = await lstat(path);
    if (actual !== path || stat.isSymbolicLink() || !stat.isFile()) throw new EvidenceFileError('unsafe_path');
    if (stat.size < minimum || stat.size > maximum) throw new EvidenceFileError('size_limit');
    return { path, size: stat.size };
  } catch (error) {
    if (error instanceof EvidenceFileError) throw error;
    throw new EvidenceFileError('unreadable');
  }
}

export async function hashEvidenceFile(directory: string, name: string, maximum = 8 * 1024 * 1024, minimum = 1) {
  const file = await boundedPath(directory, name, maximum, minimum);
  try {
    const hash = createHash('sha256');
    let bytes = 0;
    for await (const chunk of createReadStream(file.path)) {
      bytes += chunk.length;
      if (bytes > maximum) throw new EvidenceFileError('size_limit');
      hash.update(chunk);
    }
    if (bytes !== file.size) throw new EvidenceFileError('size_limit');
    return { sha256: hash.digest('hex'), bytes, path: file.path };
  } catch (error) {
    if (error instanceof EvidenceFileError) throw error;
    throw new EvidenceFileError('unreadable');
  }
}

export async function verifyEvidenceFile(directory: string, reference: ArtifactReference) {
  const file = await hashEvidenceFile(directory, reference.path);
  if (file.sha256 !== reference.sha256) throw new EvidenceFileError('hash_mismatch');
  return file;
}

export async function readEvidenceJson(directory: string, reference: ArtifactReference): Promise<unknown> {
  const file = await boundedPath(directory, reference.path, 8 * 1024 * 1024);
  let bytes: Buffer;
  try { bytes = await readFile(file.path); }
  catch { throw new EvidenceFileError('unreadable'); }
  if (bytes.length !== file.size) throw new EvidenceFileError('size_limit');
  if (createHash('sha256').update(bytes).digest('hex') !== reference.sha256) {
    throw new EvidenceFileError('hash_mismatch');
  }
  try { return JSON.parse(bytes.toString('utf8')) as unknown; }
  catch { throw new EvidenceFileError('invalid_json'); }
}
