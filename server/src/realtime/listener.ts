import { EventEmitter } from 'node:events';
import pg from 'pg';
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

  async start(): Promise<void> {
    await this.connect();
  }

  private async connect(): Promise<void> {
    const client = new pg.Client({ connectionString: config.DATABASE_URL });

    client.on('notification', (msg) => {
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
    });

    client.on('error', (err) => {
      console.error('[realtime] LISTEN connection error, reconnecting', err);
      this.reconnect();
    });

    client.on('end', () => {
      this.reconnect();
    });

    await client.connect();
    await client.query('LISTEN app_changes');
    this.client = client;
    this.reconnectDelayMs = 1000;
    console.info('[realtime] listening for app_changes');
  }

  private reconnect(): void {
    if (!this.client) return;
    this.client.removeAllListeners();
    this.client = null;
    setTimeout(() => {
      this.connect().catch((err) => {
        console.error('[realtime] reconnect failed, retrying', err);
        this.reconnectDelayMs = Math.min(this.reconnectDelayMs * 2, 30_000);
      });
    }, this.reconnectDelayMs);
  }

  async stop(): Promise<void> {
    await this.client?.end();
    this.client = null;
  }
}

export const changeListener = new ChangeListener();
