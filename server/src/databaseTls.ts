import type { ConnectionOptions } from 'node:tls';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/** Shared PostgreSQL TLS options for runtime and operational scripts. */
export function databaseTls(): ConnectionOptions | undefined {
  if (process.env.DATABASE_SSL !== 'true') return undefined;

  const caFile = process.env.DATABASE_SSL_CA_FILE?.trim();
  let ca: string | undefined;
  if (caFile) {
    const resolved = resolve(process.cwd(), caFile);
    if (!existsSync(resolved)) {
      throw new Error(
        `DATABASE_SSL_CA_FILE is set to "${caFile}" but that file is missing at ${resolved}. ` +
          `Copy your Postgres CA PEM there (server/certs/ is gitignored), or clear DATABASE_SSL_CA_FILE ` +
          `if the database certificate is already trusted by the system.`,
      );
    }
    ca = readFileSync(resolved, 'utf8');
  }

  const servername = process.env.DATABASE_SSL_SERVER_NAME?.trim();
  return {
    rejectUnauthorized: process.env.DATABASE_SSL_REJECT_UNAUTHORIZED !== 'false',
    ...(ca ? { ca } : {}),
    ...(servername ? { servername } : {}),
  };
}
