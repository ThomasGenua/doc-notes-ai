import { Router, type Express } from 'express';
import { config } from '../config.js';
import { limiter } from '../middleware.js';
import { dataBoundaryRefusal, gatewayUrl } from '../ai/boundary.js';
import { chatModel, gatewayApiKey } from '../ai/providers.js';
import { chatFetch } from '../ai/canada-chat.js';
import { describeUpstreamFailure } from '../ai/upstreamFailure.js';
import { flashModel } from '../ai/models.js';

const GATEWAY = gatewayUrl();
// The same model registry.ts's FLASH names for the analogous authenticated
// function. Not imported from there: this route intentionally shares no code
// with ai/routes.ts beyond the gateway-call mechanics, because it shares
// none of that route's assumptions — there is no actor, no patient, no
// consent record, and the request body is a stranger's own words about
// themselves rather than chart content.
const MODEL = flashModel();

/** How long one gateway call may run before the caller gets a timeout. */
const REQUEST_TIMEOUT_MS = 20_000;

/**
 * The public, unauthenticated symptom checker.
 *
 * Everything else that sends content to the AI gateway in this codebase is
 * gated on an authenticated clinician, a named patient, and that patient's
 * own recorded consent (ai/consent.ts) — because it is chart content being
 * disclosed on somebody else's behalf. None of that applies here: the person
 * typing is describing themselves, voluntarily, to a tool that says on its
 * face what it is, the way they would to any public symptom-checker site.
 * There is no chart to disclose from and nobody to get consent from other
 * than the person already using the form.
 *
 * What still applies, deliberately, and in this order:
 * `PUBLIC_SYMPTOM_CHECKER_ENABLED`, then `AI_CLINICAL_FUNCTIONS_ENABLED`,
 * then `dataBoundaryRefusal()`. The public flag is its own switch because
 * this route reports possible conditions and an urgency to a member of the
 * public with no clinician in the loop. Sharing the pilot's clinical switch
 * would publish that the moment a deployment turned clinical functions on
 * for a signed-in clinician. Both have to be on, and the public one defaults
 * off.
 *
 * The emergency check below runs before the model is ever called, and is not
 * a downgrade from "AI-powered" — it is the same pre-filter every public
 * symptom checker runs, because a keyword match is a hard, auditable rule
 * and a model call is not, and the one branch where being wrong costs a life
 * is not the one to leave to an LLM's judgment alone.
 */
