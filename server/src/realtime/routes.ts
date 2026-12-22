import type { Server as HttpServer } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocketServer, type WebSocket } from 'ws';
import { onAccessEnded } from '../auth/access-ended.js';
import { accountRefusal } from '../auth/account-state.js';
import { verifyAccessToken, type AccessTokenClaims } from '../auth/tokens.js';
import { withActor, type Actor } from '../db.js';
import { ParamBuilder } from '../authz/scopes.js';
import { scopeFor } from '../authz/policies.js';
import { quoteIdent } from '../data/filters.js';
import { changeListener, type ChangeNotification } from './listener.js';

/**
 * Replaces previous hosted database platform Realtime for exactly what the frontend uses: two
 * postgres_changes subscriptions (NotificationCenter, DailyScheduleView) and
 * one presence channel (NotePresenceIndicator). Not a general realtime
 * server — see the migration this depends on for why the table list is fixed
 * rather than dynamic.
 *
 * Presence is in-memory and per-process. A single instance is the deployment
 * this was built for; fanning out across multiple instances would need a
 * shared layer (Redis pub/sub, Postgres LISTEN/NOTIFY for presence events
 * too) that does not exist here. Restarting the process drops all presence
 * state, which is fine — presence is inherently ephemeral and clients
 * re-track on reconnect.
 */
const ALLOWED_TABLES: Record<string, { events: Array<'INSERT' | 'UPDATE' | 'DELETE'> }> = {
  clinical_alerts: { events: ['INSERT'] },
  tasks: { events: ['INSERT'] },
  appointments: { events: ['INSERT', 'UPDATE', 'DELETE'] },
};

/**
 * A message here is a subscription or a presence beat, a few hundred bytes.
 * The library's own default is 100 MB, buffered in memory per connection.
 */
const MAX_MESSAGE_BYTES = 16 * 1024;
/** Far above what one browser opens; stops a connection collecting topics without end. */
const MAX_TOPICS = 100;
const MAX_TOPIC_LENGTH = 200;

/**
 * Sent as the close code when the access token behind a connection has expired
 * or been ended. The browser renews its session and connects again, or finds
 * out there that it is signed out (src/lib/api/client.ts).
 */
export const ACCESS_ENDED_CLOSE_CODE = 4001;

/**
 * How often each connection is pinged. Proxies drop a WebSocket that says
 * nothing for a minute or so, and a laptop that was shut never says goodbye;
 * one ping interval without an answer and the connection is dropped here too.
 */
const HEARTBEAT_MS = 30_000;

interface Subscription {
  topic: string;
  table: string;
  events: Set<string>;
  /** When given, only rows of this clinician. It narrows what is asked for and never widens it. */
  physicianId: string | null;
}

interface Connection {
  socket: WebSocket;
  actor: Actor;
  subscriptions: Map<string, Subscription>;
  presenceTopics: Set<string>;
  /** Closes the connection when the token it was opened with runs out. */
  expiry: NodeJS.Timeout;
  /** Answered the last ping. */
  alive: boolean;
}

const connections = new Set<Connection>();
/** topic -> presenceKey -> tracked state */
const presence = new Map<string, Map<string, unknown>>();

let listening = false;
let wss: WebSocketServer | null = null;
let heartbeat: NodeJS.Timeout | null = null;

/**
 * Attaches the realtime WebSocket endpoint to the HTTP server.
 *
 * Under Fastify this was a route with `{ websocket: true }` and the framework
 * owned the upgrade. Express does not, so the upgrade is handled directly:
 * `noServer` mode plus an explicit `upgrade` listener, which is also what lets
 * the token be checked BEFORE the handshake completes rather than after.
 *
 * That ordering is the security-relevant part. Rejecting during the upgrade
 * means an unauthenticated client never becomes a live socket at all; accepting
 * and then closing with a code would briefly admit it, and any message racing
 * the close would arrive on a connection with no actor.
 *
 * Nothing in here may throw. An upgrade does not pass through Express, so there
 * is no error middleware behind it: an exception in this listener, or an
 * 'error' event on a socket nobody listens to, ends the whole process — and
 * anyone on the internet can send an upgrade request.
 */
