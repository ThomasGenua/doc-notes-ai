import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { describeUpstreamFailure } from './upstreamFailure.js';

/**
 * The rule is one sentence: a gateway's free text does not go in our logs.
 *
 * Everything else here is about not paying for that with a log line nobody
 * can diagnose from. A rule that made gateway failures unreadable would be
 * removed the first time somebody was paged.
 */

const jsonResponse = (body: unknown, status = 400) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });

describe('describeUpstreamFailure', () => {
  it('keeps the classification and drops the prose', async () => {
    // The shape every gateway on this path returns. `type` and `code` say what
    // went wrong; `message` is the field that would carry an echoed note.
    const detail = await describeUpstreamFailure(
      jsonResponse({
        error: {
          message:
            'Invalid request: SUBJECTIVE: 54M with crushing substernal chest pain radiating to the left arm...',
          type: 'invalid_request_error',
          code: 'context_length_exceeded',
          param: 'messages',
        },
      }),
    );

    assert.equal(detail.type, 'invalid_request_error');
    assert.equal(detail.code, 'context_length_exceeded');
    assert.equal(detail.param, 'messages');
    assert.equal(
      JSON.stringify(detail).includes('chest pain'),
      false,
      'the note came back through the error message and into the log',
    );
    assert.equal('message' in detail, false);
  });

  it('says enough to diagnose without the prose', async () => {
    // The point of the previous test is only worth having if this one holds:
    // status, plus what kind of failure, plus which parameter. Somebody paged
    // at 2am can act on that.
    const detail = await describeUpstreamFailure(
      jsonResponse({ error: { message: 'anything', type: 'authentication_error' } }, 401),
    );

    assert.equal(detail.status, 401);
    assert.equal(detail.type, 'authentication_error');
    assert.equal(detail.contentType, 'application/json');
  });

  it('describes a body that is not the gateway error shape at all', async () => {
    // A proxy in front of the gateway returning its own HTML page. There is no
    // classification to keep, and the size and type are the diagnosis: this
    // did not come from the gateway.
    const detail = await describeUpstreamFailure(
      new Response('<html><body>502 Bad Gateway</body></html>', {
        status: 502,
        headers: { 'content-type': 'text/html' },
      }),
    );

    assert.equal(detail.status, 502);
    assert.equal(detail.contentType, 'text/html');
    assert.ok(detail.bodyBytes > 0);
    assert.equal(detail.type, undefined);
    assert.equal(JSON.stringify(detail).includes('Bad Gateway'), false);
  });

  it('bounds a classification field the gateway made long', async () => {
    // These fields are a fixed vocabulary by convention, not by contract. A
    // gateway that puts prose in `code` must not get prose into the log by
    // choosing a different field than the one we dropped.
    const detail = await describeUpstreamFailure(
      jsonResponse({ error: { code: 'x'.repeat(5000) } }),
    );

    assert.equal(detail.code?.length, 100);
  });

  it('ignores a classification field that is not a scalar', async () => {
    const detail = await describeUpstreamFailure(
      jsonResponse({ error: { type: { nested: 'object' }, param: ['a', 'b'] } }),
    );

    assert.equal(detail.type, undefined);
    assert.equal(detail.param, undefined);
  });

  it('keeps a numeric code, which some gateways send', async () => {
    const detail = await describeUpstreamFailure(jsonResponse({ error: { code: 429 } }));
    assert.equal(detail.code, '429');
  });

  it('survives a body that cannot be read', async () => {
    // It runs on the way to reporting a failure. Throwing here would replace
    // "the gateway returned 502" with an error from the reporting itself, and
    // the original status — the one useful fact — would be lost.
    const stream = new ReadableStream({
      start(controller) {
        controller.error(new Error('connection reset mid-body'));
      },
    });
    const detail = await describeUpstreamFailure(new Response(stream, { status: 502 }));

    assert.equal(detail.status, 502);
    assert.equal(detail.bodyBytes, 0);
  });

  it('survives an empty body', async () => {
    const detail = await describeUpstreamFailure(new Response(null, { status: 504 }));
    assert.equal(detail.status, 504);
    assert.equal(detail.bodyBytes, 0);
    assert.equal(detail.type, undefined);
  });
});
