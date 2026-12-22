import { after, before, describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { connect } from 'node:net';
import { SignJWT } from 'jose';
import { WebSocket } from 'ws';

process.env.DATABASE_URL ??= 'postgresql://synthetic@127.0.0.1:1/unused';
process.env.JWT_SIGNING_KEY ??= 'synthetic-realtime-unit-test-key';

/**
 * The live-update connection, without a database.
 *
 * An upgrade request does not pass through Express, so nothing catches what
 * throws while handling one: a request line of `//`, sent by anyone, stopped
 * the API. So did a malformed frame from any signed-in browser. These send
 * both and then ask whether the server is still there.
 */
describe('the live-update connection', () => {
  let server: Server;
  let port = 0;
  let realtime: typeof import('./routes.js');
  let tokens: typeof import('../auth/tokens.js');
  let db: typeof import('../db.js');
  let ended: typeof import('../auth/access-ended.js');
  let listener: typeof import('./listener.js');
  /** What the account check reads. Each test sets the account it needs. */
  let account: Record<string, unknown> | undefined;
  const ACTIVE = { is_active: true, platform_role: 'doctor', professional_verification_status: 'verified', sessions_ended_at: null };

  before(async () => {
    listener = await import('./listener.js');
    realtime = await import('./routes.js');
    tokens = await import('../auth/tokens.js');
    db = await import('../db.js');
    ended = await import('../auth/access-ended.js');
    mock.method(listener.changeListener, 'start', async () => { throw new Error('Synthetic LISTEN outage'); });
    mock.method(listener.changeListener, 'stop', async () => {});
    mock.method(db.adminPool, 'query', (async () => ({ rows: account ? [account] : [] })) as unknown as typeof db.adminPool.query);

    server = createServer((_req, res) => { res.writeHead(404); res.end(); });
    await realtime.attachRealtime(server);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    port = (server.address() as { port: number }).port;
  });

  after(async () => {
    realtime.closeRealtime();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    mock.restoreAll();
    await db.pool.end();
    if (db.adminPool !== db.pool) await db.adminPool.end();
  });

  const token = (userId = 'user-1') => tokens.issueAccessToken({ userId, email: `${userId}@test.local` });

  /** The status an upgrade is refused with. */
  const refusal = (path: string) => new Promise<number>((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}${path}`);
    ws.on('unexpected-response', (_req, response) => { response.resume(); resolve(response.statusCode!); });
    ws.on('open', () => { ws.close(); reject(new Error('the connection was accepted')); });
    ws.on('error', reject);
  });

  const open = async (accessToken: string) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/realtime?token=${encodeURIComponent(accessToken)}`);
    const closed = new Promise<number>((resolve) => ws.on('close', (code) => resolve(code)));
    ws.on('error', () => {});
    await new Promise<void>((resolve, reject) => { ws.on('open', () => resolve()); ws.on('close', () => reject(new Error('refused'))); });
    return { ws, closed };
  };

  const stillServing = async () => assert.equal((await fetch(`http://127.0.0.1:${port}/`)).status, 404);

  it('attaches the upgrade handler even when the initial database listener fails', async () => {
    assert.equal(await refusal('/realtime'), 401, 'Upgrade reached token validation, not Express 404');
    assert.equal(await refusal('/realtime?token=not-a-token'), 401);
  });

  it('survives an upgrade request whose address cannot be read', async () => {
    for (const path of ['//', '///', 'http://', '/realtime\\']) {
      await new Promise<void>((resolve) => {
        const raw = connect(port, '127.0.0.1', () => {
          raw.write(`GET ${path} HTTP/1.1\r\nHost: x\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n`);
        });
        raw.on('error', () => {});
        raw.on('close', () => resolve());
        raw.resume();
      });
    }
    await stillServing();
  });

  it('survives a client that hangs up in the middle of the handshake', async () => {
    account = ACTIVE;
    const accessToken = await token();
    await new Promise<void>((resolve) => {
      const raw = connect(port, '127.0.0.1', () => {
        raw.write(`GET /realtime?token=${accessToken} HTTP/1.1\r\nHost: x\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n`);
        raw.resetAndDestroy();
      });
      raw.on('error', () => {});
      raw.on('close', () => resolve());
    });
    await stillServing();
  });

  it('survives a malformed frame and an oversized message', async () => {
    account = ACTIVE;
    const malformed = await open(await token());
    // An unmasked client frame is a protocol error; the library reports it as
    // an 'error' event on the connection.
    (malformed.ws as unknown as { _socket: { write: (bytes: Buffer) => void } })._socket.write(Buffer.from([0x81, 0x02, 0x68, 0x69]));
    assert.equal(await malformed.closed, 1002);

    const oversized = await open(await token());
    oversized.ws.send('x'.repeat(64 * 1024));
    assert.equal(await oversized.closed, 1009);
    await stillServing();
  });

  it('ignores a message it cannot read, and says when a table is not offered', async () => {
    account = ACTIVE;
    const { ws, closed } = await open(await token());
    const replies: Array<Record<string, unknown>> = [];
    ws.on('message', (raw) => replies.push(JSON.parse(String(raw))));
    for (const message of ['not json', 'null', '[]', '{"type":"subscribe"}', '{"type":"subscribe","topic":{"a":1},"table":"appointments"}',
      '{"type":"subscribe","topic":"t","table":"appointments","events":"INSERT"}', '{"type":"subscribe","topic":"p","table":"constructor"}',
      '{"type":"subscribe","topic":"q","table":"patients"}']) ws.send(message);
    while (replies.length < 3) await new Promise((resolve) => setTimeout(resolve, 10));
    assert.deepEqual(replies.map((reply) => [reply.type, reply.topic]), [['subscribed', 't'], ['error', 'p'], ['error', 'q']]);
    ws.close();
    await closed;
  });

  it('refuses an account that may not sign in, and a token ended early', async () => {
    const accessToken = await token();
    const path = `/realtime?token=${encodeURIComponent(accessToken)}`;
    account = { ...ACTIVE, is_active: false };
    assert.equal(await refusal(path), 403);
    account = { ...ACTIVE, professional_verification_status: 'suspended' };
    assert.equal(await refusal(path), 403);
    account = undefined;
    assert.equal(await refusal(path), 403, 'the account was deleted');
    account = { ...ACTIVE, sessions_ended_at: new Date(Date.now() + 5_000) };
    assert.equal(await refusal(path), 401);
  });

  it('closes a connection that is already open when its access ends', async () => {
    account = ACTIVE;
    const theirs = await open(await token('leaving'));
    const other = await open(await token('staying'));
    ended.announceAccessEnded('leaving');
    assert.equal(await theirs.closed, realtime.ACCESS_ENDED_CLOSE_CODE);
    assert.equal(other.ws.readyState, WebSocket.OPEN);
    other.ws.close();
    await other.closed;
  });

  it('lasts no longer than the token it was opened with', async () => {
    account = ACTIVE;
    const brief = await new SignJWT({ email: 'brief@test.local', role: 'authenticated' })
      .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .setSubject('brief').setIssuer('gptdoc-api').setAudience('gptdoc-app')
      .setIssuedAt().setExpirationTime('2s')
      .sign(new TextEncoder().encode(process.env.JWT_SIGNING_KEY!));
    const { closed } = await open(brief);
    assert.equal(await closed, realtime.ACCESS_ENDED_CLOSE_CODE);
  });
});