export async function attachRealtime(server: HttpServer): Promise<void> {
  if (!listening) {
    listening = true;
    changeListener.on('change', (n: ChangeNotification) => {
      void relay(n).catch((err) => console.error('[realtime] relay failed', err));
    });
    // Register the HTTP upgrade even if Postgres is temporarily unavailable.
    // The listener retries independently; otherwise a single startup failure
    // left this running API without any upgrade handler until restart.
    void changeListener.start().catch((err) => console.error('[realtime] listener unavailable; retrying', err));
    // Checked when a connection opens and then not again, so signing out
    // everywhere or suspending an account has to reach the ones already open.
    onAccessEnded(closeConnectionsOf);
  }

  const upgrades = new WebSocketServer({ noServer: true, maxPayload: MAX_MESSAGE_BYTES });
  wss = upgrades;

  heartbeat ??= setInterval(dropSilentConnections, HEARTBEAT_MS);
  heartbeat.unref();

  server.on('upgrade', (request, socket, head) => {
    // A client that hangs up mid-handshake raises 'error' here, and until the
    // library takes the socket over nothing else is listening for it.
    const hungUp = () => socket.destroy();
    socket.on('error', hungUp);

    const token = realtimeToken(request.url);
    if (token === 'other_path') {
      socket.destroy();
      return;
    }
    if (token === null) {
      refuseUpgrade(socket, '401 Unauthorized');
      return;
    }

    void admit(token).then(
      (admitted) => {
        if (typeof admitted === 'string') {
          refuseUpgrade(socket, admitted);
          return;
        }
        socket.removeListener('error', hungUp);
        upgrades.handleUpgrade(request, socket, head, (ws) => register(ws, admitted));
      },
      (err) => {
        // The account could not be read. Not a 401: the browser would take
        // that as signed out, and the session is probably fine.
        console.error('[realtime] could not check the account behind a connection', err);
        refuseUpgrade(socket, '503 Service Unavailable');
      },
    ).catch((err) => {
      console.error('[realtime] upgrade failed', err);
      socket.destroy();
    });
  });
}

/** The token in an upgrade request, null when it has none, or `other_path` when it is not for us. */
function realtimeToken(requestUrl: string | undefined): string | null | 'other_path' {
  let url: URL;
  try {
    // `request.url` is path-relative; the base is irrelevant and never used.
    // It is also whatever the client typed: `//` is a request line Node
    // accepts and an address this constructor throws on.
    url = new URL(requestUrl ?? '', 'http://localhost');
  } catch {
    return 'other_path';
  }
  return url.pathname === '/realtime' ? url.searchParams.get('token') : 'other_path';
}

/** Whose connection this may become, or the status line that refuses it. The same two checks as `authenticate`. */
async function admit(token: string): Promise<AccessTokenClaims | '401 Unauthorized' | '403 Forbidden'> {
  let claims: AccessTokenClaims;
  try {
    claims = await verifyAccessToken(token);
  } catch {
    return '401 Unauthorized';
  }
  const refusal = await accountRefusal(claims);
  if (refusal) return refusal.status === 403 ? '403 Forbidden' : '401 Unauthorized';
  return claims;
}

function refuseUpgrade(socket: Duplex, status: string): void {
  // end() rather than write() then destroy(), which can drop the reply; and
  // destroyed once it is sent, so a client that never closes its own side
  // cannot hold the connection open.
  socket.once('finish', () => socket.destroy());
  socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
}

function register(socket: WebSocket, claims: AccessTokenClaims): void {
  const conn: Connection = {
    socket,
    actor: { userId: claims.sub, email: claims.email },
    subscriptions: new Map(),
    presenceTopics: new Set(),
    // A connection is worth what its token is worth. Without this one opened
    // on Monday was still delivering appointments on Friday.
    expiry: setTimeout(
      () => socket.close(ACCESS_ENDED_CLOSE_CODE, 'access expired'),
      Math.max(0, (claims.exp ?? 0) * 1000 - Date.now()),
    ),
    alive: true,
  };
  conn.expiry.unref();
  connections.add(conn);

  // A malformed or oversized frame, or the network going away. The library
  // closes the connection itself; this is here because without a listener the
  // event ends the process.
  socket.on('error', (err) => console.warn('[realtime] connection error', err.message));

  socket.on('pong', () => {
    conn.alive = true;
  });

  socket.on('message', (raw: Buffer) => {
    let msg: any;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return;
    }
    handleMessage(conn, msg).catch((err) => console.error('[realtime] message handling error', err));
  });

  socket.on('close', () => {
    clearTimeout(conn.expiry);
    connections.delete(conn);
    for (const topic of conn.presenceTopics) removePresence(topic, conn.actor.userId, conn);
  });
}

