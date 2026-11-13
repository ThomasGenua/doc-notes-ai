import { test } from 'node:test';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
const exec = promisify(execFile);
const root = fileURLToPath(new URL('../', import.meta.url));
const vitest = fileURLToPath(new URL('../node_modules/vitest/vitest.mjs', import.meta.url));
for (const zone of ['America/Toronto', 'UTC', 'Asia/Tokyo']) {
  test(`appointment screens preserve clinic time on a ${zone} device`, { timeout: 60_000 }, async () => {
    try {
      await exec(process.execPath, [vitest, 'run', '--config', 'vitest.clinic-time.config.ts',
        'src/lib/clinicAppointmentTime.test.ts', 'src/components/medical/AppointmentFormView.test.tsx', 'src/components/medical/AppointmentCalendarView.test.tsx'], {
        cwd: root, env: { ...process.env, GPTDOC_TEST_DEVICE_ZONE: zone, TZ: zone }, timeout: 55_000, maxBuffer: 2 * 1024 * 1024,
      });
    } catch (error) { throw new Error(`Clinic-time regression (${zone}):\n${error.stdout ?? ''}\n${error.stderr ?? ''}`, { cause: error }); }
  });
}
