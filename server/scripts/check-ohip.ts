import { readFile, stat } from 'node:fs/promises';
import { compareBatch, compareBook } from '../src/billing/ohip-qualification.js';

async function read(path: string) {
  const info = await stat(path);
  if (!info.isFile() || info.size > 8 * 1024 * 1024) throw Error('Invalid input');
  return readFile(path);
}

const [mode, file, expected, ...rest] = process.argv.slice(2);
if (!file || rest.length || (mode !== 'book' && (mode !== 'batch' || !expected))) {
  console.error(
    'Run npm run check:ohip -- book schedule.json [approved-sha256] or npm run check:ohip -- batch synthetic.json expected.txt',
  );
  process.exitCode = 2;
} else {
  try {
    const input: unknown = JSON.parse((await read(file)).toString('utf8'));
    const result =
      mode === 'book' ? compareBook(input, expected) : compareBatch(input, await read(expected!));
    console.log(JSON.stringify(result, null, 2));
    if (result.matches === false) process.exitCode = 1;
  } catch {
    console.error(
      'Invalid OHIP check input. Use a valid fee book or synthetic case and a separate expected file.',
    );
    process.exitCode = 2;
  }
}
