import { createHash } from 'node:crypto';
import { readdirSync, lstatSync, mkdirSync, readFileSync, writeFileSync, copyFileSync, constants, existsSync } from 'node:fs';
import { join, resolve, relative, sep, isAbsolute } from 'node:path';
import { pathToFileURL } from 'node:url';

/** Synthetic test artifacts only. Never follows links out of the test tree. */
export function preserveBrowserArtifacts(tree, destination) {
  const root = resolve(tree), target = resolve(destination);
  const distance = relative(root, target);
  if (distance !== '..' && !distance.startsWith(`..${sep}`) && !isAbsolute(distance)) throw new Error('Artifact destination must be outside the disposable tree');
  const entries = []; let total = 0;
  const walk = (source, suffix) => {
    const stat = lstatSync(source);
    if (stat.isSymbolicLink()) throw new Error('Refusing linked browser artifacts');
    if (stat.isDirectory()) { for (const name of readdirSync(source)) walk(join(source, name), join(suffix, name)); return; }
    if (!stat.isFile()) throw new Error('Unexpected browser artifact');
    total += stat.size;
    if (total > 512 * 1024 * 1024) throw new Error('Browser artifacts exceed preservation limit; retain the worktree');
    entries.push({ source, path: suffix, bytes: stat.size });
  };
  for (const folder of ['test-results', 'playwright-report']) if (existsSync(join(root, folder))) walk(join(root, folder), folder);
  mkdirSync(target, { recursive: false, mode: 0o700 });
  const manifest = entries.map(({ source, ...entry }) => {
    const out = join(target, entry.path); mkdirSync(resolve(out, '..'), { recursive: true, mode: 0o700 });
    copyFileSync(source, out, constants.COPYFILE_EXCL);
    return { ...entry, sha256: createHash('sha256').update(readFileSync(out)).digest('hex') };
  });
  writeFileSync(join(target, 'manifest.json'), JSON.stringify({ files: manifest, totalBytes: total }, null, 2), { flag: 'wx', mode: 0o600 });
  return manifest;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { preserveBrowserArtifacts(process.argv[2], process.argv[3]); }
  catch { console.error('Browser artifacts could not be preserved. Retain the disposable worktree for diagnosis.'); process.exitCode = 1; }
}
