import type { ConnectionOptions } from 'node:tls';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/** Shared PostgreSQL TLS options for runtime and operational scripts. */
export function databaseTls(): ConnectionOptions | undefined {
  if (process.env.DATABASE_SSL !== 'true') return undefined;
  const caFile = process.env.DATABASE_SSL_CA_FILE?.trim();
  return {
    rejectUnauthorized: process.env.DATABASE_SSL_REJECT_UNAUTHORIZED !== 'false',
    ...(caFile ? { ca: readFileSync(resolve(process.cwd(), caFile), 'utf8') } : {}),
    ...(process.env.DATABASE_SSL_SERVER_NAME?.trim()
      ? { servername: process.env.DATABASE_SSL_SERVER_NAME.trim() }
      : {}),
  };
}
