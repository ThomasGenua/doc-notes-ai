const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { validateSegment, UUID } = require('./policy.cjs');
const TTL = 24 * 60 * 60 * 1000;
const QUOTA = 256 * 1024 * 1024;

/** Only encrypted envelopes reach disk. OS-protected master key; per-user AAD. */
class RecoveryVault {
  constructor(directory, keyStore, now = Date.now) {
    this.directory = directory;
    this.keyStore = keyStore;
    this.now = now;
    this.queue = Promise.resolve();
  }
  serial(fn) {
    const run = this.queue.then(fn);
    this.queue = run.catch(() => {});
    return run;
  }
  async key() {
    if (this.keyBytes) return this.keyBytes;
    if (!await this.keyStore.available()) throw new Error('OS encryption is unavailable; recovery will not be stored');
    await fs.mkdir(this.directory, { recursive: true, mode: 0o700 });
    const keyPath = path.join(this.directory, 'key.enc');
    let candidate;
    try { candidate = Buffer.from(await this.keyStore.decrypt(await fs.readFile(keyPath)), 'base64'); }
    catch (error) {
      if (error.code !== 'ENOENT') throw new Error('Recovery key could not be unlocked');
      candidate = crypto.randomBytes(32);
      await fs.writeFile(keyPath, await this.keyStore.encrypt(candidate.toString('base64')), { flag: 'wx', mode: 0o600 });
    }
    if (candidate.length !== 32) throw new Error('Invalid recovery key');
    this.keyBytes = candidate;
    return this.keyBytes;
  }
  account(userId) {
    if (!UUID.test(userId)) throw new Error('Authenticated account required');
    return path.join(this.directory, userId);
  }
  async decode(userId, id) {
    if (!UUID.test(id)) throw new Error('Invalid recovery identifier');
    const envelope = JSON.parse(await fs.readFile(path.join(this.account(userId), id + '.enc'), 'utf8'));
    const decipher = crypto.createDecipheriv('aes-256-gcm', await this.key(), Buffer.from(envelope.iv, 'base64'), { authTagLength: 16 });
    decipher.setAAD(Buffer.from(userId + ':' + id));
    decipher.setAuthTag(Buffer.from(envelope.tag, 'base64'));
    return JSON.parse(Buffer.concat([decipher.update(Buffer.from(envelope.body, 'base64')), decipher.final()]).toString('utf8'));
  }
  async entries(userId) {
    await this.key();
    const folder = this.account(userId);
    await fs.mkdir(folder, { recursive: true, mode: 0o700 });
    const result = [];
    let unreadable = false;
    for (const file of await fs.readdir(folder)) {
      if (file.endsWith('.enc.tmp') && UUID.test(file.slice(0, -8))) {
        if ((await fs.stat(path.join(folder, file))).mtimeMs + TTL <= this.now()) await fs.unlink(path.join(folder, file));
        continue;
      }
      if (!file.endsWith('.enc') || !UUID.test(file.slice(0, -4))) continue;
      const id = file.slice(0, -4);
      // Corruption is a visible error, never silently skipped as missing audio.
      let value;
      try { value = await this.decode(userId, id); }
      catch { unreadable = true; continue; }
      if (value.expiresAt <= this.now()) { await fs.unlink(path.join(folder, file)); continue; }
      result.push(value);
    }
    if (unreadable) throw new Error('Local recovery is unreadable; no partial recording list can be returned');
    return result.sort((a, b) => a.createdAt - b.createdAt || a.sequence - b.sequence);
  }
  purgeExpired() {
    return this.serial(async () => {
      await this.key();
      let failed = false;
      for (const folder of await fs.readdir(this.directory, { withFileTypes: true })) {
        if (folder.isDirectory() && UUID.test(folder.name)) {
          try { await this.entries(folder.name); } catch { failed = true; }
        }
      }
      if (failed) throw new Error('Some local recovery could not be maintained');
    });
  }
  put(userId, input) {
    return this.serial(async () => {
      validateSegment(input);
      if (input.ownerId !== userId) throw new Error('Recovery batch belongs to another authenticated account');
      const entries = await this.entries(userId);
      const digest = crypto.createHash('sha256').update(input.bytes).digest('hex');
      const old = entries.find(item => item.id === input.id);
      if (old) {
        if (old.digest !== digest || old.recordingId !== input.recordingId || old.patientId !== input.patientId ||
            old.visitId !== input.visitId || old.appointmentId !== input.appointmentId ||
            old.sequence !== input.sequence || old.durationSeconds !== input.durationSeconds) throw new Error('Recovery retry changed its identity or audio');
        return { id: old.id, expiresAt: old.expiresAt };
      }
      const siblings = entries.filter(item => item.recordingId === input.recordingId);
      if (!siblings.length && input.sequence !== 0) throw new Error('The start of this recording is missing or expired');
      if (siblings.some(item => item.patientId !== input.patientId || item.visitId !== input.visitId || item.appointmentId !== input.appointmentId || item.sequence === input.sequence)) {
        throw new Error('Recording identity or sequence changed');
      }
      if (entries.reduce((n, item) => n + item.size, 0) + input.bytes.byteLength > QUOTA) throw new Error('Local recovery storage is full; reconnect or resolve saved recordings');
      const value = { id: input.id, recordingId: input.recordingId, patientId: input.patientId, sequence: input.sequence,
        visitId: input.visitId, appointmentId: input.appointmentId,
        durationSeconds: input.durationSeconds, size: input.bytes.byteLength, digest,
        createdAt: this.now(), expiresAt: siblings[0]?.expiresAt ?? this.now() + TTL, audio: Buffer.from(input.bytes).toString('base64') };
      const iv = crypto.randomBytes(12);
      const cipher = crypto.createCipheriv('aes-256-gcm', await this.key(), iv);
      cipher.setAAD(Buffer.from(userId + ':' + input.id));
      const body = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
      const envelope = JSON.stringify({ iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), body: body.toString('base64') });
      const target = path.join(this.account(userId), input.id + '.enc');
      const temporary = target + '.tmp';
      const handle = await fs.open(temporary, 'w', 0o600);
      try { await handle.writeFile(envelope); await handle.sync(); } finally { await handle.close(); }
      await fs.rename(temporary, target);
      return { id: value.id, expiresAt: value.expiresAt };
    });
  }
  list(userId) {
    return this.serial(async () => (await this.entries(userId)).map(({ audio, digest, ...metadata }) => metadata));
  }
  read(userId, id) {
    return this.serial(async () => {
      const value = (await this.entries(userId)).find(item => item.id === id);
      if (!value) throw new Error('Recovery segment is missing or expired');
      return { ...value, bytes: new Uint8Array(Buffer.from(value.audio, 'base64')), audio: undefined };
    });
  }
  remove(userId, id) {
    return this.serial(async () => {
      if (!UUID.test(id)) throw new Error('Invalid recovery identifier');
      await fs.rm(path.join(this.account(userId), id + '.enc'), { force: true });
    });
  }
}
module.exports = { RecoveryVault, TTL, QUOTA };
