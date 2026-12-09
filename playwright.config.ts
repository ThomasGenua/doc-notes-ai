import { existsSync } from 'node:fs';
import path from 'node:path';
import { defineConfig, devices } from '@playwright/test';

const MAIL_CAPTURE_DIR = path.resolve('e2e/.mail-capture');
// Let a local run coexist with another project's preview. CI stays on 4173.
const previewPort = Number(process.env.E2E_PREVIEW_PORT ?? 4173);
if (!Number.isInteger(previewPort) || previewPort < 1024 || previewPort > 65535) throw new Error('Invalid E2E_PREVIEW_PORT');
const previewOrigin = `http://localhost:${previewPort}`;
// Allow an isolated local API when the workstation already reserves port 8080.
const apiPort = Number(process.env.E2E_API_PORT ?? 8080);
if (!Number.isInteger(apiPort) || apiPort < 1024 || apiPort > 65535) throw new Error('Invalid E2E_API_PORT');
const apiOrigin = `http://127.0.0.1:${apiPort}`;

/**
 * Where to find Chromium.
 *
 * The development container ships browsers under PLAYWRIGHT_BROWSERS_PATH that
 * were installed for a different Playwright release, so the version-derived
 * lookup misses them and prints "run npx playwright install" — which the
 * container explicitly tells you not to do. Pointing at the binary skips the
 * lookup entirely.
 *
 * Absent (CI, a clean checkout) this stays undefined and Playwright resolves
 * its own download as usual, so the config works in both places without a
 * branch anywhere else.
 */
// The stable link first: newer containers point it at whichever build they
// ship. The versioned path is what older containers had and no link.
const CONTAINER_CHROMIUM = ['/opt/pw-browsers/chromium', '/opt/pw-browsers/chromium-1194/chrome-linux/chrome'];
const executablePath =
  process.env.E2E_CHROMIUM_PATH ??
  CONTAINER_CHROMIUM.find((path) => existsSync(path));

const launchOptions = {
  ...(executablePath ? { executablePath } : {}),
  args: [
    // Local Docker qualification may sign storage URLs for the container host.
    // Keep this optional and test-only; ordinary CI/deployment needs no mapping.
    ...(process.env.E2E_HOST_RESOLVER_RULES ? [`--host-resolver-rules=${process.env.E2E_HOST_RESOLVER_RULES}`] : []),
    '--no-sandbox',
    '--disable-dev-shm-usage',
    // A synthetic microphone, so the scribe's recording path can be exercised
    // rather than only the half downstream of it. Chromium answers
    // getUserMedia with a generated tone instead of prompting, which is enough
    // for MediaRecorder to produce real audio frames — what is being tested is
    // that a recording is captured, encoded, uploaded and transcribed, not what
    // the audio contains.
    '--use-fake-ui-for-media-stream',
    '--use-fake-device-for-media-stream',
  ],
};

/**
 * End-to-end tests: a real browser against a real server against a real
 * Postgres.
 *
 * RUN TWICE, AGAINST TWO BUILDS. The view gate (src/lib/viewReadiness.ts) is a
 * build-time constant, so one build has one view surface. Everything used to
 * run against a build with VITE_ENABLE_ALL_VIEWS set — which meant the suite
 * never once exercised the build a clinic actually receives, and the gate that
 * defines the product was verified only by unit tests.
 *
 * So: the default run uses the SHIPPED build with the gate on, and the specs
 * tagged @full-surface get their own run against a build with the flag set.
 * Only prescribing-safety is tagged, because it reaches a screen the pilot does
 * not ship and deleting a drug-allergy interaction test to avoid that would be
 * the wrong trade. See the End-to-end job in .github/workflows/ci.yml.
 *
 * Issue #18 lists the defects that reached main past a green pipeline — count
 * queries returning undefined so every stat tile read zero, the physician's
 * name never rendering because the server returns `userMetadata` and the
 * frontend reads `user_metadata`, a router guard making /cron answer 401 to its
 * own scheduler. Each type-checked and unit-tested clean. They are all the same
 * class: the pieces are individually correct and do not fit together.
 *
 * The suite is deliberately small. A broad, slow, intermittently-red E2E suite
 * is worse than none, because it teaches people to re-run CI until it passes.
 */
