import { defineConfig, mergeConfig } from 'vitest/config';
import base from './vitest.config';

// Set before workers start: changing TZ inside a thread does not reset native Date.
const zone = process.env.GPTDOC_TEST_DEVICE_ZONE ?? 'UTC';
if (!['UTC', 'Asia/Tokyo', 'America/Toronto'].includes(zone)) throw new Error('Unsupported test device zone');
process.env.TZ = zone;
export default mergeConfig(base, defineConfig({ test: {
  include: [
    'src/lib/clinicAppointmentTime.test.ts',
    'src/components/medical/AppointmentFormView.test.tsx',
    'src/components/medical/AppointmentCalendarView.test.tsx',
  ],
  env: { TZ: zone }, pool: 'threads', maxWorkers: 1,
} }));
