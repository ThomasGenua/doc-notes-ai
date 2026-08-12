/**
 * The 23 Deno edge functions collapse into one handler plus this registry.
 * Almost all of them did the same three things — validate the caller, build a
 * prompt, proxy to the AI gateway — differing only in prompt and model, which
 * is data rather than code.
 *
 * `patientIdFrom` is what makes the disclosure audit possible: it tells the
 * handler which patient's information is about to leave the system, so the
 * audit row names them. Functions that genuinely have no patient in scope
 * return null and are logged with a null patient rather than not logged.
 */
/** A gateway "content" value: plain text, or vision blocks for image input. */
export type MessageContent =
  | string
  | Array<
      | { type: 'text'; text: string }
      | { type: 'image_url'; image_url: { url: string } }
    >;

export interface AiFunctionSpec {
  model: string;
  systemPrompt: string;
  /**
   * Returns the content of the user message. A string for plain-text prompts;
   * an array of blocks for vision input (ocr-chart-import). Returning an empty
   * string signals "nothing to send" and the route rejects the request before
   * it reaches the gateway.
   */
  buildUserMessage: (body: Record<string, any>) => MessageContent;
  patientIdFrom: (body: Record<string, any>) => string | null;
  /** Response is streamed back to the client rather than buffered. */
  stream?: boolean;
  /** Ask the gateway for a JSON object response. */
  json?: boolean;
  /** Use a tool call rather than free-text/JSON-object output. */
  tool?: { name: string; description: string; parameters: Record<string, any> };
}

const FLASH = 'google/gemini-2.5-flash';
const PRO = 'google/gemini-2.5-pro';

