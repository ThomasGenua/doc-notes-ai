import {
  AI_CHAT_TIMEOUT_MS, anthropicApiKey, anthropicMessagesUrl, configuredProviders,
  isProviderAvailabilityFailure, openAiApiKey, openAiChatUrl, providerModel,
  type ModelTier, type Provider,
} from './providers.js';
import type { AiFunctionSpec, MessageContent } from './registry.js';
import { sseData } from './sse.js';

export interface ChatRequest {
  tier: ModelTier;
  systemPrompt: string;
  messages: { role: 'user' | 'assistant'; content: MessageContent }[];
  json?: boolean;
  /** Reject partial or refused written-page transcriptions and drafts. */
  requireCompleteText?: boolean;
  tool?: NonNullable<AiFunctionSpec['tool']>;
}

export interface ChatOptions {
  beforeSend?: (provider: Provider) => Promise<unknown>;
  /** Receives complete OpenAI-compatible data frames. The first write commits the provider. */
  write?: (frame: string) => void;
  signal?: AbortSignal;
  timeoutMs?: number;
  log: { warn(fields: Record<string, unknown>, event: string): void };
}

export class ChatError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly statusClass = 'invalid_response',
    readonly unavailable = false,
  ) { super(message); }
}

const invalid = () => new ChatError(502, 'AI service returned an invalid response');
const incomplete = () => new ChatError(502, 'AI did not return a complete result. Please try again.', 'incomplete');
const refused = () => new ChatError(422, 'The AI provider declined this request', 'refusal');
const transport = (kind: 'network' | 'timeout') =>
  new ChatError(502, 'AI service temporarily unavailable. Please try again shortly.', kind, true);

function anthropicContent(content: MessageContent) {
  if (typeof content === 'string') return content;
  return content.map(block => {
    if (block.type === 'text') return block;
    const url = block.type === 'file' ? block.file.file_data : block.image_url.url;
    const type = block.type === 'file' ? 'document' : 'image';
    const match = /^data:([^;,]+);base64,/i.exec(url);
    const source = match
      ? { type: 'base64', media_type: match[1], data: url.slice(match[0].length) }
      : { type: 'url', url };
    return { type, source };
  });
}

function requestBody(provider: Provider, req: ChatRequest, stream: boolean) {
  const model = providerModel(provider, req.tier);
  const common = { model, ...(stream && { stream: true }) };
  if (provider === 'openai') {
    return {
      ...common, messages: [{ role: 'system', content: req.systemPrompt }, ...req.messages],
      ...(req.json && { response_format: { type: 'json_object' } }),
      ...(req.tool && {
        tools: [{ type: 'function', function: req.tool }],
        tool_choice: { type: 'function', function: { name: req.tool.name } },
      }),
    };
  }
  return {
    ...common, max_tokens: 8192,
    system: req.systemPrompt + (req.json ? '\nReturn exactly one valid JSON object. Omit all surrounding text and Markdown.' : ''),
    messages: req.messages.map(m => ({ role: m.role, content: anthropicContent(m.content) })),
    ...(req.tool && {
      tools: [{ name: req.tool.name, description: req.tool.description, input_schema: req.tool.parameters }],
      tool_choice: { type: 'tool', name: req.tool.name, disable_parallel_tool_use: true },
    }),
  };
}

type WireTool = { function?: { name?: string; arguments?: string } };
type Block = { type?: string; text?: string; name?: string; input?: unknown };
interface WireResponse {
  type?: string;
  error?: { type?: string; code?: string; status?: number };
  stop_reason?: string;
  content?: Block[];
  content_block?: Block;
  delta?: { type?: string; text?: string; stop_reason?: string };
  choices?: {
    finish_reason?: string;
    delta?: { content?: string; refusal?: string };
    message?: { content?: string; refusal?: string; tool_calls?: WireTool[] };
  }[];
}

function parseWire(text: string): WireResponse {
  try {
    const data = JSON.parse(text);
    if (data && typeof data === 'object' && !Array.isArray(data)) return data;
  } catch { /* Never expose a parser error containing upstream text. */ }
  throw invalid();
}

function upstreamError(provider: Provider, status: number, error?: WireResponse['error']): ChatError {
  const refusalCodes = ['content_filter', 'content_policy_violation', 'refusal'];
  if (refusalCodes.includes(error?.code ?? '') || refusalCodes.includes(error?.type ?? '')) return refused();
  let classified = status;
  if (provider === 'anthropic' && error?.type === 'overloaded_error') classified = 529;
  if (status === 200) {
    if (error?.type === 'rate_limit_error' || error?.code === 'rate_limit_exceeded') classified = 429;
    else if (error?.type === 'api_error' || error?.type === 'server_error') classified = 500;
    else if (typeof error?.status === 'number') classified = error.status;
  }
  const message = classified === 429 ? 'Rate limit exceeded. Please try again shortly.'
    : classified === 402 ? 'AI credits exhausted.' : 'AI service error';
  const publicStatus = classified === 429 || classified === 402 ? classified : 502;
  return new ChatError(publicStatus, message, `${Math.floor(classified / 100)}xx`, isProviderAvailabilityFailure(classified));
}

export interface ChatResult { content: string; toolInput?: Record<string, unknown> }

