// Offline only. Keep any returned receipts and the trusted public key outside the checkout.
import { execFileSync } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { SignJWT } from 'jose';
import {
  checkExchange,
  ExchangeError,
  prepareExchange,
  replyTemplate,
} from '../src/release/hype-exchange.js';

async function read(path: string, limit: number) {
  const file = await stat(path);
  if (!file.isFile() || file.size > limit)
    throw new ExchangeError('Use a regular file within the documented size limit.');
  return readFile(path, 'utf8');
}

async function run() {
  const [command, ...args] = process.argv.slice(2);
  const git = (...flags: string[]) =>
    execFileSync('git', flags, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const revision = git('rev-parse', 'HEAD');
  if (command === 'self-test' && !args.length) {
    const exercise = prepareExchange(revision);
    const keys = generateKeyPairSync('ed25519');
    const replies = replyTemplate(exercise);
    for (const event of Object.values(exercise.receipts).flat()) {
      replies[event.reference] = await new SignJWT(event)
        .setProtectedHeader({ alg: exercise.algorithm })
        .setAudience(exercise.audience)
        .setIssuer(exercise.issuer)
        .setIssuedAt()
        .setExpirationTime('5m')
        .sign(keys.privateKey);
    }
    const key = keys.publicKey.export({ type: 'spki', format: 'pem' }).toString();
    return { status: 'LOCAL_SELF_TEST_ONLY', ...(await checkExchange(exercise, replies, key, revision)) };
  }

  if (git('status', '--porcelain'))
    throw new ExchangeError('Use a clean candidate checkout. Keep exercise files outside the repository.');
  if (command === 'prepare') {
    const { values } = parseArgs({ args, options: { output: { type: 'string' } } });
    if (!values.output) throw new ExchangeError('Specify --output with a new directory.');
    const exchange = prepareExchange(revision);
    await mkdir(values.output, { mode: 0o700 });
    const write = (name: string, data: unknown) =>
      writeFile(join(values.output!, name), JSON.stringify(data, null, 2) + '\n', {
        mode: 0o600,
        flag: 'wx',
      });
    await write('request-set.json', exchange);
    await write('reply-template.json', replyTemplate(exchange));
    return {
      status: 'PREPARED_NO_CONTACT',
      revision,
      requests: exchange.requests.length,
      receipts: Object.keys(replyTemplate(exchange)).length,
    };
  }

  if (command === 'verify') {
    const { values } = parseArgs({
      args,
      options: {
        requests: { type: 'string' },
        replies: { type: 'string' },
        'public-key': { type: 'string' },
      },
    });
    if (!values.requests || !values.replies || !values['public-key'])
      throw new ExchangeError('Supply --requests, --replies and --public-key from a trusted source.');
    const requests: unknown = JSON.parse(await read(values.requests, 65536));
    const replies: unknown = JSON.parse(await read(values.replies, 262144));
    const key = (await read(values['public-key'], 4096)).trim();
    if (!/^-----BEGIN PUBLIC KEY-----\s+[A-Za-z0-9+/=\r\n]+\s+-----END PUBLIC KEY-----$/.test(key))
      throw new ExchangeError('Use the independently confirmed sandbox public key in SPKI PEM format.');
    const report = await checkExchange(requests, replies, key, revision);
    return {
      status: 'SIGNED_FIXTURES_MATCHED',
      ...report,
      limitation:
        'Offline check against the supplied key. Vendor identity, transport, live filing and clinic outcomes require independent confirmation.',
    };
  }
  throw new ExchangeError('Use prepare, self-test or verify. See docs/hype-sandbox.md.');
}

try {
  console.log(JSON.stringify(await run(), null, 2));
} catch (error) {
  // Diagnostics must never echo file contents, keys, tokens or operator input.
  console.error(
    error instanceof ExchangeError
      ? error.message
      : 'No result. Check the command, files, candidate and test receipts.',
  );
  process.exitCode = 1;
}
