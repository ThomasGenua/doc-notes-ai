/**
 * Stands in for the model gateway during end-to-end runs.
 *
 * The scribe is the workflow this product sells, and it could not be exercised
 * end to end because generating a note calls a paid third-party model. The
 * options were to stub in the browser, or to stub the model. Stubbing in the
 * browser would have left everything that matters untested — the API's own
 * /ai route, the function registry, the PHI disclosure that must be recorded
 * BEFORE anything is transmitted, and the note insert. This process replaces
 * only the model, so the whole path either side of it is real.
 *
 * DETERMINISTIC, AND TIED TO ITS INPUT. The reply is derived from the
 * transcript rather than canned: the caller puts a marker in the transcript and
 * the note comes back containing it. A canned string would prove a note
 * appeared; echoing the marker proves THIS transcript reached the model path
 * and came back into the note that was saved. Those are different claims and
 * only the second one is worth a test.
 *
 * It is deliberately not a fake model. It does not paraphrase, summarise or
 * judge, and no assertion should ever depend on note quality — that is what the
 * eval harness in server/src/ai/evals is for. This answers the question "does
 * the pipe carry what was put in it", and nothing else.
 */
import { createServer } from 'node:http';

const PORT = Number(process.env.STUB_GATEWAY_PORT ?? 8788);

/** Whatever CASE-XXXX token the test put in the transcript. */
function marker(text) {
  return text.match(/CASE-[A-Z0-9-]+/)?.[0] ?? 'CASE-UNMARKED';
}

function soapNote(transcript) {
  const id = marker(transcript);
  return [
    `Subjective`,
    `Patient reports the complaint recorded as ${id}.`,
    ``,
    `Objective`,
    `Vitals stable. Examination unremarkable.`,
    ``,
    `Assessment`,
    `Working impression for ${id}.`,
    ``,
    `Plan`,
    `Continue current management. Review in six weeks.`,
  ].join('\n');
}

/**
 * A note that ignores the headings it was asked for.
 *
 * The frontend is supposed to notice this and warn, rather than presenting
 * unstructured prose as though it were the clinician's chosen template. Putting
 * it behind a marker in the transcript keeps the stub deterministic — there is
 * no mode to set and no state to reset between tests.
 */
function unstructuredNote(transcript) {
  return `The patient was seen today and discussed ${marker(transcript)}. Management continues unchanged.`;
}

const server = createServer((req, res) => {
  // Playwright waits on this before starting the suite.
  if (req.url === '/health') {
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    return void res.end('ok');
  }

  let body = '';
  req.on('data', (chunk) => (body += chunk));
  req.on('end', () => {
    // Transcription is a different endpoint with a different response shape.
    if (req.url?.includes('/audio/transcriptions')) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return void res.end(JSON.stringify({ text: 'stub transcription' }));
    }

    let userMessage = '';
    try {
      const parsed = JSON.parse(body);
      const last = [...(parsed.messages ?? [])].reverse().find((m) => m.role === 'user');
      userMessage = typeof last?.content === 'string' ? last.content : JSON.stringify(last?.content ?? '');
    } catch {
      // A malformed body is the API's bug, not this stub's. Answering anyway
      // would hide it; 400 makes it show up as a failed generation.
      res.writeHead(400, { 'Content-Type': 'application/json' });
      return void res.end(JSON.stringify({ error: 'stub-gateway: unparseable request body' }));
    }

    const content = userMessage.includes('NO-HEADINGS')
      ? unstructuredNote(userMessage)
      : soapNote(userMessage);

    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ choices: [{ message: { content } }] }));
  });
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`stub-gateway listening on 127.0.0.1:${PORT}`);
});
