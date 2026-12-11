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

function soapNote(transcript, structured) {
  const id = marker(transcript);
  const sections = {
    subjective: transcript.startsWith('Typed notes:\n')
      ? transcript.slice('Typed notes:\n'.length) : `Patient reports the complaint recorded as ${id}.`,
    objective: 'Vitals stable. Examination unremarkable.',
    assessment: `Working impression for ${id}.`,
    plan: 'Continue current management. Review in six weeks.',
  };
  if (structured) return JSON.stringify({
    ...sections,
    ...(transcript.startsWith('Typed notes:') && transcript.includes('3 days of productive cough and fever')
      && { chief_complaint: 'Productive cough and fever, 3 days' }),
    ohip_diagnostic_codes: transcript.includes('Documented essential hypertension.') ? ['401', 'UNKNOWN-SYNTHETIC'] : [],
  });
  return Object.entries(sections).map(([key, value]) => key[0].toUpperCase() + key.slice(1) + '\n' + value).join('\n\n');
}

/**
 * A note that ignores the headings it was asked for.
 *
 * The API rejects this response before an unchecked draft reaches the editor. Putting
 * it behind a marker in the transcript keeps the stub deterministic — there is
 * no mode to set and no state to reset between tests.
 */
function unstructuredNote(transcript) {
  return `The patient was seen today and discussed ${marker(transcript)}. Management continues unchanged.`;
}

/**
 * A grounding audit response.
 *
 * verify-note-grounding asks for JSON, not prose, so the SOAP stub below would
 * be unparseable and the panel would correctly call the check inconclusive.
 * That is a real state worth having, but it cannot exercise a successful
 * check, so this answers the audit shape when the request looks like one.
 *
 * Deterministic from the note text: a note mentioning FABRICATED gets an
 * unsupported claim, anything else gets a supported one whose quote is really
 * in the transcript. No state, no mode to reset between tests.
 */
function groundingAudit(userMessage) {
  if (userMessage.includes('FABRICATED')) {
    return JSON.stringify({
      claims: [{ text: 'Fabricated finding.', section: 'objective', status: 'unsupported', evidence: '' }],
      omissions: [],
    });
  }

  // The quote has to be REAL. checkEvidence re-reads it against the
  // transcript, so a canned string would be demoted to unsupported and the
  // panel would show a finding — the opposite of what a success-path test is
  // asserting. Quoting the transcript back is what a correct model does here.
  const body = userMessage.slice(userMessage.indexOf('TRANSCRIPT:') + 'TRANSCRIPT:'.length).trim();
  const line = body.split('\n').find((l) => l.trim().length >= 12) ?? body;
  const evidence = line.trim().slice(0, 60);

  return JSON.stringify({
    claims: [{ text: 'Encounter summarised.', section: 'subjective', status: 'supported', evidence }],
    omissions: [],
  });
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
    let writtenPages = 0;
    let structuredSoap = false;
    let codingSuggestions = false;
    try {
      const parsed = JSON.parse(body);
      codingSuggestions = parsed.messages[0]?.content.includes('"ohip_fee_codes"');
      structuredSoap = parsed.response_format?.type === 'json_object'
        && parsed.messages[0]?.content.includes('"ohip_diagnostic_codes"');
      const last = [...(parsed.messages ?? [])].reverse().find((m) => m.role === 'user');
      if (Array.isArray(last?.content) && last.content[0]?.text === 'Transcribe these written pages in order.') {
        writtenPages = last.content.filter(block => block.image_url?.url.startsWith('data:image/jpeg;base64,')).length;
      }
      userMessage = typeof last?.content === 'string' ? last.content : JSON.stringify(last?.content ?? '');
    } catch {
      // A malformed body is the API's bug, not this stub's. Answering anyway
      // would hide it; 400 makes it show up as a failed generation.
      res.writeHead(400, { 'Content-Type': 'application/json' });
      return void res.end(JSON.stringify({ error: 'stub-gateway: unparseable request body' }));
    }

    // The grounding auditor's user message opens with the transcript block.
    // Include an office and a hospital code together so tests exercise the real API filter.
    const content = codingSuggestions
      ? JSON.stringify({ ohip_diagnostic_codes: [], ohip_fee_codes: [{ code: 'A007' }, { code: 'C473' }] })
      : writtenPages
      ? Array.from({ length: writtenPages }, (_, index) => `Written page ${index + 1} [?reading]`).join('\n\n')
      : userMessage.startsWith('TRANSCRIPT:')
      ? groundingAudit(userMessage)
      : userMessage.includes('NO-HEADINGS')
        ? unstructuredNote(userMessage)
        : soapNote(userMessage, structuredSoap);

    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ choices: [{ message: { content }, finish_reason: 'stop' }] }));
  });
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`stub-gateway listening on 127.0.0.1:${PORT}`);
});
