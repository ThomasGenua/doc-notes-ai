/**
 * Encrypted, bounded offline audio for the phone capture client.
 *
 * The queue is intentionally a separate module: the reconnect state machine is
 * hard to test in jsdom, while encryption, ordering and the storage bound are
 * pure enough to pin down. Production uses IndexedDB; tests inject a memory
 * store so the encryption path is exercised without a browser.
 *
 * No patient identifier belongs in a key, filename or record. A queued record
 * carries only the encounter id, chunk index, duration and the ciphertext
 * envelope. The AES key is derived from the pairing secret at unlock time and
 * is never persisted. A chunk leaves the queue only once it has been uploaded;
 * the last handoff of a pairing then drops the key and whatever is stored.
 */

export const OFFLINE_LIMITS = {
  maxDurationMs: 30 * 60 * 1000,
  maxBytes: 200 * 1024 * 1024,
  warningAt: 0.8,
} as const;

export interface QueueRecord {
  encounterId: string;
  chunkIndex: number;
  durationMs: number;
  byteLength: number;
  iv: Uint8Array;
  ciphertext: ArrayBuffer;
}

export interface QueueStore {
  put(record: QueueRecord): Promise<void>;
  list(encounterId: string): Promise<QueueRecord[]>;
  remove(encounterId: string, chunkIndex: number): Promise<void>;
  /** Chunks held for any encounter. */
  count(): Promise<number>;
  clear(): Promise<void>;
}

export interface QueueUsage {
  durationMs: number;
  byteLength: number;
  chunkCount: number;
  warning: boolean;
}

export interface QueuedPcm {
  chunkIndex: number;
  durationMs: number;
  pcm: Int16Array;
}

export type EnqueueResult =
  | { accepted: true; usage: QueueUsage }
  | { accepted: false; reason: 'duration' | 'size'; usage: QueueUsage };

const DRAIN_PASSES = 10;
const DB_NAME = 'gptdoc-companion-offline';
const STORE_NAME = 'chunks';
const KEY_SALT = 'gptdoc-companion-queue-v1';

/** IndexedDB store used by the browser. Created lazily so importing the module
 * never touches a storage API that a test or an unsupported browser lacks. */
export function indexedDbQueueStore(): QueueStore {
  let opening: Promise<IDBDatabase> | null = null;
  const db = () => {
    if (opening) return opening;
    opening = new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, 1);
      request.onupgradeneeded = () => {
        const database = request.result;
        if (!database.objectStoreNames.contains(STORE_NAME)) {
          const store = database.createObjectStore(STORE_NAME, { keyPath: ['encounterId', 'chunkIndex'] });
          store.createIndex('encounterId', 'encounterId', { unique: false });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error ?? new Error('Offline queue storage is unavailable.'));
    });
    return opening;
  };
  const transaction = async <T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> => {
    const database = await db();
    return new Promise<T>((resolve, reject) => {
      const tx = database.transaction(STORE_NAME, mode);
      const request = run(tx.objectStore(STORE_NAME));
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error ?? new Error('Offline queue storage failed.'));
    });
  };
  return {
    async put(record) { await transaction('readwrite', store => store.put(record)); },
    async list(encounterId) {
      const database = await db();
      return new Promise<QueueRecord[]>((resolve, reject) => {
        const tx = database.transaction(STORE_NAME, 'readonly');
        const request = tx.objectStore(STORE_NAME).index('encounterId').getAll(encounterId);
        request.onsuccess = () => resolve((request.result as QueueRecord[]).sort((a, b) => a.chunkIndex - b.chunkIndex));
        request.onerror = () => reject(request.error ?? new Error('Offline queue storage failed.'));
      });
    },
    async remove(encounterId, chunkIndex) { await transaction('readwrite', store => store.delete([encounterId, chunkIndex])); },
    async count() { return transaction('readonly', store => store.count()); },
    async clear() { await transaction('readwrite', store => store.clear()); },
  };
}

export function boundReason(durationMs: number, byteLength: number): 'duration' | 'size' | null {
  if (durationMs > OFFLINE_LIMITS.maxDurationMs) return 'duration';
  if (byteLength > OFFLINE_LIMITS.maxBytes) return 'size';
  return null;
}

function withWarning(usage: Omit<QueueUsage, 'warning'>): QueueUsage {
  return {
    ...usage,
    warning: usage.durationMs >= OFFLINE_LIMITS.maxDurationMs * OFFLINE_LIMITS.warningAt ||
      usage.byteLength >= OFFLINE_LIMITS.maxBytes * OFFLINE_LIMITS.warningAt,
  };
}

