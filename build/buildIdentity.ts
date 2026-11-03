import { execFileSync } from 'node:child_process';

/** Only a validated commit SHA enters the client; never serialize environment. */
export function buildIdentity() {
  let revision = process.env.VITE_APP_REVISION ?? process.env.APP_VERSION ?? process.env.GIT_COMMIT ?? process.env.GITHUB_SHA ?? '';
  const git = (...args: string[]) => execFileSync('git', ['-c', `safe.directory=${process.cwd().replaceAll('\\', '/')}`, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  let dirty: boolean | null = null;
  try { dirty = Boolean(git('status', '--porcelain', '--untracked-files=normal')); } catch { /* No Git metadata. */ }
  if (!revision) {
    try { revision = git('rev-parse', 'HEAD'); }
    catch { /* Source archives and Docker builds may have no Git metadata. */ }
  }
  return { revision: /^[a-f0-9]{40}$/.test(revision) ? revision : 'unknown', builtAt: new Date().toISOString(), dirty };
}