export const AI_FUNCTIONS: Record<string, AiFunctionSpec> = {
  'medical-chat': {
    model: FLASH,
    stream: true,
    systemPrompt: `You are an AI clinical assistant for physicians, providing evidence-based information to support clinical decision-making.

Guidelines:
1. Always recommend verification against current clinical guidelines
2. Note when specialist consultation may be appropriate
3. Consider patient-specific factors (age, comorbidities, allergies)
4. Cite evidence levels; cite guideline bodies (ACC/AHA, JNC, IDSA) where relevant
5. Be concise but thorough, using clear headers and bullets
6. Acknowledge the limits of your training data

Your responses are clinical decision support only. The treating physician is responsible for all care decisions.`,
    buildUserMessage: (b) => String(b.message ?? ''),
    patientIdFrom: (b) => b.patientContext?.id ?? null,
  },

  'voice-to-note': {
    model: FLASH,
    systemPrompt: `You are a medical transcription AI. Convert the physician's encounter transcript into a structured SOAP note with SUBJECTIVE, OBJECTIVE, ASSESSMENT and PLAN sections.

- Extract all clinically relevant information from the transcript
- Use standard medical abbreviations
- Where information for a section is absent, write "Not documented" rather than inventing it
- Include pertinent positives and negatives
- Add ICD-10 codes in ASSESSMENT where you are confident of them`,
    buildUserMessage: (b) => {
      const ctx = b.patientContext;
      const header = ctx
        ? `Patient Context:\n- Name: ${ctx.name ?? 'Unknown'}\n- Age: ${ctx.age ?? 'Unknown'}\n- Known Allergies: ${ctx.allergies?.join(', ') || 'None documented'}\n- Current Medications: ${ctx.medications?.join(', ') || 'None documented'}\n- Active Problems: ${ctx.problems?.join(', ') || 'None documented'}\n\n`
        : '';
      return `${header}Convert the following transcript into a SOAP note:\n\n${b.transcript}`;
    },
    patientIdFrom: (b) => b.patientContext?.id ?? null,
  },

  'differential-diagnosis': {
    model: FLASH,
    json: true,
    systemPrompt: `You are a clinical decision support system for physicians. Generate differential diagnoses from the presented symptoms and patient context.

Return ONLY a JSON object:
{
  "differentials": [
    { "name": "...", "probability": "high|moderate|low", "reasoning": "...",
      "redFlags": ["..."], "suggestedWorkup": ["..."] }
  ],
  "citations": [ { "n": 1, "title": "...", "source": "...", "url": "..." } ]
}

Provide 3-5 diagnoses ranked by probability, including at least one "can't miss" diagnosis even at low probability. Cite only sources you are confident exist; never fabricate a PMID, DOI or URL.`,
    buildUserMessage: (b) =>
      `SYMPTOMS AND FINDINGS:\n${b.symptoms}\n\n${b.patientContext ?? ''}`,
    patientIdFrom: (b) => b.patientId ?? null,
  },

  'treatment-suggestions': {
    model: FLASH,
    json: true,
    systemPrompt: `You are a clinical decision support AI. Produce evidence-based treatment suggestions for the patient described.

Consider medication adjustments, labs/imaging, preventive care due, referrals, lifestyle changes and monitoring. Account for drug interactions with current medications, documented allergies, and patient demographics. Flag urgent recommendations.

Return ONLY a JSON object:
{ "suggestions": "markdown with inline [1][2] citations",
  "citations": [ { "n": 1, "title": "...", "source": "...", "url": "..." } ] }

Cite only real guidelines or landmark trials. Never fabricate identifiers.`,
    buildUserMessage: (b) => {
      const p = b.patient ?? {};
      return `Patient Information:
- Name: ${p.name ?? 'Unknown'}
- Age: ${p.age ?? 'Unknown'}
- Gender: ${p.gender ?? 'Unknown'}

Allergies: ${p.allergies?.join(', ') || 'No known allergies'}
Active Problems: ${p.problems?.join(', ') || 'None documented'}
Current Medications: ${p.medications?.join(', ') || 'None documented'}
Recent Labs: ${(p.recentLabs ?? []).map((l: any) => `${l.name}: ${l.value} ${l.unit ?? ''}${l.isAbnormal ? ' (ABNORMAL)' : ''}`).join('; ') || 'None'}

${b.extraContext ? `Additional context from clinician:\n${b.extraContext}` : ''}`;
    },
    patientIdFrom: (b) => b.patient?.id ?? null,
  },

  'clinical-decision-support': {
    model: FLASH,
    json: true,
    systemPrompt: `You are a clinical decision support assistant. Given a patient's context, provide evidence-based guideline recommendations grouped under: Screening & Prevention, Medication Management, Monitoring & Follow-up, Patient Education.

Return ONLY a JSON object:
{ "recommendations": "markdown with inline [1][2] citations",
  "citations": [ { "n": 1, "title": "...", "source": "...", "url": "..." } ] }

Cite only sources you are confident exist. Never fabricate identifiers.`,
    buildUserMessage: (b) => {
      const c = b.patientContext ?? {};
      return `Patient Context:
Allergies: ${(c.allergies ?? []).join(', ') || 'None documented'}
Current Medications: ${(c.medications ?? []).join(', ') || 'None documented'}
Active Problems: ${(c.problems ?? []).join(', ') || 'None documented'}
Recent Labs: ${(c.recentLabs ?? []).map((l: any) => `${l.name}: ${l.value} ${l.unit ?? ''}`).join(', ') || 'None available'}

${b.extraContext ? `Additional context:\n${b.extraContext}` : ''}`;
    },
    patientIdFrom: (b) => b.patientContext?.id ?? null,
  },

  'clinical-documentation': {
    model: FLASH,
    json: true,
    systemPrompt: `You are a Clinical Documentation Improvement specialist. Analyse the note for specificity gaps, undiagnosed conditions mentioned in passing, HCC/RAF-relevant conditions, and ICD-10 coding opportunities.

Return ONLY: { "suggestions": [ { "type": "specificity|missing_diagnosis|hcc|coding", "severity": "info|warning|critical", "current": "...", "suggested": "...", "rationale": "...", "icd10": "..." } ] }

Return an empty array if the documentation is already complete and well-coded.`,
    buildUserMessage: (b) => `Analyse this clinical note:\n\n${b.noteContent}`,
    patientIdFrom: (b) => b.patientId ?? null,
  },

  'ai-coding-suggestions': {
    model: FLASH,
    json: true,
    systemPrompt: `You are an expert medical coder specialising in ICD-10-CM and CPT. Suggest accurate, specific codes with confidence levels.

Return ONLY: { "icd10_codes": [ { "code","description","confidence","rationale" } ],
               "cpt_codes":   [ { "code","description","confidence","rationale" } ] }`,
    buildUserMessage: (b) =>
      `Chief Complaint: ${b.chiefComplaint ?? 'Not specified'}\nDiagnosis: ${b.diagnosis ?? 'Not specified'}\n\nClinical Note:\n${b.noteText}`,
    patientIdFrom: (b) => b.patientId ?? null,
  },

  'drug-interaction': {
    model: FLASH,
    json: true,
    systemPrompt: `You are a clinical pharmacist. Check for interactions between the listed drugs and be accurate about severity.

Return ONLY: { "noInteractions": boolean, "interactions": [ { "drugs": ["a","b"], "severity": "major|moderate|minor", "description": "...", "recommendation": "..." } ] }`,
    buildUserMessage: (b) =>
      `Check for interactions between: ${(b.medications ?? []).join(', ')}`,
    patientIdFrom: (b) => b.patientId ?? null,
  },

  'icd-lookup': {
    model: FLASH,
    json: true,
    systemPrompt: `You are a medical coding assistant. Return only valid JSON.`,
    buildUserMessage: (b) =>
      b.type === 'cpt'
        ? `Return 5-10 relevant CPT procedure codes for: "${b.query}". Return JSON: { "results": [ { "code","description","category" } ] }`
        : `Return 5-10 relevant ICD-10 diagnosis codes for: "${b.query}". Return JSON: { "results": [ { "code","description","category" } ] }`,
    // A code lookup is a clinical term, not patient information.
    patientIdFrom: () => null,
  },

  'draft-message-reply': {
    model: FLASH,
    systemPrompt: `You draft brief, professional patient portal replies for a clinician. 2-4 sentences. Empathetic, clear, no medical advice beyond what's safe in writing. End with a clear next step.`,
    buildUserMessage: (b) => {
      const tonePrefix = b.tone ? `(Tone: ${b.tone}) ` : '';
      return `${tonePrefix}Subject: ${b.subject}\n\nPatient message:\n${b.content}`;
    },
    // The portal message this drafts a reply to isn't necessarily about the
    // sender's own chart in a way the body identifies a patient_id for; no
    // patient context is transmitted beyond the message text itself.
    patientIdFrom: () => null,
  },

  'evidence-search': {
    model: PRO,
    json: true,
    systemPrompt: `You are an evidence-based clinical literature assistant for licensed physicians. Answer clinical questions with concise, guideline-anchored synthesis.

REQUIREMENTS:
- Cite primary literature and major guidelines: NEJM, JAMA, Lancet, BMJ, Annals, Cochrane, USPSTF, ACC/AHA, ADA, KDIGO, IDSA, GOLD, GINA, etc.
- Use numbered inline citations like [1], [2] in the answer text.
- Only cite sources you are confident exist (real trials, real guidelines, real landmark papers). Prefer PubMed/PMID or DOI URLs. Do NOT fabricate PMIDs, DOIs, or URLs.
- If uncertain about a specific citation, say so and cite the guideline body instead of inventing a paper.
- Keep the answer under 400 words. Use markdown headings and bullet points.

Return ONLY a JSON object: { "answer": "markdown with inline [1][2] citations", "citations": [ { "n": 1, "title": "...", "source": "...", "url": "..." } ] }`,
    buildUserMessage: (b) => {
      const SOURCE_INSTR: Record<string, string> = {
        guideline: 'Restrict citations to major clinical practice guidelines (USPSTF, ACC/AHA, ADA, KDIGO, IDSA, GOLD, GINA, NICE, ESC, etc.). Do NOT cite individual trials unless directly referenced by the guideline.',
        trial: 'Restrict citations to primary clinical trials (RCTs, landmark trials). Do NOT cite guidelines or narrative reviews.',
        'meta-analysis': 'Restrict citations to systematic reviews and meta-analyses (Cochrane, JAMA/NEJM meta-analyses).',
        review: 'Restrict citations to peer-reviewed narrative or scoping reviews.',
      };
      const STUDY_INSTR: Record<string, string> = {
        rct: 'Prioritize randomized controlled trials.',
        cohort: 'Prioritize prospective/retrospective cohort studies.',
        'case-control': 'Prioritize case-control studies.',
        'cross-sectional': 'Prioritize cross-sectional studies.',
        'systematic-review': 'Prioritize systematic reviews.',
        'meta-analysis': 'Prioritize meta-analyses.',
      };

      const filters = b.filters ?? {};
      const filterLines: string[] = [];
      if (filters.sourceType && filters.sourceType !== 'any' && SOURCE_INSTR[filters.sourceType]) {
        filterLines.push(`SOURCE FILTER: ${SOURCE_INSTR[filters.sourceType]}`);
      }
      if (filters.studyType && filters.studyType !== 'any' && STUDY_INSTR[filters.studyType]) {
        filterLines.push(`STUDY DESIGN FILTER: ${STUDY_INSTR[filters.studyType]}`);
      }
      if (filters.yearFrom || filters.yearTo) {
        const from = filters.yearFrom ?? 1950;
        const to = filters.yearTo ?? new Date().getFullYear();
        filterLines.push(
          `YEAR RANGE FILTER: Only cite sources published between ${from} and ${to}. Exclude anything outside this range even if landmark; if the best evidence is outside this window, say so explicitly.`,
        );
      }
      const filterBlock = filterLines.length ? `\n\nUSER FILTERS (MUST honor):\n${filterLines.join('\n')}` : '';

      const base = b.patientContext
        ? `Patient context:\n${b.patientContext}\n\nClinical question: ${b.question}`
        : `Clinical question: ${b.question}`;
      return base + filterBlock;
    },
    patientIdFrom: (b) => b.patientId ?? null,
  },

  'regenerate-soap-from-transcript': {
    model: FLASH,
    systemPrompt: `You are a clinical documentation assistant. Convert the provided visit transcript into a structured SOAP note.
Use these sections in order, each on its own line prefixed with the header:
Subjective:
Objective:
Assessment:
Plan:
Keep language clinical, concise, and faithful to the transcript. Do NOT invent findings, vitals, or diagnoses that are not stated or clearly implied.`,
    buildUserMessage: (b) =>
      `Patient: ${b.patientName || 'Unknown'}\nChief Complaint: ${b.chiefComplaint || 'Not specified'}\n\nTranscript:\n${b.transcript}`,
    patientIdFrom: (b) => b.patientId ?? null,
  },

  /**
   * Speaker attribution inferred from the transcript's language, not from the
   * audio — neither dictation path produces speaker-separated output, and the
   * gateway exposes no acoustic diarization. The labels are a reading of the
   * text and the UI presents them as approximate.
   */
  'diarize-transcript': {
    model: FLASH,
    json: true,
    systemPrompt: `You are a medical transcription editor. You are given the raw transcript of a clinical encounter, captured from a single microphone with no speaker separation.

Split it into consecutive speaker turns.

Return ONLY: { "turns": [ { "speaker": "clinician" | "patient" | "other", "text": "..." } ] }

Rules:
- "clinician" for the physician, nurse, or other care team member: history-taking questions, exam narration, counselling, plan statements.
- "patient" for the person being seen: symptom reports, history, questions about their own care.
- "other" for a family member, caregiver, or interpreter when the transcript makes that clear. Do not guess "other" — prefer "patient" or "clinician" when uncertain.
- Preserve the original wording exactly. Do not paraphrase, correct grammar, summarise, or add content. You are only inserting turn boundaries and labels.
- Every word of the input must appear in exactly one turn, in the original order.
- Merge consecutive turns by the same speaker into one turn.
- If the transcript is clearly a single-speaker dictation rather than a conversation, return one turn with speaker "clinician".`,
    buildUserMessage: (b) => `Transcript:\n\n${b.transcript ?? ''}`,
    patientIdFrom: (b) => b.patientId ?? null,
  },

  /**
   * Checks a generated note against the transcript it was generated from.
   *
   * voice-to-note is instructed to write "Not documented" rather than invent,
   * and nothing ever checked whether it complied. That instruction is a
   * request, not a control — the same gap verify-citations was built to close
   * for references, except a fabricated finding in a SOAP note is worse than a
   * fabricated citation: the note is the legal record of the encounter, it gets
   * signed, and downstream coding and care decisions read it as fact.
   *
   * The classification has four values rather than a supported/unsupported
   * boolean because a SOAP note legitimately contains material the transcript
   * does not:
   *
   *   supported    — stated in the transcript.
   *   chart        — not said aloud, but present in the patient context that
   *                  was injected into generation (allergies, medications,
   *                  problems). Correct content; flagging it would train the
   *                  clinician to dismiss the whole panel.
   *   unsupported  — in neither. The model produced it.
   *   contradicted — the transcript says something materially different. Rarer
   *                  than unsupported and much worse, so it is ranked first.
   *
   * Advisory, like citation verification. It runs on the model's own reading of
   * the transcript, so it can miss things and can flag a correct paraphrase; it
   * is a prompt to re-read a specific line before signing, not a gate.
   */
  'verify-note-grounding': {
    model: PRO,
    json: true,
    systemPrompt: `You are a clinical documentation auditor. You are given the transcript of an encounter, the chart context available when the note was written, and a generated SOAP note. Determine which assertions in the note are supported by those sources.

Return ONLY: { "claims": [ { "text": "...", "section": "subjective|objective|assessment|plan|other", "status": "supported|chart|unsupported|contradicted", "evidence": "..." } ] }

Method:
- Extract every clinically meaningful assertion in the note: symptoms, findings, measurements, diagnoses, medications, doses, instructions, follow-up intervals.
- Classify each one:
  - "supported": the transcript states it, including as an obvious paraphrase.
  - "chart": the transcript does not state it, but the chart context does.
  - "unsupported": neither source contains it.
  - "contradicted": a source states something materially different — a different dose, side, duration, negation, or number.
- "evidence" must be a VERBATIM quote from the transcript or chart context for "supported", "chart" and "contradicted". For "unsupported" set it to "".

Rules:
- Never quote text that does not appear in the sources. If you cannot find a quote, the status is "unsupported".
- Do not report section headings, "Not documented" placeholders, or boilerplate as claims.
- A clinical negation is an assertion: "no chest pain" is supported only if absence was actually discussed.
- Numbers, doses, frequencies, laterality and durations are where transcription and generation errors land. Check them literally rather than for plausibility.
- Report every unsupported and contradicted assertion you find. Omitting one defeats the purpose of the check; a false positive only costs the clinician a glance.`,
    buildUserMessage: (b) => {
      // Both sources are required. Returning '' routes this through the
      // handler's existing "Nothing to send" check rather than asking the model
      // to audit a note against an empty transcript, which would classify the
      // entire note as unsupported and read as a catastrophic result.
      const transcript = String(b.transcript ?? '').trim();
      const note = String(b.note ?? '').trim();
      if (!transcript || !note) return '';

      const chart = String(b.chartContext ?? '').trim();
      return [
        'TRANSCRIPT:',
        transcript,
        '',
        'CHART CONTEXT AVAILABLE WHEN THE NOTE WAS WRITTEN:',
        chart || '(none supplied)',
        '',
        'GENERATED NOTE:',
        note,
      ].join('\n');
    },
    patientIdFrom: (b) => b.patientId ?? null,
  },
};