export function publicSymptomCheckerRoutes(app: Express): void {
  const router = Router();

  router.post(
    '/public/symptom-checker',
    limiter(config.SYMPTOM_CHECKER_REQUESTS_PER_MINUTE, 60_000),
    async (req, res) => {
      if (!config.PUBLIC_SYMPTOM_CHECKER_ENABLED) {
        return void res.status(403).json({
          error:
            'Public symptom checking is not offered. It stays off until a regulatory ' +
            'assessment says otherwise (PUBLIC_SYMPTOM_CHECKER_ENABLED).',
        });
      }

      const boundary = dataBoundaryRefusal();
      if (boundary) return void res.status(503).json({ error: boundary });

      if (!config.AI_CLINICAL_FUNCTIONS_ENABLED) {
        return void res.status(403).json({
          error:
            'This deployment does not offer AI health guidance yet. Clinical decision ' +
            'functions are disabled (AI_CLINICAL_FUNCTIONS_ENABLED).',
        });
      }

      const apiKey = gatewayApiKey();
      if (!apiKey) {
        req.log.error('AI_GATEWAY_API_KEY is not configured');
        return void res.status(503).json({ error: 'This service is not configured yet.' });
      }

      const parsed = parseBody(req.body);
      if (typeof parsed === 'string') return void res.status(400).json({ error: parsed });

      const emergency = matchEmergencyKeywords(parsed.symptoms);
      if (emergency) {
        req.log.info({ urgency: 'emergency', source: 'keyword_safety_check' }, 'symptom checker');
        return void res.json(emergencyResult(parsed.language));
      }

      let upstream: Response;
      try {
        upstream = await chatFetch(GATEWAY, {
          method: 'POST',
          headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ...chatModel(MODEL),
            messages: [
              { role: 'system', content: systemPrompt(parsed.language) },
              { role: 'user', content: userMessage(parsed) },
            ],
            tools: [{ type: 'function', function: REPORT_TOOL }],
            tool_choice: { type: 'function', function: { name: REPORT_TOOL.name } },
          }),
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        });
      } catch (cause) {
        const timedOut = cause instanceof Error && cause.name === 'TimeoutError';
        req.log.error({ err: cause }, 'symptom checker: gateway unreachable');
        return void res
          .status(timedOut ? 504 : 502)
          .json({ error: timedOut ? 'The service took too long to respond.' : 'AI service error' });
      }

      if (!upstream.ok) {
        if (upstream.status === 429) {
          return void res.status(429).json({ error: 'Rate limit exceeded. Please try again shortly.' });
        }
        req.log.error(await describeUpstreamFailure(upstream), 'symptom checker: gateway error');
        return void res.status(502).json({ error: 'AI service error' });
      }

      const data = (await upstream.json()) as {
        choices?: Array<{ message?: { tool_calls?: Array<{ function?: { arguments?: string } }> } }>;
      };
      const args = data.choices?.[0]?.message?.tool_calls?.[0]?.function?.arguments;
      if (!args) return void res.status(502).json({ error: 'AI did not return the expected result' });

      let reported: ReportedResult;
      try {
        reported = validateReportedResult(JSON.parse(args));
      } catch {
        return void res.status(502).json({ error: 'AI returned an unexpected result shape' });
      }

      req.log.info({ urgency: reported.urgency, source: 'ai' }, 'symptom checker');
      res.json({ ...reported, emergency: reported.urgency === 'emergency', source: 'ai' });
    },
  );

  app.use(router);
}

// --------------------------------------------------------------- request

type AgeRange = (typeof AGE_RANGES)[number];
const AGE_RANGES = ['under_2', '2_12', '13_17', '18_39', '40_64', '65_plus'] as const;
type Sex = (typeof SEXES)[number];
const SEXES = ['female', 'male', 'intersex', 'prefer_not_to_say'] as const;
type Language = 'en' | 'fr';

interface ParsedRequest {
  symptoms: string;
  ageRange: AgeRange | null;
  sex: Sex | null;
  durationDays: number | null;
  language: Language;
}

/** Returns the parsed, trimmed request, or a string naming what is wrong. */
function parseBody(body: unknown): ParsedRequest | string {
  const b = (body ?? {}) as Record<string, unknown>;

  const symptoms = typeof b.symptoms === 'string' ? b.symptoms.trim() : '';
  if (symptoms.length < 3) return 'Describe your symptoms in a few words first.';
  if (symptoms.length > 2000) return 'That description is too long — 2000 characters or fewer.';

  const ageRange =
    typeof b.ageRange === 'string' && (AGE_RANGES as readonly string[]).includes(b.ageRange)
      ? (b.ageRange as AgeRange)
      : null;
  const sex =
    typeof b.sex === 'string' && (SEXES as readonly string[]).includes(b.sex) ? (b.sex as Sex) : null;
  const durationDays =
    typeof b.durationDays === 'number' && Number.isInteger(b.durationDays) && b.durationDays >= 0
      ? Math.min(b.durationDays, 3650)
      : null;
  const language: Language = b.language === 'fr' ? 'fr' : 'en';

  return { symptoms, ageRange, sex, durationDays, language };
}

// ------------------------------------------------------- emergency check

/**
 * Phrases that short-circuit straight to "seek emergency care", in both of
 * the tool's languages. Deliberately blunt substring matching: a false
 * positive costs a page telling someone who is fine to consider urgent care,
 * which is the safe direction to be wrong in. A false negative is not fully
 * preventable by any fixed list, which is why the model is separately
 * instructed to set urgency to 'emergency' itself — this is a floor, not the
 * only check.
 */
