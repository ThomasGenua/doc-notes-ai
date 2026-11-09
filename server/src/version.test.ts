import { it } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import type { AddressInfo } from 'node:net';
import { publicRevision, versionRoutes } from './version.js';
it('publishes only a validated commit identity, never raw build metadata', async () => {
  for (const value of [null, undefined, 'private branch', 'a'.repeat(40) + '\n', { commit: 'private' }]) assert.equal(publicRevision(value), null);
  const app = express(); versionRoutes(app, () => 'b'.repeat(40));
  const server = app.listen(0, '127.0.0.1'); await new Promise<void>(resolve => server.once('listening', resolve));
  try {
    const response = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/version`);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await response.json(), { schemaVersion: 1, revision: 'b'.repeat(40) });
  } finally { await new Promise<void>(resolve => server.close(() => resolve())); }
});