/**
 * ocr-chart-import needs a vision content block rather than a plain string, so
 * it is assembled here instead of as a plain registry literal — an image is
 * not representable as the `MessageContent` union's string branch alone.
 */
AI_FUNCTIONS['ocr-chart-import'] = {
  model: FLASH,
  json: true,
  systemPrompt: `You are a medical records OCR + extraction engine.
Given an image of a scanned medical chart, extract the structured clinical content.
Return ONLY valid JSON matching this schema:
{
  "raw_text": string,
  "demographics": { "name"?: string, "dob"?: string, "mrn"?: string },
  "problems":   [ { "description": string, "icd10"?: string } ],
  "medications":[ { "name": string, "dosage"?: string, "frequency"?: string } ],
  "allergies":  [ { "allergen": string, "reaction"?: string } ],
  "vitals":     [ { "label": string, "value": string } ],
  "notes":      string
}
If a field is unknown, omit it. Do not invent data.`,
  buildUserMessage: (b) => {
    if (!b.imageBase64) return '';
    const dataUrl = `data:${b.mimeType || 'image/png'};base64,${b.imageBase64}`;
    return [
      { type: 'text', text: 'Extract structured chart data from this scanned page.' },
      { type: 'image_url', image_url: { url: dataUrl } },
    ];
  },
  // The scanned page routinely carries identifiers, but the patient is not yet
  // known to the system at import time — there is nothing to attribute to.
  patientIdFrom: () => null,
};

