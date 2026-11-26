#!/usr/bin/env node
/**
 * The store package for the GPTDoc EMR helper.
 *
 * The helper is plain files the browser loads as written, so there is nothing
 * to compile. What is not obvious from the folder is which address list ships:
 * `manifest.json` is the development manifest and names GPTDoc on localhost so
 * the helper can be tried against `vite`, `vite preview` and a local stand-in;
 * `manifest.production.json` is the same manifest with those origins removed.
 * This script checks that claim, then writes one zip whose `manifest.json` is
 * the production one.
 *
 * Why a check and not just a zip: the failure that matters is a published
 * helper that listens on localhost, because then any program serving a page on
 * those ports could hand it text under a patient's name. A comment saying
 * "remove these before publishing" is a step someone forgets. `--check` runs
 * the same validation with no writes, and is wired into CI and the pre-merge
 * check.
 *
 * There are no dependencies. The zip is written here, with fixed timestamps
 * and sorted entries, so the same tree produces the same bytes on the same
 * Node version.
 *
 *   node extension/build.mjs          write dist/gptdoc-emr-helper-<version>.zip
 *   node extension/build.mjs --check validate only, write nothing
 *
 * Exit code: 0 clean, 1 at least one problem (or an I/O failure).
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, extname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { deflateRawSync } from 'node:zlib';

/** This file's folder: the extension root the browser loads in development. */
export const EXTENSION_DIR = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(EXTENSION_DIR, '..');

const DEV_MANIFEST = 'manifest.json';
const PROD_MANIFEST = 'manifest.production.json';

/**
 * What goes in the package, relative to the extension root. A list rather than
 * "everything except ...", so a file left in the folder by accident — a browser
 * profile, a note, an editor backup — cannot ride along into a store upload.
 */
const RUNTIME = ['background.js', 'content', 'icons', 'lib', 'panel'];

/** The six permissions the helper uses, and no others. */
const REQUIRED_PERMISSIONS = ['activeTab', 'alarms', 'contextMenus', 'scripting', 'sidePanel', 'storage'];

/** Nothing a published helper may name: its own development addresses. */
const LOCALHOST = /localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0/i;
const VERSION = /^\d{1,5}\.\d{1,5}\.\d{1,5}(?:\.\d{1,5})?$/;

const toPosix = (path) => path.split(sep).join('/');

function sortedEntries(directory) {
  return readdirSync(directory, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

function walk(directory) {
  const files = [];
  for (const entry of sortedEntries(directory)) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) files.push(...walk(path));
    else if (entry.isFile()) files.push(path);
  }
  return files;
}

function readManifest(name, problems) {
  const path = join(EXTENSION_DIR, name);
  let text;
  try {
    text = readFileSync(path, 'utf8');
  } catch {
    problems.push(`${name} is missing`);
    return null;
  }
  try {
    const value = JSON.parse(text);
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      problems.push(`${name} is not a JSON object`);
      return null;
    }
    return value;
  } catch (error) {
    problems.push(`${name} is not valid JSON: ${error.message}`);
    return null;
  }
}

function matchesOf(manifest) {
  const scripts = Array.isArray(manifest.content_scripts) ? manifest.content_scripts : [];
  return scripts.flatMap((script) => (Array.isArray(script?.matches) ? script.matches : []));
}

function iconsOf(value) {
  if (typeof value === 'string') return [value];
  if (value && typeof value === 'object') return Object.values(value).filter((icon) => typeof icon === 'string');
  return [];
}

/** Every path a manifest names, whether or not this version happens to use it. */
function referencedFiles(manifest) {
  const refs = new Set();
  const add = (value) => {
    if (typeof value === 'string' && value !== '') refs.add(value);
  };
  const background = manifest.background ?? {};
  add(background.service_worker);
  add(background.page);
  add(manifest.side_panel?.default_path);
  add(manifest.options_page);
  add(manifest.options_ui?.page);
  add(manifest.devtools_page);
  add(manifest.action?.default_popup);
  for (const value of iconsOf(manifest.action?.default_icon)) add(value);
  for (const value of iconsOf(manifest.icons)) add(value);
  for (const value of Object.values(manifest.chrome_url_overrides ?? {})) add(value);
  for (const script of manifest.content_scripts ?? []) {
    for (const value of script?.js ?? []) add(value);
    for (const value of script?.css ?? []) add(value);
  }
  for (const group of manifest.web_accessible_resources ?? []) {
    for (const value of group?.resources ?? []) add(value);
  }
  return [...refs];
}

