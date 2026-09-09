/**
 * What may be said in a log about a gateway response we did not write.
 *
 * Both AI routes reported a failed upstream call by logging its whole body:
 *
 *   request.log.error({ status, detail: await upstream.text() }, 'AI gateway error')
 *
 * The client never saw it — app.ts collapses a 502 to a fixed message — so
 * this is a logging question rather than a response one. It is still the wrong
 * default on this system. What we send the gateway is a clinical note, a
 * message thread, or an audio transcript, and an API that rejects a request
 * commonly quotes the part it objected to. If this one ever does, that quote
 * lands in the log aggregator: a store with different retention, different
 * access control, and a different breach story than the chart it came from.
 *
 * We cannot audit a third party's error strings, and "it does not echo today"
 * is not a property anyone here controls. So the classification is logged and
 * the prose is not.
 *
 * On the OpenAI-compatible error shape every gateway on this path uses:
 *
 *   { "error": { "message": ..., "type": ..., "code": ..., "param": ... } }
 *
 * `type`, `code` and `param` come from a fixed vocabulary — 'invalid_request_error',
 * 'context_length_exceeded', 'messages' — and are what actually distinguishes
 * a bad key from an oversized note from a model that no longer exists.
 * `message` is the free-text field, and therefore the one place echoed input
 * could appear. It is dropped.
 *
 * When the body is not that shape at all — an HTML page from a proxy in front
 * of the gateway, an empty 502 — the size and content type say so, which is
 * the diagnosis in that case anyway.
 */

/** Upstream-controlled strings are bounded before they reach a log line. */
const FIELD_CHARS = 100;

export interface UpstreamFailure {
  status: number;
  contentType: string | null;
  bodyBytes: number;
  type?: string;
  code?: string;
  param?: string;
}

/**
 * Never throws. It runs on the way to reporting a failure, and a body read
 * that aborts must not replace the status we already know with an error from
 * the reporting itself.
 */
export async function describeUpstreamFailure(response: Response): Promise<UpstreamFailure> {
  const base: UpstreamFailure = {
    status: response.status,
    contentType: response.headers.get('content-type'),
    bodyBytes: 0,
  };

  let body: string;
  try {
    body = await response.text();
  } catch {
    return base;
  }
  base.bodyBytes = Buffer.byteLength(body);

  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return base;
  }

  const error = (parsed as { error?: unknown })?.error;
  if (!error || typeof error !== 'object') return base;

  const field = (name: 'type' | 'code' | 'param'): string | undefined => {
    const value = (error as Record<string, unknown>)[name];
    // `code` is sometimes a number (an HTTP status echoed back). Anything else
    // — an object, an array — is not a classification and is not logged.
    if (typeof value === 'number') return String(value);
    if (typeof value !== 'string') return undefined;
    return value.slice(0, FIELD_CHARS);
  };

  const type = field('type');
  const code = field('code');
  const param = field('param');

  return {
    ...base,
    ...(type !== undefined ? { type } : {}),
    ...(code !== undefined ? { code } : {}),
    ...(param !== undefined ? { param } : {}),
  };
}
