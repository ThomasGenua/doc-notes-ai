import { createServer } from 'node:http';
import { buildApp } from './app.js';
import { config } from './config.js';
import { pool } from './db.js';
import { attachRealtime, closeRealtime } from './realtime/routes.js';
import { startScheduler } from './cron/scheduler.js';
import { startInstructionWorker } from './instructions/service.js';
import { assertCoverageMode } from './authz/coverage.js';

const app = buildApp();

// Express does not own the HTTP server the way Fastify did, which is what makes
// the WebSocket upgrade explicit here: `ws` needs the raw server to handle the
// Upgrade request, and @fastify/websocket used to do this wiring internally.
const server = createServer(app);

// Realtime is attached without blocking startup, and its failure must not take
// the API down with it. attachRealtime() is async and was called bare here, so
// a rejected promise became an unhandled rejection — which Node terminates the
// process for. Stopping Postgres under a running server reproduced it exactly:
// the REST API, which would have recovered on its own through the pool, died
// along with the LISTEN connection.
//
// Charts loading matters more than live notifications. If this never connects,
// the app still serves; clients simply stop receiving pushes.
attachRealtime(server).catch((err) => {
  console.error('[realtime] failed to attach; the API continues without it', err);
});

server.on('error', (err) => {
  console.error('[server] failed to start', err);
  process.exit(1);
});

// Solo tenancy is inert: a chart coverage grant in the table while the mode is
// solo-clinician is a deployment that believes a second clinician has access
// this process will not honour. Refuse to start rather than let that be found
// at a chart. In team-coverage the check is a no-op.
assertCoverageMode()
  .then(() => {
    server.listen(config.PORT, '0.0.0.0', () => {
      console.log(`[server] listening on 0.0.0.0:${config.PORT}`);
    });
  })
  .catch((err) => {
    console.error('[tenancy] refusing to start:', err instanceof Error ? err.message : err);
    process.exit(1);
  });

// Scheduled maintenance — the encounter-audio retention purge, and warnings for
// the jobs this process cannot run. Started after listen() so a scheduler fault
// cannot stop the API from serving; its timers are unref'd, so it never holds
// the process open on its own.
const stopScheduler = startScheduler();
const stopInstructionWorker = startInstructionWorker();

let shuttingDown = false;

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.on(signal, () => {
    // A second Ctrl-C should not start a parallel teardown and race the first.
    if (shuttingDown) return;
    shuttingDown = true;

    void (async () => {
      console.log(`[server] ${signal} received, draining`);

      // Order matters. Close the listener so in-flight requests finish before
      // the pool goes away; killing the pool first fails them mid-transaction,
      // which on this API means a half-written clinical record. Sockets are
      // closed first because an open WebSocket keeps the server handle alive
      // and server.close() would otherwise wait for it indefinitely.
      // Before the pool closes: a tick that started a job would otherwise run
      // its queries against a pool being torn down.
      stopScheduler();
      await stopInstructionWorker();
      closeRealtime();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await pool.end();
      process.exit(0);
    })();
  });
}