/** `true` when a manifest resource glob (the only globs MV3 allows) names a file. */
function globMatches(glob, files) {
  const pattern = new RegExp(
    `^${glob
      .split('*')
      .map((part) => part.replace(/[.+^${}()|[\]\\]/g, '\\$&'))
      .join('[^/]*')}$`,
  );
  return files.some((file) => pattern.test(toPosix(relative(EXTENSION_DIR, file))));
}

function isRemote(reference) {
  return /^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(reference);
}

function checkReference(reference, fromFile, files, where, problems) {
  const clean = reference.split('#')[0].split('?')[0];
  if (clean === '' || isRemote(clean)) return;
  if (clean.includes('*')) {
    if (!globMatches(clean, files)) problems.push(`${where} names ${reference}, which matches no file in the package`);
    return;
  }
  const base = fromFile ? dirname(fromFile) : EXTENSION_DIR;
  const absolute = resolve(base, clean);
  if (absolute !== EXTENSION_DIR && !absolute.startsWith(EXTENSION_DIR + sep)) {
    problems.push(`${where} points outside the extension: ${reference}`);
    return;
  }
  if (!existsSync(absolute) || !statSync(absolute).isFile()) {
    problems.push(`${where} names ${reference}, which is not there`);
  }
}

const HTML_REFERENCE = /(?:href|src)\s*=\s*["']([^"']+)["']/gi;
const CSS_REFERENCE = /url\(\s*["']?([^"')]+)["']?\s*\)|@import\s+(?:url\(\s*)?["']([^"']+)["']/gi;
const JS_IMPORT = /(?:^|[\n;])\s*(?:import|export)\s[^;]*?\bfrom\s*["'](\.[^"']+)["']/g;
const JS_SIDE_EFFECT_IMPORT = /(?:^|[\n;])\s*import\s*["'](\.[^"']+)["']/g;
const JS_DYNAMIC_IMPORT = /\bimport\s*\(\s*["'](\.[^"']+)["']\s*\)/g;

function checkSubresources(file, files, problems) {
  const text = readFileSync(file, 'utf8');
  const where = toPosix(relative(EXTENSION_DIR, file));
  const extension = extname(file).toLowerCase();
  if (extension === '.html') {
    for (const match of text.matchAll(HTML_REFERENCE)) checkReference(match[1], file, files, where, problems);
  } else if (extension === '.css') {
    for (const match of text.matchAll(CSS_REFERENCE)) checkReference(match[1] ?? match[2], file, files, where, problems);
  } else if (extension === '.js') {
    for (const pattern of [JS_IMPORT, JS_SIDE_EFFECT_IMPORT, JS_DYNAMIC_IMPORT]) {
      for (const match of text.matchAll(pattern)) checkReference(match[1], file, files, where, problems);
    }
  }
}

/**
 * Everything wrong with the two manifests and the tree they describe. Exported
 * so `build.test.mjs` can assert the committed tree is clean without writing.
 *
 * @returns {{ problems: string[], version: string | null, files: string[] }}
 */
export function validate() {
  const problems = [];
  const dev = readManifest(DEV_MANIFEST, problems);
  const prod = readManifest(PROD_MANIFEST, problems);

  const files = [];
  for (const entry of RUNTIME) {
    const path = join(EXTENSION_DIR, entry);
    if (!existsSync(path)) {
      problems.push(`${entry} is part of the package but is not there`);
      continue;
    }
    if (statSync(path).isDirectory()) files.push(...walk(path));
    else if (statSync(path).isFile()) files.push(path);
    else problems.push(`${entry} is neither a file nor a folder`);
  }
  files.sort((a, b) => (toPosix(a) < toPosix(b) ? -1 : toPosix(a) > toPosix(b) ? 1 : 0));

  if (!dev || !prod) return { problems, version: null, files };

  if (dev.manifest_version !== 3) problems.push(`${DEV_MANIFEST} is not Manifest V3`);
  if (prod.manifest_version !== 3) problems.push(`${PROD_MANIFEST} is not Manifest V3`);
  if (!VERSION.test(prod.version ?? '')) problems.push(`${PROD_MANIFEST} version ${JSON.stringify(prod.version)} is not a version a store accepts`);
  if (dev.version !== prod.version) {
    problems.push(`${DEV_MANIFEST} is version ${dev.version} and ${PROD_MANIFEST} is version ${prod.version}; they must agree`);
  }

  // The production manifest must differ from the development one only where
  // this script says it does. Anything else means one of them was edited alone.
  if (Array.isArray(dev.content_scripts) && Array.isArray(prod.content_scripts)) {
    const a = structuredClone(dev);
    const b = structuredClone(prod);
    if (a.content_scripts[0]) a.content_scripts[0].matches = [];
    if (b.content_scripts[0]) b.content_scripts[0].matches = [];
    if (a.optional_host_permissions) a.optional_host_permissions = [];
    if (b.optional_host_permissions) b.optional_host_permissions = [];
    if (JSON.stringify(a) !== JSON.stringify(b)) {
      problems.push(`${PROD_MANIFEST} differs from ${DEV_MANIFEST} in more than its matches and optional host permissions`);
    }
  }

  const devMatches = matchesOf(dev);
  const prodMatches = matchesOf(prod);
  if (devMatches.length === 0) problems.push(`${DEV_MANIFEST} names no content-script matches`);
  if (prodMatches.length === 0) problems.push(`${PROD_MANIFEST} names no content-script matches`);

  // localhost is what the development manifest is for, and what the package
  // must not contain.
  if (!devMatches.some((match) => LOCALHOST.test(match) && match.startsWith('http://'))) {
    problems.push(`${DEV_MANIFEST} carries no localhost origin; it is the development manifest, and production is built from the difference`);
  }
  for (const match of prodMatches) {
    if (LOCALHOST.test(match)) problems.push(`${PROD_MANIFEST} still listens on ${match}`);
    if (!match.startsWith('https://')) problems.push(`${PROD_MANIFEST} listens on ${match}; a published helper listens on HTTPS only`);
  }
  const expectedMatches = devMatches.filter((match) => !LOCALHOST.test(match) && !match.startsWith('http://'));
  if (JSON.stringify(prodMatches) !== JSON.stringify(expectedMatches)) {
    problems.push(`${PROD_MANIFEST} matches must be the ${DEV_MANIFEST} matches without the localhost origins; expected ${JSON.stringify(expectedMatches)}, found ${JSON.stringify(prodMatches)}`);
  }

  if (JSON.stringify(prod.optional_host_permissions) !== JSON.stringify(['https://*/*'])) {
    problems.push(`${PROD_MANIFEST} optional host permissions must be exactly ["https://*/*"]; found ${JSON.stringify(prod.optional_host_permissions)}`);
  }
  if (prod.host_permissions !== undefined) {
    problems.push(`${PROD_MANIFEST} asks for host permissions at install; the helper asks for one site at a time`);
  }
  if (JSON.stringify([...(prod.permissions ?? [])].sort()) !== JSON.stringify(REQUIRED_PERMISSIONS)) {
    problems.push(`${PROD_MANIFEST} permissions are ${JSON.stringify(prod.permissions)}; expected exactly ${JSON.stringify(REQUIRED_PERMISSIONS)}`);
  }
  if (JSON.stringify(dev.permissions) !== JSON.stringify(prod.permissions)) {
    problems.push(`${DEV_MANIFEST} and ${PROD_MANIFEST} ask for different permissions`);
  }
  // A published helper has no remote code and no surface for another page or
  // extension to talk to. Both would be a manifest edit, not a code change.
  if (prod.externally_connectable !== undefined) problems.push(`${PROD_MANIFEST} can be reached by other pages or extensions`);
  if (prod.web_accessible_resources !== undefined) problems.push(`${PROD_MANIFEST} exposes files to the pages it runs on`);
  if (prod.content_security_policy !== undefined) problems.push(`${PROD_MANIFEST} loosens the browser's rule against remote code`);

  // Belt and braces: no plain-HTTP or loopback address anywhere in the manifest,
  // including fields added later that this script does not know about.
  if (/http:\/\//.test(JSON.stringify(prod))) problems.push(`${PROD_MANIFEST} names a plain-HTTP address`);

  for (const [name, manifest] of [[DEV_MANIFEST, dev], [PROD_MANIFEST, prod]]) {
    for (const reference of referencedFiles(manifest)) checkReference(reference, null, files, name, problems);
  }
  for (const file of files) checkSubresources(file, files, problems);

  return { problems, version: typeof prod.version === 'string' ? prod.version : null, files };
}

// ---- zip, without a dependency ---------------------------------------------

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let index = 0; index < 256; index += 1) {
    let value = index;
    for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    table[index] = value >>> 0;
  }
  return table;
})();

