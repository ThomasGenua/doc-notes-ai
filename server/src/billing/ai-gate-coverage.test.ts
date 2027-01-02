import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';

/**
 * Every file that sends a request to the paid model gateway asks whether the
 * account may spend on it.
 *
 * The check did not exist on any of them. /ai/:function and /transcribe-audio
 * answered any signed-in account, subscribed or not, and so did the routes
 * that draft from the chart: the subscription gate was on the chart's data
 * routes, which none of these go through. A new model call added without the
 * check would reopen that, and nothing about it would look wrong.
 */

const SRC = join(dirname(fileURLToPath(import.meta.url)), '..');

/** A fetch whose first argument is the chat gateway or the transcription endpoint. */
const MODEL_CALL = /\b(?:chatFetch|fetch)\(\s*(GATEWAY\b|gatewayAudioUrl\b|gatewayUrl\(\)|endpoint\b|TRANSCRIBE_URL\b)/;
/** Any of the functions in billing/access.ts that decide and count. */
const ASKS = /\b(aiAccessRefusal|aiSpendRefusal|assertAiAccess)\(/;

/** Model calls that are not made for a signed-in account, with the reason. */
const NO_ACCOUNT = new Map<string, string>([
  ['public/symptomChecker.ts', 'public page: no account, its own per-address limits, nothing from a chart'],
]);

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.ts$/.test(name) && !/\.test\.ts$/.test(name) ? [path] : [];
  });
}

describe('paid model calls', () => {
  const callers = sourceFiles(SRC)
    .map((path) => ({ file: relative(SRC, path).replaceAll('\\', '/'), text: readFileSync(path, 'utf8') }))
    .filter(({ text }) => MODEL_CALL.test(text));

  it('finds the model calls it is meant to be watching', () => {
    // If the gateway is ever reached some other way, this list shrinks and the
    // test below passes while checking nothing.
    const files = callers.map((c) => c.file);
    for (const expected of [
      'ai/routes.ts',
      'ai/transcribe.ts',
      'clinical/connected/care-drafts.ts',
      'clinical/connected/research.ts',
      'clinical/connected/sources.ts',
      'clinical/connected/workbench-drafts.ts',
      'clinical/pre-chart-brief.ts',
      'clinical/triage-message.ts',
      'cron/routes.ts',
      'forms/routes.ts',
      'instructions/service.ts',
      'public/symptomChecker.ts',
    ]) {
      assert.ok(files.includes(expected), `${expected} is no longer recognised as calling the model`);
    }
  });

  it('ask whether the account may spend, in every file that makes one', () => {
    const unasked = callers.filter(({ file, text }) => !NO_ACCOUNT.has(file) && !ASKS.test(text)).map((c) => c.file);
    assert.deepEqual(unasked, [], 'These files call the paid model without asking billing/access.ts first');
  });

  it('keeps the list of exceptions to files that still exist and still call the model', () => {
    for (const file of NO_ACCOUNT.keys()) {
      assert.ok(callers.some((c) => c.file === file), `${file} is listed as an exception but makes no model call`);
    }
  });
});
