import type { ContentBlock, ConverseCommandInput, ImageFormat, Message } from '@aws-sdk/client-bedrock-runtime';
import { CANADA_REGION, canadaRoute, isCanadaModel } from './canada.js';
import { converse } from './us-adapters.js';

/**
 * Bedrock does not serve these models through an OpenAI-compatible endpoint,
 * and every text call in this server is written in that format. chatFetch()
 * takes the place of fetch() at each of those calls: it is plain fetch until
 * the Canadian route is on, and then translates the same body to a Converse
 * request and the answer back.
 */

type Part = { type?: string; text?: string; image_url?: { url?: string } };
interface ChatRequest {
  model: string;
  messages: { role: string; content: string | Part[] }[];
  max_tokens?: number;
  stream?: boolean;
  response_format?: { type?: string };
  tools?: { function: { name: string; description?: string; parameters: object } }[];
}

const DEFAULT_MAX_TOKENS = 16_000;
/** max_tokens was chosen for another tokenizer; room so the same answer still fits. */
const TOKEN_HEADROOM = 2_000;
/** Anything else means the answer is partial or was withheld. */
const COMPLETE = new Set(['end_turn', 'tool_use', 'stop_sequence']);

const failure = (status: number, type: string) => Response.json({ error: { type } }, { status });

class UnsupportedInput extends Error {}

function contentBlocks(content: string | Part[]): ContentBlock[] {
  const parts: Part[] = typeof content === 'string' ? [{ type: 'text', text: content }] : content;
  const blocks: ContentBlock[] = [];
  for (const part of parts) {
    if (part.type === 'text') {
      // Converse refuses blank text blocks.
      if (part.text?.trim()) blocks.push({ text: part.text });
      continue;
    }
    const image = /^data:image\/(png|jpe?g|webp|gif);base64,(.+)$/is.exec(part.image_url?.url ?? '');
    if (part.type !== 'image_url' || !image) throw new UnsupportedInput();
    const format = image[1]!.toLowerCase().replace('jpg', 'jpeg') as ImageFormat;
    blocks.push({ image: { format, source: { bytes: Buffer.from(image[2]!, 'base64') } } });
  }
  return blocks;
}

/** Converse wants a user turn first and strictly alternating roles. */
function conversation(body: ChatRequest): Message[] {
  const turns: { role: 'user' | 'assistant'; content: ContentBlock[] }[] = [];
  for (const message of body.messages) {
    if (message.role === 'system') continue;
    const content = contentBlocks(message.content);
    if (!content.length) continue;
    const role = message.role === 'assistant' ? 'assistant' : 'user';
    if (!turns.length && role === 'assistant') turns.push({ role: 'user', content: [{ text: '(Start of conversation)' }] });
    const last = turns.at(-1);
    if (last?.role === role) last.content.push(...content);
    else turns.push({ role, content });
  }
  return turns;
}

/**
 * Up-front thinking is off, as it is for DeepSeek in chatModel(): it counts
 * against max_tokens, and these calls were sized without it. The two models
 * spell that differently, and a model this does not know keeps its defaults.
 */
function thinkingFields(model: string): ConverseCommandInput['additionalModelRequestFields'] {
  if (model.includes('claude-sonnet-5-5')) return { thinking: { type: 'between_tools' }, output_config: { effort: 'medium' } };
  if (model.includes('claude-haiku-5-5')) return { thinking: { type: 'disabled' }, output_config: { effort: 'medium' } };
  return undefined;
}

