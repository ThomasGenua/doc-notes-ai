import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildZip, readZip } from './zip.js';

describe('store-only zip', () => {
  it('round-trips members with their names and bytes', () => {
    const entries = [
      { name: 'packet.pdf', data: Buffer.from('%PDF-1.7 fake') },
      { name: 'attachments/01-scan é.pdf', data: Buffer.alloc(70_000, 7) },
      { name: 'manifest.json', data: Buffer.from('{"ok":true}') },
    ];
    const archive = buildZip(entries);
    const back = readZip(archive);
    assert.deepEqual(back.map((e) => e.name), entries.map((e) => e.name));
    assert.ok(back.every((e, i) => e.data.equals(entries[i]!.data)));
  });

  it('is a zip that the system unzip accepts, not only its own reader', () => {
    // A container only readable by the code that wrote it is a serialization
    // format, not a packet a clinic can open. Skipped where unzip is absent.
    let unzip = true;
    try { execFileSync('unzip', ['-v'], { stdio: 'ignore' }); } catch { unzip = false; }
    if (!unzip) return;
    const dir = mkdtempSync(join(tmpdir(), 'packet-zip-'));
    try {
      const archive = buildZip([{ name: 'a/b.txt', data: Buffer.from('hello') }, { name: 'c.bin', data: Buffer.from([0, 255, 1]) }]);
      const path = join(dir, 'p.zip');
      writeFileSync(path, archive);
      const listing = execFileSync('unzip', ['-t', path], { encoding: 'utf8' });
      assert.match(listing, /a\/b\.txt\s+OK/);
      assert.match(listing, /c\.bin\s+OK/);
      assert.match(listing, /No errors detected/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('refuses names that would escape or collide', () => {
    assert.throws(() => buildZip([{ name: '../x', data: Buffer.alloc(1) }]));
    assert.throws(() => buildZip([{ name: '/x', data: Buffer.alloc(1) }]));
    assert.throws(() => buildZip([{ name: 'x', data: Buffer.alloc(1) }, { name: 'x', data: Buffer.alloc(1) }]));
  });

  it('notices a corrupted member on read', () => {
    const archive = buildZip([{ name: 'x.txt', data: Buffer.from('abcdef') }]);
    archive[30 + 5] = 0x21; // inside the data of the first member
    assert.throws(() => readZip(archive), /corrupt/);
  });
});
