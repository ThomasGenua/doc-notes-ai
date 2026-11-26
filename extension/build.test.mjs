import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateRawSync } from 'node:zlib';
import { buildArchive, validate } from './build.mjs';

/**
 * The packaging line for the EMR helper.
 *
 * `manifest.json` is what a development machine loads, localhost origins and
 * all. `manifest.production.json` is what a store upload carries, and the
 * difference between them is the whole of the claim that a published helper
 * cannot be fed a note by a page on port 5173. `build.mjs` checks that claim;
 * this file checks the check, and holds the development side as it is so the
 * two cannot quietly become the same manifest.
 */

const EXTENSION = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(EXTENSION, '..');
const LOCALHOST = /localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0/i;

const manifest = (name) => JSON.parse(readFileSync(join(EXTENSION, name), 'utf8'));
const matches = (value) => (value.content_scripts ?? []).flatMap((script) => script.matches ?? []);

/** Every entry in a zip this script wrote, by name and inflated contents. */
function entries(buffer) {
  const found = [];
  let offset = 0;
  while (offset + 30 <= buffer.length && buffer.readUInt32LE(offset) === 0x04034b50) {
    const method = buffer.readUInt16LE(offset + 8);
    const compressed = buffer.readUInt32LE(offset + 18);
    const nameLength = buffer.readUInt16LE(offset + 26);
    const extraLength = buffer.readUInt16LE(offset + 28);
    const name = buffer.subarray(offset + 30, offset + 30 + nameLength).toString('utf8');
    const body = buffer.subarray(offset + 30 + nameLength + extraLength, offset + 30 + nameLength + extraLength + compressed);
    found.push({ name, data: method === 8 ? inflateRawSync(body) : body });
    offset += 30 + nameLength + extraLength + compressed;
  }
  return found;
}

test('the production manifest listens on GPTDoc over HTTPS and nowhere else', () => {
  const production = manifest('manifest.production.json');
  const origins = matches(production);

  assert.ok(origins.length > 0, 'the production manifest names no content-script matches');
  for (const origin of origins) {
    assert.doesNotMatch(origin, LOCALHOST, `${origin} is a development origin in the store manifest`);
    assert.match(origin, /^https:\/\//, `${origin} is not HTTPS`);
  }
  assert.deepEqual(origins, ['https://gptdoc.ai/*', 'https://www.gptdoc.ai/*']);

  // Asked for one site at a time; plain HTTP is a development convenience.
  assert.deepEqual(production.optional_host_permissions, ['https://*/*']);
  assert.equal(production.host_permissions, undefined);
});

test('the development manifest still carries the localhost origins', () => {
  const development = manifest('manifest.json');
  const origins = matches(development);

  for (const port of ['4173', '5173', '8081']) {
    assert.ok(origins.includes(`http://localhost:${port}/*`), `localhost:${port} is gone from the development manifest`);
    assert.ok(origins.includes(`http://127.0.0.1:${port}/*`), `127.0.0.1:${port} is gone from the development manifest`);
  }
  assert.deepEqual(development.optional_host_permissions, ['https://*/*', 'http://*/*']);
});

test('both manifests are the same extension, with one version', () => {
  const development = manifest('manifest.json');
  const production = manifest('manifest.production.json');

  assert.equal(production.version, development.version);
  assert.match(production.version, /^\d+\.\d+\.\d+$/);
  assert.deepEqual(production.permissions, development.permissions);
  assert.equal(production.manifest_version, 3);
  assert.equal(production.minimum_chrome_version, development.minimum_chrome_version);
});

test('the committed tree validates and --check exits 0', () => {
  // The same validation CI runs, without spawning the script.
  assert.deepEqual(validate().problems, []);

  // And the script itself, from the repository root, as `npm run check:extension` does.
  const output = execFileSync(process.execPath, [join(EXTENSION, 'build.mjs'), '--check'], {
    cwd: ROOT,
    encoding: 'utf8',
  });
  assert.match(output, /check:extension: ok/);
});

test('--check writes no package', () => {
  const { version } = buildArchive();
  const zip = join(ROOT, 'dist', `gptdoc-emr-helper-${version}.zip`);
  const before = existsSync(zip) ? statSync(zip).mtimeMs : null;

  execFileSync(process.execPath, [join(EXTENSION, 'build.mjs'), '--check'], { cwd: ROOT, encoding: 'utf8' });

  const after = existsSync(zip) ? statSync(zip).mtimeMs : null;
  assert.equal(after, before, '--check must not write dist/');
});

test('the package is reproducible, and its manifest is the production one under the store name', () => {
  const first = buildArchive();
  const second = buildArchive();
  assert.deepEqual(first.buffer, second.buffer, 'two runs over the same tree differ');

  const packed = entries(first.buffer);
  const names = packed.map((entry) => entry.name);
  assert.equal(names[0], 'manifest.json');
  assert.ok(!names.includes('manifest.production.json'), 'the production manifest was not renamed');
  assert.ok(!names.includes('manifest.json.mjs'));
  assert.ok(!names.includes('build.mjs'));
  assert.ok(!names.includes('README.md'));
  assert.ok(!names.includes('STORE.md'));

  const shipped = JSON.parse(packed[0].data.toString('utf8'));
  assert.deepEqual(shipped, manifest('manifest.production.json'));
  assert.doesNotMatch(packed[0].data.toString('utf8'), LOCALHOST);

  // Everything the browser loads is in the archive, and nothing else is.
  assert.deepEqual(
    [...names].sort(),
    [
      'background.js',
      'content/gptdoc-page.js',
      'icons/icon-128.png',
      'icons/icon-16.png',
      'icons/icon-32.png',
      'icons/icon-48.png',
      'lib/held-note.js',
      'lib/insert.js',
      'lib/menus.js',
      'lib/protocol.js',
      'manifest.json',
      'panel/boot.js',
      'panel/panel.css',
      'panel/panel.html',
      'panel/panel.js',
    ].sort(),
  );
});