/**
 * analyze-denial has two distinct system prompts and output shapes depending
 * on `mode`, which the generic single-prompt registry entry cannot express.
 * Overwritten here with a spec whose systemPrompt/buildUserMessage close over
 * the request body — resolved once per request in ai/routes.ts via
 * `resolveSpec()`.
 */
export function resolveSpec(name: string, body: Record<string, any>): AiFunctionSpec {
  if (name !== 'analyze-denial') return AI_FUNCTIONS[name]!;

  const isAppeal = body.mode === 'appeal';
  return {
    model: FLASH,
    json: true,
    systemPrompt: isAppeal
      ? `You are a US medical billing specialist. Given a denied claim, write a concise, professional appeal letter body (3-5 short paragraphs) that:
1) Identifies the claim and the denial reason
2) Argues why the claim should be reconsidered (medical necessity, correct coding, timely filing, authorization on file, etc.)
3) References any supporting documentation the practice should attach
4) Requests reprocessing with a clear next step
Return JSON: { "rootCause": string, "correctiveAction": string, "appealLetter": string, "suggestedAttachments": string[] }. No prose outside the JSON.`
      : `You are a US medical billing specialist. Given a claim with pre-submission scrubber issues, return JSON with:
{ "rootCause": string, "correctiveAction": string (1-2 sentences), "suggestedFields": { [field: string]: string }, "riskLevel": "low"|"medium"|"high" }. No prose outside the JSON.`,
    buildUserMessage: () =>
      isAppeal
        ? `Payer: ${body.payerName ?? 'Unknown'}\nDenial code: ${body.denialCode ?? 'N/A'}\nDenial reason: ${body.denialReason}\nClaim: ${JSON.stringify(body.claim ?? {}, null, 2)}`
        : `Scrubber issues:\n- ${(body.issues ?? []).join('\n- ')}\n\nClaim: ${JSON.stringify(body.claim ?? {}, null, 2)}`,
    patientIdFrom: () => null,
  };
}

/** Names resolved dynamically (per-request) rather than as a fixed literal. */
const DYNAMIC_FUNCTIONS = new Set(['analyze-denial']);

export function isAiFunction(name: string): boolean {
  return Object.hasOwn(AI_FUNCTIONS, name) || DYNAMIC_FUNCTIONS.has(name);
}