export function converseInput(body: ChatRequest): ConverseCommandInput {
  const tool = body.tools?.[0]?.function;
  const system = body.messages
    .filter((m) => m.role === 'system')
    .map((m) => (typeof m.content === 'string' ? m.content : m.content.map((p) => p.text ?? '').join('\n')));
  // A forced tool choice is a 400 on these models, so the prompt asks for the
  // call and the callers already treat an answer without one as a failure.
  if (tool) system.push(`Answer by calling the ${tool.name} tool exactly once. Do not write any other text.`);
  if (body.response_format?.type === 'json_object') system.push('Reply with one JSON object and nothing else: no Markdown fence and no commentary.');
  const thinking = thinkingFields(body.model);
  return {
    modelId: body.model,
    system: system.filter((text) => text.trim()).map((text) => ({ text })),
    messages: conversation(body),
    inferenceConfig: { maxTokens: body.max_tokens ? body.max_tokens + TOKEN_HEADROOM : DEFAULT_MAX_TOKENS },
    ...(thinking && { additionalModelRequestFields: thinking }),
    ...(tool && {
      toolConfig: {
        tools: [{ toolSpec: { name: tool.name, description: tool.description, inputSchema: { json: tool.parameters as Record<string, string> } } }],
        toolChoice: { auto: {} },
      },
    }),
  };
}

/** Several callers parse the answer as it stands, so a fence around valid JSON is removed. */
function unfenced(text: string): string {
  const inner = /^\s*```(?:json)?\s*\n([\s\S]*?)\n\s*```\s*$/.exec(text)?.[1];
  if (inner === undefined) return text;
  try {
    JSON.parse(inner);
    return inner;
  } catch {
    return text;
  }
}

/** The error's class only: AWS messages can quote the request. */
function awsFailure(error: unknown): Response {
  const name = error instanceof Error ? error.name : 'UnknownError';
  if (name === 'ThrottlingException' || name === 'ServiceQuotaExceededException') return failure(429, name);
  if (name === 'ValidationException') return failure(400, name);
  if (name === 'AccessDeniedException') return failure(403, name);
  if (name === 'ResourceNotFoundException') return failure(404, name);
  if (name === 'ModelTimeoutException') return failure(504, name);
  return failure(503, name);
}

export async function canadaChat(body: ChatRequest, signal: AbortSignal, send: typeof converse = converse): Promise<Response> {
  if (!isCanadaModel(body.model)) throw new Error('Refusing to send to a model that is not a Canada inference profile.');
  let input: ConverseCommandInput;
  try {
    input = converseInput(body);
  } catch (error) {
    if (error instanceof UnsupportedInput) return failure(422, 'unsupported_input');
    throw error;
  }

  let result: Awaited<ReturnType<typeof converse>>;
  try {
    result = await send(CANADA_REGION, input, signal);
  } catch (error) {
    // As fetch does: callers tell a timeout from a refusal by this.
    if (signal.aborted) throw signal.reason;
    return awsFailure(error);
  }

  // Half a note must never be read as a whole one.
  if (!COMPLETE.has(result.stopReason ?? '')) return failure(502, result.stopReason ?? 'no_stop_reason');
  const tool = body.tools?.[0]?.function.name;
  let text = '';
  let args: unknown;
  for (const part of result.output?.message?.content ?? []) {
    if (part.text) text += part.text;
    if (tool && part.toolUse?.name === tool) args ??= part.toolUse.input;
  }
  if (!text.trim() && args === undefined) return failure(502, 'empty_answer');
  if (body.stream) {
    const chunk = JSON.stringify({ choices: [{ delta: { content: text } }] });
    return new Response(`data: ${chunk}\n\ndata: [DONE]\n\n`, { headers: { 'Content-Type': 'text/event-stream' } });
  }
  return Response.json({
    choices: [{
      message: {
        content: unfenced(text),
        ...(args !== undefined && { tool_calls: [{ function: { name: tool, arguments: JSON.stringify(args) } }] }),
      },
    }],
  });
}

/** fetch() for an OpenAI-format chat body; every text AI call uses it. */
export async function chatFetch(url: string, init: RequestInit & { body: string }): Promise<Response> {
  if (!canadaRoute()) return fetch(url, init);
  return canadaChat(JSON.parse(init.body) as ChatRequest, init.signal ?? AbortSignal.timeout(120_000));
}
