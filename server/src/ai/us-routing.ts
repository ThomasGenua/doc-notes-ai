import { isIP } from 'node:net';
import { privateAddress, selfHostedAgent } from './self-hosted.js';
import pino from 'pino';
import type { CodingJurisdiction } from './codingJurisdiction.js';

const audit = pino({ base: null });
const defaults = ['aws-bedrock', 'aws-transcribe', 'self-hosted-openai'];
const known = [...defaults, 'openai-direct', 'anthropic-direct', 'lovable', 'deepgram', 'deepseek', 'ollama-cloud'];
type Operation = 'chat' | 'transcription';
export type Env = NodeJS.ProcessEnv;

export function allowedProviders(raw: string | undefined): Set<string> {
  return new Set(raw === undefined ? defaults : raw.split(',').map(id => id.trim()).filter(Boolean));
}

export class RoutingRefusal extends Error {
  readonly status = 503;
  readonly operation: string;
  readonly provider: string;
  log() {
    audit.warn({event:'us_phi_route_refused',operation:this.operation,provider:this.provider}, 'US provider policy refused transfer');
  }
  constructor(operation: string, provider: string, remedy: string) {
    super(`US practice ${operation} is blocked (${provider}). ${remedy}`);
    this.operation = operation;
    this.provider = provider;
  }
}

export function resolveUsRoute(country: CodingJurisdiction, operation: Operation, env: Env = process.env) {
  if (country !== 'US') return null;
  const selector = operation === 'chat' ? 'US_PHI_CHAT_PROVIDER' : 'US_PHI_TRANSCRIBE_PROVIDER';
  const id = env[selector]?.trim() || 'unset';
  function refuse(reason: string): never {
    throw new RoutingRefusal(operation, known.includes(id) || id === 'unset' ? id : 'unknown provider',
      reason + ` Review ${selector} and US_PHI_ALLOWED_PROVIDERS.`);
  }
  if (!allowedProviders(env.US_PHI_ALLOWED_PROVIDERS).has(id)) refuse('Choose an allowed provider for this operation.');
  if (operation === 'transcription' && id !== 'aws-transcribe') refuse('Select aws-transcribe for audio.');
  if (id === 'aws-bedrock' || id === 'aws-transcribe') {
    if (id === 'aws-transcribe' && operation !== 'transcription') refuse('Select a chat provider.');
    const region = env.US_PHI_AWS_REGION?.trim();
    if (!region || !/^us-(east|west)-[12]$/.test(region)) return refuse('Set US_PHI_AWS_REGION to the assessed US region.');
    const model = env.US_BEDROCK_MODEL?.trim();
    if (id === 'aws-bedrock' && (!model || !/^[a-z0-9-]+\.[a-zA-Z0-9.:-]+$/.test(model) || /^(us|eu|apac|global)\./.test(model))) return refuse('Set US_BEDROCK_MODEL to an assessed regional base model ID.');
    return { id, region, model: model || '' } as const;
  }
  if (id === 'self-hosted-openai') {
    let url: URL;
    try { url = new URL(env.US_SELF_HOSTED_BASE_URL ?? ''); }
    catch { return refuse('Set US_SELF_HOSTED_BASE_URL to the private inference endpoint.'); }
    if (!['https:','http:'].includes(url.protocol) || url.username || url.password || url.hash || url.search) return refuse('Configure a credential-free HTTPS US_SELF_HOSTED_BASE_URL.');
    const hostname = url.hostname.replace(/^\[|\]$/g,'');
    if (isIP(hostname) && !privateAddress(hostname)) return refuse('Use a private address for US_SELF_HOSTED_BASE_URL.');
    const loopback = hostname === 'localhost' || hostname === '::1' || (isIP(hostname) === 4 && hostname.startsWith('127.'));
    if (url.protocol === 'http:' && !loopback && env.US_SELF_HOSTED_ALLOW_HTTP !== 'true') {
      return refuse('Use HTTPS. A documented private-network exception requires US_SELF_HOSTED_ALLOW_HTTP=true.');
    }
    let agent;
    try { agent = selfHostedAgent(env.US_SELF_HOSTED_CA_FILE?.trim() || ''); }
    catch { return refuse('Set US_SELF_HOSTED_CA_FILE to a readable PEM trust bundle.'); }
    const model = env.US_SELF_HOSTED_MODEL?.trim();
    if (!model || /:cloud$/i.test(model)) return refuse('Set US_SELF_HOSTED_MODEL to a locally served model.');
    return { id, model, url: url.href.replace(/\/$/, '') + '/chat/completions', key: env.US_SELF_HOSTED_API_KEY?.trim() || '', agent } as const;
  }
  if (id === 'anthropic-direct' || id === 'openai-direct') {
    const prefix = id === 'anthropic-direct' ? 'US_ANTHROPIC' : 'US_OPENAI';
    const key = env[prefix + '_API_KEY']?.trim(), model = env[prefix + '_MODEL']?.trim();
    if (!key || !model) return refuse(`Set ${prefix}_MODEL and ${prefix}_API_KEY after contract review.`);
    const url = id === 'anthropic-direct' ? 'https://api.anthropic.com/v1/messages' : 'https://api.openai.com/v1/chat/completions';
    return { id, url, key, model } as const;
  }
  return refuse('This provider has no US adapter.');
}
export type UsRoute = NonNullable<ReturnType<typeof resolveUsRoute>>;
