import type { Server as HttpServer } from 'node:http';
import { WebSocketServer, type WebSocket } from 'ws';
import { verifyAccessToken } from '../auth/tokens.js';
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

interface Subscription {
  topic: string;
  table: string;
  events: Set<string>;
}

interface Connection {
  socket: WebSocket;
  actor: Actor;
  subscriptions: Map<string, Subscription>;
  presenceTopics: Set<string>;
}

const connections = new Set<Connection>();
/** topic -> presenceKey -> tracked state */
const presence = new Map<string, Map<string, unknown>>();

let listening = false;
let wss: WebSocketServer | null = null;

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
  }

  wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (request, socket, head) => {
    // `request.url` is path-relative; the base is irrelevant and never used.
    const url = new URL(request.url ?? '', 'http://localhost');
    if (url.pathname !== '/realtime') {
      socket.destroy();
      return;
    }

    const token = url.searchParams.get('token');
    if (!token) {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
      socket.destroy();
      return;
    }

    void verifyAccessToken(token)
      .then((claims) => {
        const actor: Actor = { userId: claims.sub, email: claims.email };
        wss!.handleUpgrade(request, socket, head, (ws) => {
          register(ws, actor);
        });
      })
      .catch(() => {
        socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
        socket.destroy();
      });
  });
}

function register(socket: WebSocket, actor: Actor): void {
  const conn: Connection = {
    socket,
    actor,
    subscriptions: new Map(),
    presenceTopics: new Set(),
  };
  connections.add(conn);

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
    connections.delete(conn);
    for (const topic of conn.presenceTopics) removePresence(topic, conn.actor.userId, conn);
  });
}

/**
 * Closes every live socket so the HTTP server can stop. An open WebSocket keeps
 * the server handle alive and server.close() would otherwise wait on it
 * indefinitely, turning a rolling deploy into a hang.
 */
export function closeRealtime(): void {
  for (const conn of connections) {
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
      const { topic, table, events } = msg as {
        topic?: string;
        table?: string;
        events?: string[];
      };
      if (!topic) return;

      if (table) {
        const allowed = ALLOWED_TABLES[table];
        if (!allowed) {
          send(conn, { type: 'error', topic, error: `Realtime is not available for '${table}'` });
          return;
        }
        const requested = new Set((events?.length ? events : allowed.events).filter((e) =>
          allowed.events.includes(e as any),
        ));
        conn.subscriptions.set(topic, { topic, table, events: requested });
      }

      send(conn, { type: 'subscribed', topic });
      return;
    }

    case 'unsubscribe': {
      const { topic } = msg as { topic?: string };
      if (!topic) return;
      conn.subscriptions.delete(topic);
      if (conn.presenceTopics.has(topic)) {
        removePresence(topic, conn.actor.userId, conn);
        conn.presenceTopics.delete(topic);
      }
      return;
    }

    case 'track': {
      const { topic, state } = msg as { topic?: string; state?: unknown };
      if (!topic) return;
      conn.presenceTopics.add(topic);
      setPresence(topic, conn.actor.userId, state);
      return;
    }

    case 'untrack': {
      const { topic } = msg as { topic?: string };
      if (!topic) return;
      removePresence(topic, conn.actor.userId, conn);
      return;
    }

    default:
      return;
  }
}

/**
 * Fired once per NOTIFY, checked against every connection's subscriptions.
 * Authorization is not "does this notification look like it belongs to this
 * connection" — it is a real re-evaluation of the same scope the REST /data
 * endpoint would apply, via a fresh withActor() call, so a push is authorized
 * exactly as a pull would be rather than by a parallel rule that could drift.
 */
async function relay(notification: ChangeNotification): Promise<void> {
  const interested = [...connections].filter((c) =>
    [...c.subscriptions.values()].some(
      (s) => s.table === notification.table && s.events.has(notification.operation),
    ),
  );
  if (interested.length === 0) return;

  for (const conn of interested) {
    const p = new ParamBuilder();
    const scope = scopeFor(notification.table, 'select', 't', conn.actor, p);

    if (notification.operation === 'DELETE') {
      // The row is gone; nothing to re-fetch or authorize against, so only
      // relay to the connection whose own id matches — the one case where the
      // notification payload itself carries enough to check.
      if (notification.physicianId === conn.actor.userId) {
        broadcastToConnection(conn, notification, null);
      }
      continue;
    }

    const sql = `SELECT t.* FROM public.${quoteIdent(notification.table)} t
                  WHERE t.id = ${p.add(notification.id)} AND (${scope})`;

    const row = await withActor(conn.actor, async (tx) => {
      const { rows } = await tx.query(sql, [...p.params]);
      return rows[0] ?? null;
    });

    if (row) broadcastToConnection(conn, notification, row);
  }
}

function broadcastToConnection(
  conn: Connection,
  notification: ChangeNotification,
  row: Record<string, any> | null,
): void {
  for (const sub of conn.subscriptions.values()) {
    if (sub.table !== notification.table || !sub.events.has(notification.operation)) continue;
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