const EMERGENCY_PHRASES = [
  // Cardiac / respiratory
  'chest pain', 'crushing pain', "can't breathe", 'cannot breathe', 'difficulty breathing',
  'douleur thoracique', 'ne peux pas respirer', 'difficulté à respirer',
  // Stroke
  'face drooping', 'facial drooping', 'slurred speech', 'sudden confusion', 'sudden numbness',
  'visage affaissé', 'élocution', 'confusion soudaine', 'engourdissement soudain',
  // Bleeding / trauma / anaphylaxis
  'severe bleeding', "won't stop bleeding", 'uncontrolled bleeding', 'anaphylaxis', 'throat closing',
  'saignement grave', 'saignement incontrôlé', 'anaphylaxie', 'gorge qui se ferme',
  // Neurological / consciousness
  'unresponsive', 'unconscious', 'seizure', 'convulsion', 'worst headache of my life',
  'ne répond pas', 'inconscient', 'pire mal de tête de ma vie',
  // Mental health crisis
  'suicidal', 'want to die', 'kill myself', 'overdose', 'suicidaire', 'envie de mourir', 'me tuer',
] as const;

function matchEmergencyKeywords(symptoms: string): boolean {
  const lowered = symptoms.toLowerCase();
  return EMERGENCY_PHRASES.some((phrase) => lowered.includes(phrase));
}

function emergencyResult(language: Language) {
  const text =
    language === 'fr'
      ? 'Cela pourrait être une urgence médicale. Appelez le 911 (ou votre numéro d’urgence local) ou rendez-vous immédiatement aux urgences les plus proches.'
      : 'This could be a medical emergency. Call 911 (or your local emergency number) or go to the nearest emergency department immediately.';
  return {
    emergency: true,
    urgency: 'emergency' as const,
    possibleConditions: [],
    recommendedSpecialty: language === 'fr' ? 'Urgences' : 'Emergency department',
    adviceText: text,
    redFlags: [text],
    source: 'keyword_safety_check' as const,
  };
}

// ---------------------------------------------------------------- prompt

function systemPrompt(language: Language): string {
  const languageLine =
    language === 'fr'
      ? 'Répondez entièrement en français.'
      : 'Respond entirely in English.';

  return `You are a public health information assistant on a Canadian clinical platform, talking directly to a member of the public who has no clinician present. You are not a doctor and you cannot diagnose anyone. Your entire response must be one call to report_possible_conditions.

Rules, all of them mandatory:
1. If anything in the description suggests a medical emergency (chest pain, severe difficulty breathing, stroke signs, uncontrolled bleeding, anaphylaxis, unresponsiveness, suicidal intent, or similar), set urgency to "emergency" and make adviceText tell them to call 911 or go to the nearest emergency department immediately. possibleConditions may be empty in that case.
2. Never name a specific prescription medication, dosage, or procedure.
3. Never claim certainty. Every possible condition is a "could be", never a "you have".
4. List at most 4 possibleConditions, most to least likely, each with a short, plain-language whyThisMightFit (no jargon) and a whatToWatchFor sign that means the person should seek care sooner.
5. recommendedSpecialty must be an ordinary specialty name a person could search for, such as "family doctor", "dermatologist", or "ENT specialist". "Family doctor" is always a safe default when unsure.
6. adviceText is one to three plain sentences of next-step guidance matching the urgency level.
7. Never invent a statistic, citation, or named study.
8. If the description is too vague to say anything useful, say so plainly in adviceText, set urgency to "routine", and recommend seeing a family doctor to discuss it in person.
${languageLine}`;
}

