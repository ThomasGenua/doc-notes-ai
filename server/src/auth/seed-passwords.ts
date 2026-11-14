import { randomBytes } from 'node:crypto';

/**
 * Passwords (and addresses) for the accounts a seed script creates.
 *
 * They come from the environment and never from the repository: a password
 * written in a script is in every clone, and stays in the history after the
 * line is deleted. A missing or short one stops the script before it writes
 * anything, so an account is never created with a password someone else knows.
 */
export const SEEDED_PASSWORD_MIN_LENGTH = 12;

export function passwordFromEnvironment(name: string, env: NodeJS.ProcessEnv = process.env): string {
  const value = env[name] ?? '';
  if (value.length < SEEDED_PASSWORD_MIN_LENGTH) {
    throw new Error(
      `Set ${name} to a password of at least ${SEEDED_PASSWORD_MIN_LENGTH} characters. Seeded passwords are not kept in the repository.`,
    );
  }
  return value;
}

/** A seeded account's email address, required from the environment. */
export function emailFromEnvironment(name: string, env: NodeJS.ProcessEnv = process.env): string {
  const value = (env[name] ?? '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
    throw new Error(`Set ${name} to the email address of the account to seed.`);
  }
  return value;
}

/**
 * A demonstration account's password: the one supplied, or a new random one
 * for the script to print once. There is no default to guess.
 */
export function demoPassword(name: string, env: NodeJS.ProcessEnv = process.env): string {
  return env[name] ? passwordFromEnvironment(name, env) : randomBytes(18).toString('base64url');
}
