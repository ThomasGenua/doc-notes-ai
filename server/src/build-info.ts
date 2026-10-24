import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

export interface BuildInfo {
  application: string;
  component: string;
  version: string;
  commit: string;
  shortCommit: string;
  branch: string;
  dirty: boolean;
  builtAt: string | null;
}

export function getBuildInfo(): BuildInfo {
  const buildInfoPath = process.env.BUILD_INFO_FILE || resolve(process.cwd(), 'dist', 'version.json');
  try {
    const parsed = JSON.parse(readFileSync(buildInfoPath, 'utf8')) as Partial<BuildInfo>;
    if (typeof parsed.commit === 'string' && typeof parsed.component === 'string') {
      return parsed as BuildInfo;
    }
  } catch {
    // Development runs do not require a compiled build fingerprint.
  }

  const commit = process.env.APP_VERSION || process.env.GIT_COMMIT || 'development';
  return {
    application: 'GPTDoc',
    component: 'api',
    version: 'development',
    commit,
    shortCommit: commit.slice(0, 7),
    branch: process.env.GIT_BRANCH || 'development',
    dirty: true,
    builtAt: null,
  };
}
