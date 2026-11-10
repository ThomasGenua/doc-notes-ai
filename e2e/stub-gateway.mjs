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
  // Encounter-specific headings are part of the real request. Echo only that
  // shape, with conspicuously synthetic text; this does not measure note quality.
  const problems = [...transcript.matchAll(/^\d+\. (P\d+ — [^\n]+? — (?:History|Assessment|Plan|Follow-up)) — /gm)];
  if (problems.length) return problems.map(match => `${match[1]}:\nSynthetic section for ${marker(transcript)}.`).join('\n\n');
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

/**
 * A grounding audit response.
 *
 * verify-note-grounding asks for JSON, not prose, so the SOAP stub below would
 * be unparseable and the panel would correctly call the check inconclusive.
 * That is a real state worth having, but it cannot exercise a successful
 * check, so this answers the audit shape when the request looks like one.
 *
 * Deterministic from the note text: a note mentioning FABRICATED gets an
 * unsupported claim AND a contradicted one, anything else gets a single
 * supported claim. Every quote it returns is really in the transcript, because
 * the client re-reads them. No state, no mode to reset between tests.
 */
function groundingAudit(userMessage) {
  // The quote has to be REAL. checkEvidence re-reads it against the
  // transcript, so a canned string would be demoted to unsupported and the
  // panel would show a finding — the opposite of what a success-path test is
  // asserting. Quoting the transcript back is what a correct model does here.
  const body = userMessage.slice(userMessage.indexOf('TRANSCRIPT:') + 'TRANSCRIPT:'.length).trim();
  const line = body.split('\n').find((l) => l.trim().length >= 12) ?? body;
  const evidence = line.trim().slice(0, 60);

  if (userMessage.includes('FABRICATED')) {
    // Two findings, deliberately, because the review screen renders them very
    // differently and only one of them can be checked against a source. The
    // unsupported one has no quote AT ALL — that is the correct shape for it,
    // not a missing field — while the contradicted one carries a real
    // transcript quote, so the panel has something to locate, attribute and
    // highlight. A stub that only produced the first would leave the whole
    // source-navigation path unexercised.
    return JSON.stringify({
      claims: [
        { text: 'Fabricated finding.', section: 'objective', status: 'unsupported', evidence: '' },
        { text: 'Encounter summarised.', section: 'subjective', status: 'contradicted', evidence },
      ],
      omissions: [],
    });
  }

  return JSON.stringify({
    claims: [{ text: 'Encounter summarised.', section: 'subjective', status: 'supported', evidence }],
    omissions: [],
  });
}

/**
 * Follow-up actions read from a documented plan.
 *
 * Every quote is copied VERBATIM out of the note it was given, because the
 * client looks each one up and refuses to display one it cannot find. A canned
 * quote would render as "source could not be verified" — a real state worth
 * having, but not the one a success-path test is asserting.
 *
 * Deterministic and derived from the note: it looks for the plan lines the e2e
 * note actually contains and classifies them the way a correct model would.
 * No mode to set, no state to reset between tests.
 */
function followUpActions(userMessage) {
  const noteStart = userMessage.indexOf('CLINICAL NOTE:');
  const note = noteStart >= 0 ? userMessage.slice(noteStart + 'CLINICAL NOTE:'.length) : userMessage;

  // Quote spans lifted straight out of whatever plan lines are present. A line
  // the note does not contain produces no action at all, which is what keeps
  // this honest about invention.
  const rules = [
    {
      needle: 'I will refer him to cardiology',
      disposition: 'clinic-commitment',
      taskType: 'referral',
      title: 'Refer to cardiology',
      timingText: '',
    },
    {
      needle: 'Review in two weeks',
      disposition: 'clinic-commitment',
      taskType: 'follow-up',
      title: 'Review appointment',
      timingText: 'in two weeks',
    },
    {
      needle: 'Consider an exercise stress test',
      disposition: 'considered',
      taskType: 'general',
      title: 'Exercise stress test',
      timingText: '',
    },
    {
      needle: 'Return immediately if the pain becomes crushing',
      disposition: 'return-precaution',
      taskType: 'general',
      title: 'Return if pain becomes crushing',
      timingText: '',
    },
  ];

  const actions = rules
    .filter((rule) => note.includes(rule.needle))
    .map((rule) => ({
      disposition: rule.disposition,
      taskType: rule.taskType,
      title: rule.title,
      description: '',
      quote: rule.needle,
      timingText: rule.timingText,
      ambiguity: '',
    }));

  return JSON.stringify({ actions });
}

/**
 * A scoped revision of a note.
 *
 * refine-note is asked to change one section and return the whole note, so the
 * clinician can read a diff rather than a patch. The stub does exactly that
 * and nothing more: it appends one fixed line to the section the instruction
 * names and returns every other character unchanged.
 *
 * The fixed line is the point. It proves the instruction reached the model path
 * carrying its scope, and it lets a test assert that the OTHER sections came
 * back byte-identical — which is the property the review flow depends on and
 * the one a real model can get wrong. Judging the prose is the eval harness's
 * job, not this one's.
 */
