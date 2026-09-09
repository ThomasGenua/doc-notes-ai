import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Three findings from a repository-wide security audit, pinned at the source
 * because each is a property of code that runs at a stage no HTTP-level test
 * reaches without a live database or a forged secret header, and this repo's
 * own convention (see refresh-limits.test.ts) is to pin that class of
 * property directly rather than not at all.
 */

const HERE = path.dirname(fileURLToPath(import.meta.url));
const read = (rel: string) => readFileSync(path.join(HERE, rel), 'utf8');

describe('form drafts are scoped by physician independent of RLS', () => {
  it('does not rely on RLS alone for a route ENFORCE_DATABASE_RLS=false can reach unscoped', () => {
    // withActor() sets no claim for a policy to key off when
    // ENFORCE_DATABASE_RLS is false (db.ts) — a supported configuration
    // (config.ts), not a hypothetical. Every sibling route that reads a row
    // by id before trusting a patient/physician value out of it filters
    // explicitly; this route used to be the one exception, reading
    // `form_drafts` by id alone and taking `patient_id` off whatever came
    // back.
    const src = read('../forms/routes.ts');
    const query = src.match(
      /SELECT id, patient_id, version, status, template_snapshot\s+FROM public\.form_drafts WHERE ([^`]*)`/,
    );
    assert.ok(query, 'the form_drafts lookup query has moved or been reworded');
    assert.match(
      query[1]!,
      /physician_id\s*=\s*\$2/,
      'form_drafts is read by id without a physician_id filter — restores the IDOR the fix closed',
    );
  });
});

describe('lab interface identity is resolved server-side from key ownership', () => {
  it('does not trust caller-supplied physician identity headers', () => {
    const src = read('../interop/routes.ts');
    const fn = src.match(/function labKeyActor[\s\S]*?\n}/);
    assert.ok(fn, 'labKeyActor has moved or been renamed');
    assert.doesNotMatch(
      fn[0],
      /provided !== key/,
      'reintroduces a non-constant-time comparison of a request header against a long-lived shared secret',
    );
    assert.match(fn[0], /hashLabKey\(provided\)/, 'no longer hashes the presented key before lookup');
    assert.match(fn[0], /SELECT physician_id FROM public\.lab_integration_keys/, 'no longer resolves identity from stored key ownership');
    assert.doesNotMatch(fn[0], /x-physician-id/i, 'trusts caller-provided physician id header again');
  });
});

describe('rpc function lookup does not walk the prototype chain', () => {
  it('checks Object.hasOwn before indexing the function registry', () => {
    // `FUNCTIONS['constructor']` or `FUNCTIONS['toString']` resolves through
    // the prototype chain to a real function object, which is truthy — the
    // bare `!spec` guard this used to be lets it through, and the route then
    // throws reading `.params` off a value that was never a spec. Not an
    // injection (the interpolated `name` never reaches a query in that path),
    // but an unhandled 500 where a clean 404 belongs, on a URL param an
    // authenticated caller controls directly.
    const src = read('../data/rpc.ts');
    assert.match(
      src,
      /Object\.hasOwn\(FUNCTIONS,\s*name\)/,
      'rpc route indexes FUNCTIONS by a request param without Object.hasOwn again',
    );
  });
});