/** Ends the live connections of someone whose access has just ended. */
function closeConnectionsOf(userId: string): void {
  for (const conn of connections) {
    if (conn.actor.userId === userId) conn.socket.close(ACCESS_ENDED_CLOSE_CODE, 'access ended');
  }
}

function dropSilentConnections(): void {
  for (const conn of connections) {
    if (!conn.alive) {
      conn.socket.terminate();
      continue;
    }
    conn.alive = false;
    if (conn.socket.readyState === conn.socket.OPEN) conn.socket.ping();
  }
}

/**
 * Closes every live socket so the HTTP server can stop. An open WebSocket keeps
 * the server handle alive and server.close() would otherwise wait on it
 * indefinitely, turning a rolling deploy into a hang.
 */
export function closeRealtime(): void {
  if (heartbeat) clearInterval(heartbeat);
  heartbeat = null;
  for (const conn of connections) {
    clearTimeout(conn.expiry);
    try {
      conn.socket.close(1001, 'server shutting down');
    } catch {
      // Already-dead socket; nothing to do and it must not block shutdown.
    }
  }
  connections.clear();
  wss?.close();
  void changeListener.stop?.();
}

async function handleMessage(conn: Connection, msg: any): Promise<void> {
  switch (msg?.type) {
    case 'subscribe': {
      const { table, events, physicianId } = msg as { table?: unknown; events?: unknown; physicianId?: unknown };
      const topic = topicOf(msg);
      if (!topic) return;

      if (table) {
        const allowed = typeof table === 'string' && Object.hasOwn(ALLOWED_TABLES, table) ? ALLOWED_TABLES[table] : undefined;
        if (!allowed) {
          send(conn, { type: 'error', topic, error: `Realtime is not available for '${String(table)}'` });
          return;
        }
        if (!conn.subscriptions.has(topic) && conn.subscriptions.size >= MAX_TOPICS) {
          send(conn, { type: 'error', topic, error: 'Too many subscriptions on this connection' });
          return;
        }
        const requested = new Set((Array.isArray(events) && events.length ? events : allowed.events).filter((e) =>
          allowed.events.includes(e),
        ));
        conn.subscriptions.set(topic, {
          topic,
          table: table as string,
          events: requested,
          physicianId: typeof physicianId === 'string' ? physicianId : null,
        });
      }

      send(conn, { type: 'subscribed', topic });
      return;
    }

    case 'unsubscribe': {
      const topic = topicOf(msg);
      if (!topic) return;
      conn.subscriptions.delete(topic);
      if (conn.presenceTopics.has(topic)) {
        removePresence(topic, conn.actor.userId, conn);
        conn.presenceTopics.delete(topic);
      }
      return;
    }

    case 'track': {
      const topic = topicOf(msg);
      if (!topic || (!conn.presenceTopics.has(topic) && conn.presenceTopics.size >= MAX_TOPICS)) return;
      conn.presenceTopics.add(topic);
      setPresence(topic, conn.actor.userId, (msg as { state?: unknown }).state);
      return;
    }

    case 'untrack': {
      const topic = topicOf(msg);
      if (!topic) return;
      removePresence(topic, conn.actor.userId, conn);
      return;
    }

    default:
      return;
  }
}

/** A usable topic name, or null: the message is whatever the client sent. */
function topicOf(msg: any): string | null {
  const topic: unknown = msg?.topic;
  return typeof topic === 'string' && topic.length > 0 && topic.length <= MAX_TOPIC_LENGTH ? topic : null;
}

