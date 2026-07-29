import { buildApp } from './app.js';
import { config } from './config.js';
import { pool } from './db.js';

const app = await buildApp();

try {
  await app.listen({ port: config.PORT, host: '0.0.0.0' });
} catch (err) {
  app.log.error(err, 'failed to start');
  process.exit(1);
}

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.on(signal, () => {
    void (async () => {
      app.log.info(`${signal} received, draining`);
      // Close the HTTP server first so in-flight requests finish before the
      // pool goes away; killing the pool first fails them mid-transaction.
      await app.close();
      await pool.end();
      process.exit(0);
    })();
  });
}
