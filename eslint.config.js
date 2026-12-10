import js from "@eslint/js";
import globals from "globals";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";
import tseslint from "typescript-eslint";

export default tseslint.config(
  // test-results and playwright-report are written DURING a run — eslint
  // walking them races Playwright deleting trace scratch files and dies on
  // ENOENT, which then reads as "lint is broken" rather than "don't lint
  // build output".
  { ignores: ["dist", "test-results", "playwright-report", "server/dist", "mobile/dist", "mobile/ios", "mobile/android", "mobile/.expo", "tmp", "output", "src/components/medical/_archive"] },
  {
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    files: ["**/*.{ts,tsx}"],
    languageOptions: {
      ecmaVersion: 2020,
      globals: globals.browser,
    },
    plugins: {
      "react-hooks": reactHooks,
      "react-refresh": reactRefresh,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      "react-refresh/only-export-components": ["warn", { allowConstantExport: true }],
      "@typescript-eslint/no-unused-vars": "off",
      // A warning, not an error — but a COUNTED warning. Every other rule is a
      // hard CI gate (npx eslint . fails on any error); the `any` backlog is
      // too large to fix in one honest diff, so it is a ledger instead:
      // scripts/lint-debt.mjs holds the current count and fails CI when the
      // count rises (new debt) OR falls without the ceiling being lowered
      // (paydown not banked). The same only-shrinks pattern as
      // src/lib/uncheckedWrites.test.ts, for the same reason: a number nobody
      // checks is decoration.
      "@typescript-eslint/no-explicit-any": "warn",
    },
  },
  {
    // The EMR helper extension is plain JavaScript that the browser loads as
    // written: no TypeScript and no build step, so nothing else checks it. A
    // misspelt name there would only show up as a helper that does nothing
    // in a clinician's browser.
    extends: [js.configs.recommended],
    files: ["extension/**/*.js"],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: "module",
      globals: { ...globals.browser, ...globals.webextensions },
    },
  },
  {
    // The end-to-end suite is Node, not React. The react-hooks rules match on
    // the *name* of a called function, and Playwright's fixture API is
    // `async ({ ... }, use) => { await use(value) }` — so every fixture reads
    // to the linter as a hook called outside a component. Nothing in here is
    // React; the rules are off rather than each call being suppressed.
    files: ["e2e/**/*.ts", "playwright.config.ts"],
    languageOptions: { globals: globals.node },
    rules: {
      "react-hooks/rules-of-hooks": "off",
      "react-refresh/only-export-components": "off",
    },
  },
  {
    // `await new Promise((r) => api?.close(() => r()))` never settles when
    // setup failed before `api` was assigned: the optional call skips close(),
    // so nothing calls r(). The after() hook hangs, and a hung hook holds the
    // whole test job until CI's timeout kills it, hiding the setup error that
    // caused it behind "the job timed out". Check first instead:
    // `if (api) await new Promise((r) => api.close(() => r()))`.
    files: ["**/*.test.{ts,tsx}", "e2e/**/*.ts"],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector:
            "NewExpression[callee.name='Promise'] ChainExpression > CallExpression[callee.property.name='close']",
          message:
            "An optional close() inside a Promise never resolves when the server was never assigned, and the hook hangs. Use `if (server) await new Promise(...)`.",
        },
      ],
    },
  },
);