function bufferedResult(provider: Provider, req: ChatRequest, data: WireResponse): ChatResult {
  if (data.error || data.type === 'error') throw upstreamError(provider, 200, data.error);
  if (provider === 'anthropic' && !Array.isArray(data.content)) throw invalid();
  const choice = data.choices?.[0];
  if (choice?.message?.refusal || choice?.finish_reason === 'content_filter' || data.stop_reason === 'refusal'
    || (provider === 'anthropic' && data.content?.some(b => b?.type === 'refusal'))) throw refused();
  if (req.requireCompleteText) {
    const reason = provider === 'openai' ? choice?.finish_reason : data.stop_reason;
    const complete = provider === 'openai' ? reason === 'stop' : reason === 'end_turn' || reason === 'stop_sequence';
    // Compatible gateways may omit a stop reason on an otherwise complete response.
    if (reason != null && !complete) throw incomplete();
  }
  if (req.tool) {
    let input: unknown;
    if (provider === 'openai') {
      const calls = choice?.message?.tool_calls;
      if (!Array.isArray(calls)) throw invalid();
      const call = calls.find(c => c?.function?.name === req.tool!.name);
      try { input = JSON.parse(call?.function?.arguments ?? ''); } catch { throw invalid(); }
    } else {
      input = data.content?.find(b => b?.type === 'tool_use' && b.name === req.tool!.name)?.input;
    }
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw invalid();
    return { content: '', toolInput: input as Record<string, unknown> };
  }
  const content = provider === 'openai' ? choice?.message?.content
    : data.content?.filter(b => b?.type === 'text').map(b => b.text).join('');
  if (typeof content !== 'string' || !content.trim()) throw req.requireCompleteText ? incomplete() : invalid();
  return { content };
}

async function streamResult(provider: Provider, response: Response, write: (frame: string) => void) {
  if (!response.body) throw transport('network');
  for await (const payload of sseData(response.body)) {
    if (provider === 'openai' && payload === '[DONE]') break;
    const data = parseWire(payload);
    if (data.error || data.type === 'error') throw upstreamError(provider, 200, data.error);
    const choice = data.choices?.[0];
    if (choice?.delta?.refusal || choice?.finish_reason === 'content_filter' || data.delta?.stop_reason === 'refusal') throw refused();
    if (provider === 'anthropic' && data.type === 'message_stop') break;
    const content = provider === 'openai' ? choice?.delta?.content
      : data.delta?.type === 'text_delta' ? data.delta.text : data.content_block?.text;
    if (content) write(`data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`);
  }
  write('data: [DONE]\n\n');
}

async function attempt(provider: Provider, req: ChatRequest, signal: AbortSignal, write?: (frame: string) => void): Promise<ChatResult> {
  const isOpenAi = provider === 'openai';
  const body = JSON.stringify(requestBody(provider, req, Boolean(write)));
  try {
    const response = await fetch(isOpenAi ? openAiChatUrl() : anthropicMessagesUrl(), {
      method: 'POST', signal, redirect: 'manual',
      headers: {
        'Content-Type': 'application/json',
        ...(isOpenAi ? { Authorization: `Bearer ${openAiApiKey()}` }
          : { 'x-api-key': anthropicApiKey(), 'anthropic-version': '2023-06-01' }),
      },
      body,
    });
    if (!response.ok) {
      let error: WireResponse['error'];
      try { error = parseWire(await response.text()).error; } catch { /* The HTTP status is sufficient. */ }
      throw upstreamError(provider, response.status, error);
    }
    if (write && response.headers.get('content-type')?.includes('application/json')) {
      const result = bufferedResult(provider, req, parseWire(await response.text()));
      write(`data: ${JSON.stringify({ choices: [{ delta: { content: result.content } }] })}\n\n`);
      write('data: [DONE]\n\n');
      return result;
    }
    if (write) {
      await streamResult(provider, response, write);
      return { content: '' };
    }
    return bufferedResult(provider, req, parseWire(await response.text()));
  } catch (error) {
    if (req.requireCompleteText && error instanceof ChatError && error.statusClass === 'refusal') throw incomplete();
    if (error instanceof ChatError) throw error;
    throw transport(signal.aborted ? 'timeout' : 'network');
  }
}

export async function requestChat(req: ChatRequest, options: ChatOptions): Promise<ChatResult> {
  const providers = configuredProviders();
  let committed = false;
  const write = options.write && ((frame: string) => {
    committed = true;
    options.write!(frame);
  });
  for (const [index, provider] of providers.entries()) {
    options.signal?.throwIfAborted();
    try { await options.beforeSend?.(provider); } catch {
      throw new ChatError(500, 'Unable to record disclosure; request refused', 'disclosure');
    }
    const timeout = AbortSignal.timeout(options.timeoutMs ?? AI_CHAT_TIMEOUT_MS);
    const signal = options.signal ? AbortSignal.any([timeout, options.signal]) : timeout;
    try {
      return await attempt(provider, req, signal, write);
    } catch (error) {
      const next = providers[index + 1];
      if (!(error instanceof ChatError) || !error.unavailable || !next || committed || options.signal?.aborted) throw error;
      options.log.warn({ from: provider, to: next, statusClass: error.statusClass }, 'ai_provider_failover');
    }
  }
  throw new ChatError(503, 'AI service is not configured', 'unconfigured');
}

export function parseJsonContent(content: string): unknown {
  return JSON.parse(content.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, ''));
}