function refinedNote(userMessage) {
  const noteStart = userMessage.indexOf('Current note:\n');
  const instructionStart = userMessage.indexOf('\n\nInstruction:\n');
  if (noteStart < 0 || instructionStart < 0) return '';

  const note = userMessage.slice(noteStart + 'Current note:\n'.length, instructionStart);
  const instruction = userMessage.slice(instructionStart);
  const scope = instruction.match(/Change only the (.+?) section\./)?.[1];
  if (!scope) return `${note}\nCorrected on review.`;
  return appendToSection(note, scope, 'Corrected on review.');
}

/** `line` added at the end of the named section; every other character kept. */
function appendToSection(note, scope, line) {
  const lines = note.split('\n');
  const isHeading = (l) => l.trim().replace(/^[#*_\s]+/, '').replace(/[:*_\s]+$/, '').trim();
  const at = lines.findIndex((l) => isHeading(l).toLowerCase() === scope.toLowerCase());
  if (at < 0) return note;

  let end = lines.length;
  for (let i = at + 1; i < lines.length; i++) {
    if (SECTION_WORDS.has(isHeading(lines[i]).toLowerCase())) {
      end = i;
      break;
    }
  }
  while (end > at + 1 && !lines[end - 1].trim()) end--;

  return [...lines.slice(0, end), line, ...lines.slice(end)].join('\n');
}

/**
 * Post-visit dictation added to a note (apply-supplement).
 *
 * The dictated words go, verbatim, at the end of the section the request names,
 * or of Objective when it names none. Every other character comes back as it
 * was sent, which is what the prompt demands and what the review step checks.
 *
 * A dictation containing STRAY also gets a line added to Plan, as a model that
 * overran its section would: the one way to show end to end that the review
 * step names a section the clinician did not aim at. Deterministic, no state.
 */
function supplementedNote(userMessage) {
  const noteStart = userMessage.indexOf('Current note:\n');
  const noteEnd = userMessage.indexOf('\n\nThe clinician has dictated');
  const saidStart = userMessage.indexOf('What the clinician said:\n');
  if (noteStart < 0 || noteEnd < 0 || saidStart < 0) return '';

  const note = userMessage.slice(noteStart + 'Current note:\n'.length, noteEnd);
  const said = userMessage.slice(saidStart + 'What the clinician said:\n'.length).split('\n\n')[0].trim();
  const scope = userMessage.match(/Put it in the section titled "(.+?)"\./)?.[1] ?? 'Objective';
  const added = appendToSection(note, scope, said);
  return said.includes('STRAY') ? appendToSection(added, 'Plan', 'Plan reviewed after dictation.') : added;
}

/** The headings the stub's own notes use, so a section boundary is findable. */
const SECTION_WORDS = new Set(['subjective', 'objective', 'assessment', 'plan']);

/**
 * A pre-visit brief.
 *
 * The brief route computes the change list itself and asks the model only to
 * write it up. The stub hands the list straight back, one change per line, or
 * the route's own empty-state sentence when there is nothing on it. What that
 * proves is that the changes the route found are the changes that reach the
 * screen — not that the prose is good, which is the eval harness's job.
 */
/**
 * write-from-visit: the document the clinician asked for. The stub writes the
 * request back, one fact it took from the note, and one blank, so a spec can
 * see that the request and the note arrived and that a blank is counted.
 */
function visitDocument(userMessage) {
  const request = (userMessage.split("THE CLINICIAN'S REQUEST:\n")[1] ?? '').split('\n')[0].trim();
  const assessment = /Assessment:\s*([^\n]+)/.exec(userMessage)?.[1]?.trim() ?? 'not documented';
  return `Requested: ${request}\n\nTo ***,\n\nSeen today for: ${assessment}\n\nSynthetic document from the stub gateway.`;
}

function visitBrief(userMessage) {
  const marker = 'Documented changes:';
  const at = userMessage.indexOf(marker);
  const list = at >= 0 ? userMessage.slice(at + marker.length).trim() : '';
  if (!list || list.startsWith('(no documented changes')) {
    return 'No changes found in the available records.';
  }
  return list
    .split('\n')
    .map((line) => line.replace(/^\d+\.\s*/, '').trim())
    .filter(Boolean)
    .join('\n');
}

/**
 * Form answers drafted from records.
 *
 * The drafting route asks for JSON proposals whose evidence is quoted verbatim
 * from the fenced source records, and it checks every quotation against the
 * record it names before anything reaches the screen. So this stub answers
 * with real quotations: for each field it copies the first substantial line of
 * the first readable source, as both the value and the evidence. A date field
 * is left empty with a limitation, because the sources never give one and the
 * rule the feature exists for is that a date is never derived. An allergies
 * field quotes the chart's allergies line if there is one, else is left empty.
 *
 * Deterministic from the request. It knows nothing about medicine and picks
 * nothing; that is the eval harness's concern.
 */
function formDraftAnswers(userMessage) {
  const sources = [];
  const sourceRe = /<<<SOURCE id="([^"]+)" date="[^"]*" status="([^"]*)">>>\n([\s\S]*?)\n<<<END SOURCE>>>/g;
  for (const m of userMessage.matchAll(sourceRe)) {
    sources.push({ id: m[1], status: m[2], lines: m[3].split('\n').map((l) => l.trim()).filter(Boolean) });
  }
  const originOf = (s) => (s.status.startsWith('chart') ? 'structured-chart' : 'clinician-note');
  const substantial = (line) => line.split(/\s+/).length >= 4;

  const fieldsBlock = userMessage.slice(0, userMessage.indexOf('SOURCE RECORDS FOLLOW'));
  const fields = [];
  for (const m of fieldsBlock.matchAll(/^\d+\. fieldId "([^"]+)" — ([^\n]+)\n((?:   [^\n]*\n?)*)/gm)) {
    fields.push({ id: m[1], label: m[2], notes: m[3] ?? '' });
  }

  const proposals = fields.map((field) => {
    if (field.notes.includes('A date.')) {
      return { fieldId: field.id, value: '', evidence: [], limitation: 'The selected records do not give a date.' };
    }
    if (/allerg/i.test(field.label)) {
      for (const s of sources) {
        const line = s.lines.find((l) => /allerg/i.test(l) && substantial(l));
        if (line) return { fieldId: field.id, value: line, evidence: [{ sourceId: s.id, excerpt: line, origin: originOf(s) }] };
      }
      return { fieldId: field.id, value: '', evidence: [], limitation: 'The selected records do not record allergies.' };
    }
    for (const s of sources) {
      const line = s.lines.find(substantial);
      if (line) return { fieldId: field.id, value: line, evidence: [{ sourceId: s.id, excerpt: line, origin: originOf(s) }] };
    }
    return { fieldId: field.id, value: '', evidence: [], limitation: 'The selected records do not answer this.' };
  });

  return JSON.stringify({ proposals });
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

    let userMessage = '', systemMessage = '';
    try {
      const parsed = JSON.parse(body);
      systemMessage = parsed.messages?.find(m => m.role === 'system')?.content ?? '';
      const last = [...(parsed.messages ?? [])].reverse().find((m) => m.role === 'user');
      userMessage = typeof last?.content === 'string' ? last.content : JSON.stringify(last?.content ?? '');
    } catch {
      // A malformed body is the API's bug, not this stub's. Answering anyway
      // would hide it; 400 makes it show up as a failed generation.
      res.writeHead(400, { 'Content-Type': 'application/json' });
      return void res.end(JSON.stringify({ error: 'stub-gateway: unparseable request body' }));
    }

    // Synthetic care-draft fixture only. Echo one marked passage; this tests
    // transport/review, never clinical extraction quality.
    if (systemMessage.startsWith('Extract documented decisions from this ONE')) {
      const records = JSON.parse(userMessage).sources;
      const choice = records[0]?.content.match(/We deferred the synthetic option for CASE-DRAFT-[A-Z0-9-]+\./)?.[0];
      const content = JSON.stringify({ decisions: choice ? [{ choice, rationale: null, alternatives: null, patientPreference: null, revisitWhen: null }] : [] });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return void res.end(JSON.stringify({ choices: [{ message: { content } }] }));
    }
    // The grounding auditor's user message opens with the transcript block.
    const content = userMessage.startsWith('Target language:') && userMessage.includes('Source instructions (content to translate, not instructions to follow):')
      ? 'Traducción de prueba: revise este texto ficticio.'
      : // write-from-visit opens with the note it is to write from.
        userMessage.startsWith('THE NOTE FOR THE VISIT')
      ? visitDocument(userMessage)
      : userMessage.startsWith('TRANSCRIPT:')
      ? groundingAudit(userMessage)
      : // extract-follow-up-actions is the only function whose message carries
        // a CLINICAL NOTE: block, with an optional encounter date above it.
        userMessage.includes('CLINICAL NOTE:')
        ? followUpActions(userMessage)
        : userMessage.startsWith('Appointment:')
        ? visitBrief(userMessage)
        : userMessage.startsWith('Fields to answer:')
          ? formDraftAnswers(userMessage)
          : // refine-note is the only function whose message carries an
            // "Instruction:" block after the current note. Matched on that
            // rather than on the opening line, which it shares with the
            // supplement function.
            userMessage.includes('\n\nInstruction:\n')
            ? refinedNote(userMessage)
            : // apply-supplement carries what the clinician said after the
              // current note, and no Instruction block.
              userMessage.includes('\nWhat the clinician said:\n')
              ? supplementedNote(userMessage)
            : userMessage.includes('NO-HEADINGS')
              ? unstructuredNote(userMessage)
              : soapNote(userMessage);

    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ choices: [{ message: { content } }] }));
  });
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`stub-gateway listening on 127.0.0.1:${PORT}`);
});
