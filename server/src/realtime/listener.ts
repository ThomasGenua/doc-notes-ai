import { EventEmitter } from 'node:events';
import pg from 'pg';
import { databaseTls } from '../databaseTls.js';
import { config } from '../config.js';

export interface ChangeNotification {
  table: string;
  operation: 'INSERT' | 'UPDATE' | 'DELETE';
  id: string;
  physicianId: string | null;
}

/**
 * LISTEN requires a dedicated, long-lived connection — it cannot come from
 * the request-scoped pool in db.ts, which hands connections back after every
 * transaction. This client exists once for the process and reconnects on
 * drop, since a lost LISTEN connection otherwise fails silently: nothing
 * errors, notifications just stop arriving.
 */
class ChangeListener extends EventEmitter {
  private client: pg.Client | null = null;
  private reconnectDelayMs = 1000;
  private reconnecting = false;
  private stopped = true;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;

  /**
   * Held as a field so reconnect() can detach exactly this listener from the
   * dying connection while leaving an error sink attached.
   */
  private readonly onNotification = (msg: pg.Notification): void => {
    if (msg.channel !== 'app_changes' || !msg.payload) return;
    try {
      const parsed = JSON.parse(msg.payload);
      this.emit('change', {
        table: parsed.table,
        operation: parsed.operation,
        id: parsed.id,
        physicianId: parsed.physician_id ?? null,
      } satisfies ChangeNotification);
    } catch (err) {
      console.error('[realtime] malformed notification payload', err);
    }
  };

  async start(): Promise<void> {
    this.stopped = false;
    try { await this.connect(); }
    catch (error) { this.reconnect(); throw error; }
  }

  private async connect(): Promise<void> {
    if (this.stopped) return;
    const client = new pg.Client({ connectionString: config.DATABASE_URL, ssl: databaseTls(), connectionTimeoutMillis: 5000 });
    this.client = client;

    client.on('notification', this.onNotification);

    client.on('error', (err) => {
      console.error('[realtime] LISTEN connection error, reconnecting', err);
      this.reconnect();
    });

    client.on('end', () => {
      this.reconnect();
    });

    await client.connect();
    if (this.stopped) { await client.end(); return; }
    await client.query('LISTEN app_changes');
    this.reconnectDelayMs = 1000;
    console.info('[realtime] listening for app_changes');
  }

  private reconnect(): void {
    // Guard on a pending reconnect rather than on `this.client`. Both 'error'
    // and 'end' fire for a single dropped connection, and the old guard —
    // `if (!this.client) return` — meant the second one arrived after the first
    // had already nulled the field, so it returned silently. That was harmless
    // by luck rather than design; when the order came out the other way it
    // scheduled two reconnect chains against the same database.
    if (this.stopped || this.reconnecting) return;
    this.reconnecting = true;

    const dying = this.client;
    this.client = null;

    if (dying) {
      // Deliberately NOT removeAllListeners(). A dropped Postgres connection
      // frequently emits a second 'error' after the first — pg surfaces
      // "Connection terminated unexpectedly" for anything that was in flight —
      // and an 'error' event with no listener is not ignored by Node, it is
      // rethrown. Stripping every listener here is what turned a database
      // restart into a process crash.
      dying.removeListener('notification', this.onNotification);
      dying.on('error', (err) => {
        console.warn('[realtime] error from the replaced connection, ignoring', err.message);
      });
      // end() on an already-broken socket rejects; there is nothing to do
      // about it and it must not become an unhandled rejection.
      dying.end().catch(() => {});
    }

    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (this.stopped) return;
      this.connect()
        .then(() => {
          this.reconnecting = false;
        })
        .catch((err) => {
          console.error('[realtime] reconnect failed, retrying', err);
          this.reconnectDelayMs = Math.min(this.reconnectDelayMs * 2, 30_000);
          this.reconnecting = false;
          this.reconnect();
        });
    }, this.reconnectDelayMs);
    this.reconnectTimer.unref();
  }

  async stop(): Promise<void> {
    this.stopped = true;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    this.reconnecting = false;
    await this.client?.end();
    this.client = null;
  }
}

export const changeListener = new ChangeListener();