function wants(sub: Subscription, notification: ChangeNotification): boolean {
  return (
    sub.table === notification.table &&
    sub.events.has(notification.operation) &&
    (sub.physicianId === null || sub.physicianId === notification.physicianId)
  );
}

/**
 * Fired once per NOTIFY, checked against every connection's subscriptions.
 * Authorization is not "does this notification look like it belongs to this
 * connection" — it is a real re-evaluation of the same scope the REST /data
 * endpoint would apply, via a fresh withActor() call, so a push is authorized
 * exactly as a pull would be rather than by a parallel rule that could drift.
 *
 * One such call per person, not per open tab, and only for those whose
 * subscription the change can match: a schedule asks for its own clinician's
 * rows, so booking a visit no longer costs a transaction for everyone online.
 */
async function relay(notification: ChangeNotification): Promise<void> {
  const interested = new Map<string, Connection[]>();
  for (const conn of connections) {
    if (![...conn.subscriptions.values()].some((sub) => wants(sub, notification))) continue;
    const same = interested.get(conn.actor.userId);
    if (same) same.push(conn);
    else interested.set(conn.actor.userId, [conn]);
  }

  for (const [userId, theirs] of interested) {
    if (notification.operation === 'DELETE') {
      // The row is gone; nothing to re-fetch or authorize against, so only
      // relay to the connection whose own id matches — the one case where the
      // notification payload itself carries enough to check.
      if (notification.physicianId === userId) {
        for (const conn of theirs) broadcastToConnection(conn, notification, null);
      }
      continue;
    }

    try {
      const actor = theirs[0]!.actor;
      const p = new ParamBuilder();
      const scope = scopeFor(notification.table, 'select', 't', actor, p);
      const sql = `SELECT t.* FROM public.${quoteIdent(notification.table)} t
                    WHERE t.id = ${p.add(notification.id)} AND (${scope})`;

      const row = await withActor(actor, async (tx) => {
        const { rows } = await tx.query(sql, [...p.params]);
        return rows[0] ?? null;
      });

      if (row) for (const conn of theirs) broadcastToConnection(conn, notification, row);
    } catch (err) {
      // One person's lookup failing must not cost everyone after them the update.
      console.error('[realtime] could not relay a change', err);
    }
  }
}

function broadcastToConnection(
  conn: Connection,
  notification: ChangeNotification,
  row: Record<string, any> | null,
): void {
  for (const sub of conn.subscriptions.values()) {
    if (!wants(sub, notification)) continue;
    send(conn, {
      type: 'postgres_changes',
      topic: sub.topic,
      eventType: notification.operation,
      table: notification.table,
      new: notification.operation === 'DELETE' ? null : row,
      old: notification.operation === 'DELETE' ? { id: notification.id } : null,
    });
  }
}

function setPresence(topic: string, key: string, state: unknown): void {
  let topicMap = presence.get(topic);
  if (!topicMap) {
    topicMap = new Map();
    presence.set(topic, topicMap);
  }
  topicMap.set(key, state);
  syncPresence(topic);
}

function removePresence(topic: string, key: string, exclude?: Connection): void {
  const topicMap = presence.get(topic);
  if (!topicMap?.has(key)) return;

  // Another live connection under the same presence key (e.g. two tabs open
  // to the same note) should keep the key present until all of them leave.
  const stillPresent = [...connections].some(
    (c) => c !== exclude && c.actor.userId === key && c.presenceTopics.has(topic),
  );
  if (stillPresent) return;

  topicMap.delete(key);
  if (topicMap.size === 0) presence.delete(topic);
  syncPresence(topic);
}

function syncPresence(topic: string): void {
  const topicMap = presence.get(topic) ?? new Map();
  const state: Record<string, unknown[]> = {};
  for (const [key, value] of topicMap) state[key] = [value];

  for (const conn of connections) {
    if (conn.presenceTopics.has(topic)) {
      send(conn, { type: 'presence', topic, event: 'sync', state });
    }
  }
}

function send(conn: Connection, payload: unknown): void {
  if (conn.socket.readyState === conn.socket.OPEN) {
    conn.socket.send(JSON.stringify(payload));
  }
}
