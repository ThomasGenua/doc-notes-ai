import { defineConfig } from "vitest/config";

/**
 * Test runner for the frontend and for the edge functions' shared modules.
 *
 * The project had no way to run a test before this. The logic worth pinning
 * down is the pure kind — audio resampling, citation title matching, response
 * shape parsing, audit row construction — none of which needs a DOM, so the
 * environment stays `node` rather than pulling in jsdom for tests that would
 * not use it. Component tests can add `environment: 'jsdom'` per file when
 * there are any.
 *
 * The edge functions under supabase/functions are Deno programs, but their
 * shared modules are plain TypeScript with no Deno-specific globals, so they
 * run here unchanged. That is deliberate: Deno cannot be installed in every
 * environment this repo is worked on from, and logic that decides whether a
 * clinical citation is real should not be untestable as a result.
 */
export default defineConfig({
  resolve: {
    alias: {
      "@": new URL("./src", import.meta.url).pathname,
    },
  },
  test: {
    environment: "node",
    include: [
      "src/**/*.test.ts",
      "src/**/*.test.tsx",
      // `_shared` is prefixed with an underscore, so Supabase already excludes
      // it from function deployment; test files here are never bundled.
      "supabase/functions/_shared/**/*.test.ts",
    ],
    env: {
      // src/lib/citations.ts reaches the Supabase client through its import
      // graph, and createClient throws on an undefined URL at module load.
      // These are placeholders for module construction only — nothing in the
      // suite makes a network call.
      VITE_SUPABASE_URL: "http://localhost:54321",
      VITE_SUPABASE_PUBLISHABLE_KEY: "test-anon-key",
      VITE_SUPABASE_PROJECT_ID: "test-project",
    },
  },
});
