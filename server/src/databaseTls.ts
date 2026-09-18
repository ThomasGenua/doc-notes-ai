import type { ConnectionOptions } from 'node:tls';

/** Shared PostgreSQL TLS options for runtime and operational scripts. */
export function databaseTls(): ConnectionOptions | undefined {
  if (process.env.DATABASE_SSL !== 'true') return undefined;
  return {
    rejectUnauthorized: process.env.DATABASE_SSL_REJECT_UNAUTHORIZED !== 'false',
  };
}
