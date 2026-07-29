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
export interface AiFunctionSpec {
  model: string;
  systemPrompt: string;
  buildUserMessage: (body: Record<string, any>) => string;
  patientIdFrom: (body: Record<string, any>) => string | null;
  /** Response is streamed back to the client rather than buffered. */
  stream?: boolean;
  /** Ask the gateway for a JSON object response. */
  json?: boolean;
}

const FLASH = 'google/gemini-2.5-flash';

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
};

export function isAiFunction(name: string): name is keyof typeof AI_FUNCTIONS {
  return Object.hasOwn(AI_FUNCTIONS, name);
}