function userMessage(parsed: ParsedRequest): string {
  const lines = [`Symptoms described: ${parsed.symptoms}`];
  lines.push(`Age range: ${parsed.ageRange ?? 'not provided'}`);
  lines.push(`Sex: ${parsed.sex ?? 'not provided'}`);
  lines.push(
    `Duration: ${parsed.durationDays === null ? 'not provided' : `${parsed.durationDays} day(s)`}`,
  );
  return lines.join('\n');
}

const REPORT_TOOL = {
  name: 'report_possible_conditions',
  description:
    'Reports possible conditions and next-step guidance for a member of the public describing ' +
    'their own symptoms. Informational only — never a diagnosis.',
  parameters: {
    type: 'object',
    properties: {
      urgency: { type: 'string', enum: ['emergency', 'urgent', 'routine', 'self_care'] },
      possibleConditions: {
        type: 'array',
        maxItems: 4,
        items: {
          type: 'object',
          properties: {
            name: { type: 'string' },
            likelihood: { type: 'string', enum: ['high', 'moderate', 'low'] },
            whyThisMightFit: { type: 'string' },
            whatToWatchFor: { type: 'string' },
          },
          required: ['name', 'likelihood', 'whyThisMightFit', 'whatToWatchFor'],
        },
      },
      recommendedSpecialty: { type: 'string' },
      adviceText: { type: 'string' },
      redFlags: { type: 'array', items: { type: 'string' } },
    },
    required: ['urgency', 'possibleConditions', 'recommendedSpecialty', 'adviceText', 'redFlags'],
  },
};

// --------------------------------------------------------------- response

interface ReportedResult {
  urgency: 'emergency' | 'urgent' | 'routine' | 'self_care';
  possibleConditions: Array<{
    name: string;
    likelihood: 'high' | 'moderate' | 'low';
    whyThisMightFit: string;
    whatToWatchFor: string;
  }>;
  recommendedSpecialty: string;
  adviceText: string;
  redFlags: string[];
}

const URGENCIES = new Set(['emergency', 'urgent', 'routine', 'self_care']);
const LIKELIHOODS = new Set(['high', 'moderate', 'low']);

/**
 * The model is asked for this shape through function-calling, which is more
 * reliable than free-text JSON but is still a model's output, not a compiler
 * guarantee. Anything malformed is refused with a 502 rather than passed
 * through partially validated — a page rendering `undefined.map` is a worse
 * failure than an honest "AI returned an unexpected result".
 */
function validateReportedResult(raw: unknown): ReportedResult {
  const r = raw as Record<string, unknown>;
  if (!URGENCIES.has(r.urgency as string)) throw new Error('bad urgency');
  if (typeof r.recommendedSpecialty !== 'string') throw new Error('bad specialty');
  if (typeof r.adviceText !== 'string') throw new Error('bad advice');
  if (!Array.isArray(r.redFlags) || !r.redFlags.every((f) => typeof f === 'string')) {
    throw new Error('bad redFlags');
  }
  if (!Array.isArray(r.possibleConditions)) throw new Error('bad possibleConditions');

  const possibleConditions = r.possibleConditions.slice(0, 4).map((c) => {
    const cond = c as Record<string, unknown>;
    if (typeof cond.name !== 'string') throw new Error('bad condition name');
    if (!LIKELIHOODS.has(cond.likelihood as string)) throw new Error('bad likelihood');
    if (typeof cond.whyThisMightFit !== 'string') throw new Error('bad whyThisMightFit');
    if (typeof cond.whatToWatchFor !== 'string') throw new Error('bad whatToWatchFor');
    return {
      name: cond.name,
      likelihood: cond.likelihood as 'high' | 'moderate' | 'low',
      whyThisMightFit: cond.whyThisMightFit,
      whatToWatchFor: cond.whatToWatchFor,
    };
  });

  return {
    urgency: r.urgency as ReportedResult['urgency'],
    possibleConditions,
    recommendedSpecialty: r.recommendedSpecialty,
    adviceText: r.adviceText,
    redFlags: r.redFlags,
  };
}
