import { configDefaults, defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

// Set this in the parent before Vitest creates either fork or thread workers.
// test.env is applied inside workers; changing TZ there cannot reset the
// native Date timezone in a Node worker thread that inherited UTC at startup.
process.env.TZ = "America/Toronto";

/**
 * Test runner for the frontend and for the API server's pure modules.
 *
 * The project had no way to run a test before this. The logic worth pinning
 * down is the pure kind — audio resampling, citation title matching, response
 * shape parsing, audit row construction — none of which needs a DOM, so the
 * environment stays `node` rather than pulling in jsdom for tests that would
 * not use it. Component tests can add `environment: 'jsdom'` per file when
 * there are any.
 *
 * Logic that decides whether a clinical citation is real should not be
 * untestable because of where it happens to live, which is why the server's
 * citation modules are included here rather than left to a second runner.
 */
export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  test: {
    /**
     * The suite runs in the clinic's timezone, not in UTC.
     *
     * This is load-bearing rather than cosmetic. Almost every date defect this
     * product can have is invisible at UTC+0: `new Date('2026-09-30')` is UTC
     * midnight, so in UTC it reads back as the 30th and every test passes,
     * while in Toronto it is the evening of the 29th and a follow-up date
     * prints a day early. A CI runner is UTC by default, which is exactly why
     * dates of birth and due dates were rendering one day early in production
     * with a green suite.
     *
     * America/Toronto is the default clinic zone (src/lib/clinicTime.ts) and
     * is west of Greenwich, which is the direction that exposes the bug.
     */
    environment: "node",
    /**
     * Five seconds is not a budget a test that reads the repository, or opens
     * the clinic database, can keep while four hundred other files compete for
     * the same machine. Two consecutive full runs here failed on two different
     * victims - a repository scan and a live constraint read - each of which
     * passes alone. That is an intermittently red suite caused by the runner
     * rather than by the change under test, which is the failure mode this
     * project has explicitly refused to accept. Fifteen seconds still fails a
     * genuine hang.
     */
    testTimeout: 15_000,
    include: [
      "src/**/*.test.ts",
      "src/**/*.test.tsx",
      "build/**/*.test.ts",
      // The citation-verification logic moved into the API server when the
      // edge functions were removed. It is pure TypeScript with no server
      // dependencies, so it keeps running here rather than under the server's
      // node:test runner — the alternative was rewriting 38 passing tests to a
      // different assertion library for no benefit.
      //
      // `.spec.ts`, not `.test.ts`, purely so the two runners do not both claim
      // these files: the server's script globs src/**/*.test.ts and would try
      // to execute vitest assertions under node:test, where `vitest` is not
      // importable.
      "server/src/citations/**/*.spec.ts",
    ],
    /**
     * Archived screens are not maintained, linted, type-checked or tested.
     * Their tests moved with them; running them would keep claiming coverage
     * for code the application no longer imports.
     */
    exclude: [...configDefaults.exclude, "src/components/medical/_archive/**"],
    env: {
      // The API client reads these at module load through src/lib/citations.ts's
      // import graph. Placeholders for module construction only — nothing in
      // the suite makes a network call.
      VITE_API_URL: "http://localhost:8080",
      VITE_USE_API_SERVER: "true",
      /**
       * The suite runs in the clinic's timezone, not in UTC.
       *
       * Load-bearing rather than cosmetic. Almost every date defect this
       * product can have is invisible at UTC+0: `new Date('2026-09-30')` is
       * UTC midnight, so in UTC it reads back as the 30th and the test passes,
       * while in Toronto it is the evening of the 29th and a follow-up prints
       * a day early. A CI runner is UTC by default — which is exactly how due
       * dates and dates of birth came to render one day early against a green
       * suite.
       *
       * America/Toronto is the default clinic zone (src/lib/clinicTime.ts) and
       * is west of Greenwich, which is the direction that exposes the bug.
       */
      TZ: "America/Toronto",
    },
  },
});
