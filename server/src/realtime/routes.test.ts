import { it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { WebSocket } from 'ws';

it('attaches the upgrade handler even when the initial database listener fails', async () => {
  process.env.DATABASE_URL ??= 'postgres://unused:unused@127.0.0.1:1/unused';
  process.env.JWT_SIGNING_KEY ??= 'synthetic-unit-signing-key-at-least-32-bytes';
  const { changeListener } = await import('./listener.js');
  const { attachRealtime, closeRealtime } = await import('./routes.js');
  const start = mock.method(changeListener, 'start', async () => { throw new Error('Synthetic LISTEN outage'); });
  const stop = mock.method(changeListener, 'stop', async () => {});
  const server = createServer((_req, res) => { res.writeHead(404); res.end(); });
  try {
    await attachRealtime(server);
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const status = await new Promise<number>((resolve, reject) => {
      const ws = new WebSocket('ws://127.0.0.1:' + (server.address() as { port: number }).port + '/realtime');
      ws.on('unexpected-response', (_req, response) => { response.resume(); resolve(response.statusCode!); });
      ws.on('error', reject);
    });
    assert.equal(status, 401, 'Upgrade reached token validation, not Express 404');
  } finally {
    closeRealtime();
    await new Promise<void>(resolve => server.close(() => resolve()));
    start.mock.restore(); stop.mock.restore();
    const db = await import('../db.js');
    await db.pool.end(); if (db.adminPool !== db.pool) await db.adminPool.end();
  }
});
