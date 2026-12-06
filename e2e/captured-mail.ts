import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { expect } from '@playwright/test';

const captureDir = path.resolve(process.env.MAIL_CAPTURE_DIR || 'e2e/.mail-capture');

export async function capturedLink(to: string, action: 'verify' | 'reset'): Promise<string> {
  const link = new RegExp('/auth\\?mode=' + action + '&token=[\\w.-]+');
  let found = '';
  await expect.poll(async () => {
    const files = await readdir(captureDir).catch(() => [] as string[]);
    for (const file of files.filter(name => name.endsWith('.json'))) {
      const raw = await readFile(path.join(captureDir, file), 'utf8');
      let mail: { to: string; text: string };
      try { mail = JSON.parse(raw); } catch { continue; }
      if (mail.to !== to) continue;
      found = mail.text.match(link)?.[0] ?? '';
      if (found) return true;
    }
    return false;
  }, { timeout: 20_000, message: 'Expected the synthetic account email' }).toBe(true);
  return found;
}