export default defineConfig({
  testDir: './e2e',

  /**
   * No retries, on purpose — including on CI, where one retry is the usual
   * default.
   *
   * A retry is an automated version of exactly the habit that makes an E2E
   * suite worthless: run it again and see if it goes green. If a test here is
   * flaky, the suite should say so loudly on the first run and someone should
   * fix or delete the test.
   */
  retries: 0,

  /**
   * Serial. The specs share one database and one seeded clinician, and several
   * assert on what is on screen after a write — a parallel worker creating a
   * patient mid-assertion is a race in the fixture, not in the app, and would
   * produce precisely the intermittent red this suite must not have.
   *
   * CI budgets each invocation separately and leaves time to save failure
   * reports. More workers would require isolated databases/accounts first.
   */
  workers: 1,
  fullyParallel: false,

  // A hung test should fail, not hold the pipeline for its default timeout.
  timeout: 45_000,
  expect: { timeout: 10_000 },

  // Fails the run if a spec is left focused, which otherwise silently reduces
  // coverage to one test while still reporting green.
  forbidOnly: Boolean(process.env.CI),

  reporter: process.env.CI ? [['list'], ['github'], ['html', { open: 'never' }]] : [['list']],

  use: {
    baseURL: process.env.E2E_BASE_URL ?? previewOrigin,
    // Granted rather than clicked: the fake-device flag stops Chromium
    // prompting, and this stops it refusing.
    permissions: ['microphone'],
    // Kept only for a failure. A trace per run is large and nobody reads the
    // green ones.
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'off',
  },

  projects: [
    // Signs the fixture clinicians in once. Everything else starts from the
    // saved session; see the comment in e2e/auth.setup.ts for why that is a
    // correctness requirement and not just a speed one.
    {
      name: 'setup',
      testMatch: /auth\.setup\.ts/,
      use: { ...devices['Desktop Chrome'], launchOptions },
    },
    {
      name: 'chromium',
      dependencies: ['setup'],
      use: { ...devices['Desktop Chrome'], launchOptions },
    },
  ],

  /**
   * Both halves of the application, started by the runner.
   *
   * Deliberately not `vite dev`: the preview server serves the production build,
   * which is what a deployment actually runs. A suite that only ever exercises
   * the dev server cannot catch a defect introduced by the build — and
   * VITE_API_URL is inlined at build time, so dev and preview genuinely differ.
   *
   * The API is started with the environment the shell already carries, so the
   * database URL, signing key and RLS enforcement come from whoever invokes the
   * suite. That matters for one reason above all: the API must connect as a
   * role WITHOUT BYPASSRLS, or every isolation assertion here passes while
   * testing nothing.
   */
  webServer: [
    {
      command: 'npx tsx --env-file-if-exists=.env src/index.ts',
      cwd: 'server',
      url: `${apiOrigin}/ready`,
      reuseExistingServer: !process.env.CI,
      timeout: 60_000,
      // Playwright replaces the process environment when `env` is set. Spread
      // the shell so DATABASE_URL, the signing key and RLS enforcement still
      // reach the API; then pin capture + APP_URL so password-reset mail is
      // written where the spec can read it and links point at the preview
      // origin, not Vite's default 5173.
      env: {
        ...process.env,
        PORT: String(apiPort),
        MAIL_CAPTURE_DIR,
        APP_URL: previewOrigin,
      },
      // The API logs a JSON line per request, which buries the test output it
      // is interleaved with. E2E_SERVER_LOGS=1 brings it back, which is how you
      // find out that a click did nothing because the write behind it 4xx'd.
      stdout: process.env.E2E_SERVER_LOGS ? 'pipe' : 'ignore',
      stderr: 'pipe',
    },
    {
      command: `npx vite preview --port ${previewPort} --strictPort --host localhost`,
      url: previewOrigin,
      reuseExistingServer: !process.env.CI,
      timeout: 60_000,
    },
    // Stands in for the model gateway so the scribe workflow can be exercised
    // without calling a paid third party. Only the model is replaced: the API's
    // /ai route, the disclosure written before transmission, and the note
    // insert are all the real ones. AI_GATEWAY_URL must point the API at this
    // port — see the E2E job in .github/workflows/ci.yml.
    {
      command: 'node e2e/stub-gateway.mjs',
      url: 'http://127.0.0.1:8788/health',
      reuseExistingServer: !process.env.CI,
      timeout: 30_000,
    },
  ],
});