function crc32(data) {
  let crc = 0xffffffff;
  for (const byte of data) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function write16(buffer, value, offset) {
  buffer.writeUInt16LE(value, offset);
}

function write32(buffer, value, offset) {
  buffer.writeUInt32LE(value, offset);
}

/**
 * A zip of `{ name, data }` entries, with every timestamp fixed to 1980-01-01
 * and every entry deflated at the same level, so two runs over the same tree
 * give the same file.
 */
function zip(entries) {
  const chunks = [];
  const central = [];
  let offset = 0;

  for (const entry of entries) {
    const name = Buffer.from(entry.name, 'utf8');
    const data = entry.data;
    const deflated = deflateRawSync(data, { level: 9 });
    // Storing a PNG smaller than its deflate stream keeps the archive tight and
    // the choice deterministic.
    const method = deflated.length < data.length ? 8 : 0;
    const body = method === 8 ? deflated : data;
    const checksum = crc32(data);

    const local = Buffer.alloc(30);
    write32(local, 0x04034b50, 0);
    write16(local, 20, 4); // version needed to extract
    write16(local, 0x0800, 6); // UTF-8 names
    write16(local, method, 8);
    write16(local, 0, 10); // time
    write16(local, 0x0021, 12); // date: 1980-01-01
    write32(local, checksum, 14);
    write32(local, body.length, 18);
    write32(local, data.length, 22);
    write16(local, name.length, 26);
    write16(local, 0, 28); // extra field
    chunks.push(local, name, body);

    const header = Buffer.alloc(46);
    write32(header, 0x02014b50, 0);
    write16(header, 20, 4); // version made by
    write16(header, 20, 6); // version needed
    write16(header, 0x0800, 8);
    write16(header, method, 10);
    write16(header, 0, 12);
    write16(header, 0x0021, 14);
    write32(header, checksum, 16);
    write32(header, body.length, 20);
    write32(header, data.length, 24);
    write16(header, name.length, 28);
    write16(header, 0, 30); // extra
    write16(header, 0, 32); // comment
    write16(header, 0, 34); // disk
    write16(header, 0, 36); // internal attributes
    write32(header, 0, 38); // external attributes
    write32(header, offset, 42);
    central.push(header, name);

    offset += local.length + name.length + body.length;
  }

  const centralOffset = offset;
  let centralSize = 0;
  for (const chunk of central) {
    chunks.push(chunk);
    centralSize += chunk.length;
  }

  const end = Buffer.alloc(22);
  write32(end, 0x06054b50, 0);
  write16(end, 0, 4);
  write16(end, 0, 6);
  write16(end, entries.length, 8);
  write16(end, entries.length, 10);
  write32(end, centralSize, 12);
  write32(end, centralOffset, 16);
  write16(end, 0, 20);
  chunks.push(end);

  return Buffer.concat(chunks);
}

/**
 * The bytes of the store package. Exported so a test can prove two runs agree
 * without writing into `dist/`.
 *
 * @returns {{ buffer: Buffer, count: number, version: string }}
 */
export function buildArchive() {
  const { problems, version, files } = validate();
  if (problems.length > 0 || !version) throw new Error(problems.join('\n') || 'no version to name the package with');
  const entries = [
    // The one rename: the packaged extension is loaded from manifest.json.
    { name: 'manifest.json', data: readFileSync(join(EXTENSION_DIR, PROD_MANIFEST)) },
    ...files.map((file) => ({ name: toPosix(relative(EXTENSION_DIR, file)), data: readFileSync(file) })),
  ];
  return { buffer: zip(entries), count: entries.length, version };
}

export function main(argv = process.argv.slice(2)) {
  const checkOnly = argv.includes('--check');
  const { problems, version, files } = validate();

  if (problems.length > 0) {
    for (const problem of problems) console.error(`extension: ${problem}`);
    console.error(`extension: ${problems.length} problem(s); ${checkOnly ? 'nothing written' : 'no package written'}.`);
    return 1;
  }
  if (!version) {
    console.error('extension: no version to name the package with.');
    return 1;
  }

  if (checkOnly) {
    console.log(`check:extension: ok (${files.length + 1} files, version ${version}; production manifest has no localhost origin).`);
    return 0;
  }

  const { buffer, count } = buildArchive();
  const output = join(ROOT, 'dist', `gptdoc-emr-helper-${version}.zip`);
  mkdirSync(dirname(output), { recursive: true });
  writeFileSync(output, buffer);
  const digest = createHash('sha256').update(buffer).digest('hex');
  console.log(`build:extension: ${toPosix(relative(ROOT, output))}`);
  console.log(`build:extension: ${count} files, ${buffer.length} bytes, sha256 ${digest}`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    process.exitCode = main();
  } catch (error) {
    console.error(`extension: ${error.message}`);
    process.exitCode = 1;
  }
}
