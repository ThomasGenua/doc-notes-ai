import { EventEmitter } from 'node:events';

/**
 * Says that someone's access has just ended — signed out everywhere, password
 * changed or reset, suspended, account closed — to the parts of this process
 * that still hold something open for them. Today that is the live-update
 * connections (realtime/routes.ts), which are checked when they open and would
 * otherwise go on delivering appointments to a signed-out device.
 *
 * An event rather than a call, because realtime already imports the auth
 * modules and calling back into it would make a cycle.
 */
const bus = new EventEmitter();

export function announceAccessEnded(userId: string): void {
  bus.emit('ended', userId);
}

export function onAccessEnded(listener: (userId: string) => void): void {
  bus.on('ended', listener);
}