async function deriveKey(secret: string): Promise<CryptoKey> {
  if (!secret) throw new Error('The pairing secret is required to encrypt offline audio.');
  if (!globalThis.crypto?.subtle) throw new Error('This browser cannot encrypt offline audio.');
  const material = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: new TextEncoder().encode(KEY_SALT), info: new TextEncoder().encode('aes-256-gcm') },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

export class CompanionOfflineQueue {
  private key: CryptoKey | null = null;

  constructor(private readonly store: QueueStore = indexedDbQueueStore()) {}

  /** Derives the session key and discards the secret itself. */
  async unlock(pairingSecret: string): Promise<void> {
    this.key = await deriveKey(pairingSecret);
  }

  get ready(): boolean {
    return this.key !== null;
  }

  async usage(encounterId: string): Promise<QueueUsage> {
    const records = await this.store.list(encounterId);
    return withWarning({
      durationMs: records.reduce((total, record) => total + record.durationMs, 0),
      byteLength: records.reduce((total, record) => total + record.byteLength, 0),
      chunkCount: records.length,
    });
  }

  async enqueue(encounterId: string, chunkIndex: number, durationMs: number, pcm: Int16Array): Promise<EnqueueResult> {
    if (!this.key) throw new Error('Unlock the offline queue with the pairing secret before buffering audio.');
    if (!encounterId) throw new Error('An encounter id is required for offline audio.');
    if (!Number.isInteger(chunkIndex) || chunkIndex < 0) throw new Error('A non-negative chunk index is required.');
    if (!Number.isFinite(durationMs) || durationMs <= 0) throw new Error('A positive chunk duration is required.');
    if (!pcm.length) throw new Error('An empty audio chunk cannot be buffered.');

    const current = await this.usage(encounterId);
    const next = {
      durationMs: current.durationMs + durationMs,
      byteLength: current.byteLength + pcm.byteLength,
      chunkCount: current.chunkCount + 1,
    };
    const refusal = boundReason(next.durationMs, next.byteLength);
    if (refusal) return { accepted: false, reason: refusal, usage: withWarning(next) };

    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv as unknown as BufferSource }, this.key, pcm.slice().buffer);
    await this.store.put({
      encounterId,
      chunkIndex,
      durationMs: Math.round(durationMs),
      byteLength: pcm.byteLength,
      iv,
      ciphertext,
    });
    return { accepted: true, usage: withWarning(next) };
  }

  /** Decrypts and returns chunks in recording order. */
  async pending(encounterId: string): Promise<QueuedPcm[]> {
    if (!this.key) throw new Error('Unlock the offline queue before reading buffered audio.');
    const records = await this.store.list(encounterId);
    const out: QueuedPcm[] = [];
    for (const record of records) {
      const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: record.iv as unknown as BufferSource }, this.key, record.ciphertext);
      out.push({ chunkIndex: record.chunkIndex, durationMs: record.durationMs, pcm: new Int16Array(plain) });
    }
    return out;
  }

  /**
   * Uploads in order and removes each chunk only after its upload resolved.
   *
   * Looks again when it reaches the end: the microphone may still be filling
   * the queue while it is being sent. Bounded, so that a slow connection hands
   * over what there is rather than chasing the recording for the whole visit;
   * anything left stays queued for the next time.
   */
  async drain(encounterId: string, upload: (chunk: QueuedPcm) => Promise<void>): Promise<number> {
    let sent = 0;
    for (let pass = 0; pass < DRAIN_PASSES; pass += 1) {
      const chunks = await this.pending(encounterId);
      if (!chunks.length) break;
      for (const chunk of chunks) {
        await upload(chunk);
        await this.store.remove(encounterId, chunk.chunkIndex);
        sent += 1;
      }
    }
    return sent;
  }

  /**
   * Deletes what an earlier pairing left behind, and says how many chunks that
   * was. Its key went with the page it was in, so none of it can be read — and
   * a single unreadable chunk made every later handoff of the same visit fail,
   * because they are read together. Does nothing once this queue has a key.
   */
  async discardAbandoned(): Promise<number> {
    if (this.key) return 0;
    const abandoned = await this.store.count();
    if (abandoned) await this.store.clear();
    return abandoned;
  }

  /** The end of a pairing: the key is dropped and the encrypted queue removed. */
  async wipe(): Promise<void> {
    this.key = null;
    await this.store.clear();
  }
}

