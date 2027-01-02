import { postCompatibleChat } from './providers.js';
import type { ConverseCommandInput, ConverseCommandOutput } from '@aws-sdk/client-bedrock-runtime';
import type { StartStreamTranscriptionCommandInput, StartStreamTranscriptionCommandOutput } from '@aws-sdk/client-transcribe-streaming';
import { wavLayout, SAMPLE_RATE } from './wav-review.js';
import type { UsRoute } from './us-routing.js';

type Message = { role: 'system' | 'user' | 'assistant'; content: unknown };
type Tool = {type: 'function'; function: {name: string; description?: string; parameters: object}};
export type ChatBody = { model: string; messages: Message[]; stream?: boolean; tools?: Tool[]; tool_choice?: {type: 'function'; function: {name: string}}; response_format?: object };

export async function converse(region: string, input: ConverseCommandInput, signal: AbortSignal) {
  const { BedrockRuntimeClient, ConverseCommand } = await import('@aws-sdk/client-bedrock-runtime');
  const client = new BedrockRuntimeClient({region, endpoint: `https://bedrock-runtime.${region}.amazonaws.com`, maxAttempts: 1});
  try { return await client.send(new ConverseCommand(input), { abortSignal: signal }); }
  finally { client.destroy(); }
}

export async function usChat(route: UsRoute, body: ChatBody, signal: AbortSignal,
  doFetch: typeof fetch = fetch, bedrock: typeof converse = converse): Promise<Response> {
  if (route.id === 'aws-transcribe') throw new Error('Audio provider cannot process chat.');
  if (route.id === 'self-hosted-openai' || route.id === 'openai-direct') {
    const transport = route.id === 'self-hosted-openai' ? {dispatcher:route.agent} : {};
    if (route.id === 'self-hosted-openai' && route.url.startsWith('http:')) {
      console.warn('US self-hosted chat selected plain HTTP. Review the model transport risk analysis.');
    }
    return postCompatibleChat(route.url,route.key,{...body,model:route.model},signal,doFetch,transport as RequestInit);
  }
  if (body.messages.some(m => typeof m.content !== 'string')) {
    return Response.json({error: 'This provider adapter supports text inputs only.'}, {status: 422});
  }
  const system = body.messages.filter(m => m.role === 'system').map(m => String(m.content));
  const messages = body.messages.filter(m => m.role !== 'system').map(m => ({ role: m.role as 'user'|'assistant', content: String(m.content) }));
  const tool = body.tools?.[0]?.function;
  let text = '', args: unknown;
  if (route.id === 'aws-bedrock') {
    const input: ConverseCommandInput = {modelId: route.model, system: system.map(text => ({text})),
      messages: messages.map(m => ({role:m.role, content:[{text:m.content}]})),
      ...(tool && {toolConfig: {tools:[{toolSpec:{name:tool.name, description:tool.description, inputSchema:{json:tool.parameters as Record<string,string>}}}],
        toolChoice:{tool:{name:tool.name}}}})};
    const result: ConverseCommandOutput = await bedrock(route.region, input, signal);
    for (const part of result.output?.message?.content ?? []) {
      if (part.text) text += part.text;
      if (part.toolUse?.name === tool?.name && part.toolUse) args = part.toolUse.input;
    }
  } else if (route.id === 'anthropic-direct') {
    const response = await doFetch(route.url, {method:'POST', redirect:'error', signal,
      headers:{'Content-Type':'application/json','x-api-key':route.key,'anthropic-version':'2023-06-01'},
      body:JSON.stringify({model:route.model, max_tokens:4096, system:system.join('\n'), messages,
        ...(tool && { tools:[{name:tool.name,description:tool.description,input_schema:tool.parameters}], tool_choice:{type:'tool', name:tool.name} })})});
    if (!response.ok) return response;
    const result = await response.json() as {content: {type:string; text?:string; name?:string; input?:unknown}[]};
    for (const part of result.content) {
      if (part.type === 'text') text += part.text ?? '';
      if (part.type === 'tool_use' && part.name === tool?.name) args = part.input;
    }
  }
  if (body.stream) {
    const chunk = JSON.stringify({choices:[{delta:{content:text}}]});
    return new Response(`data: ${chunk}\n\ndata: [DONE]\n\n`, {headers:{'Content-Type':'text/event-stream'}});
  }
  return Response.json({choices:[{message:{content:text, ...(args !== undefined && {tool_calls:[{function:{arguments:JSON.stringify(args)}}]})}}]});
}

async function transcribe(region: string, input: StartStreamTranscriptionCommandInput, signal: AbortSignal) {
  const {TranscribeStreamingClient, StartStreamTranscriptionCommand} = await import('@aws-sdk/client-transcribe-streaming');
  const client = new TranscribeStreamingClient({region, endpoint:`https://transcribestreaming.${region}.amazonaws.com:8443`, maxAttempts:1});
  try {
    const result = await client.send(new StartStreamTranscriptionCommand(input), {abortSignal:signal});
    return await transcriptText(result);
  } finally { client.destroy(); }
}
export async function transcriptText(result: Pick<StartStreamTranscriptionCommandOutput,'TranscriptResultStream'>) {
  if (!result.TranscriptResultStream) throw new Error('Missing transcription stream');
  const text: string[] = [];
  for await (const event of result.TranscriptResultStream) {
    if (!event.TranscriptEvent) throw new Error('Transcription stream interrupted');
    for (const row of event.TranscriptEvent.Transcript?.Results ?? []) {
      if (!row.IsPartial && row.Alternatives?.[0]?.Transcript) text.push(row.Alternatives[0].Transcript);
    }
  }
  return text.join(' ');
}

export class UnsupportedAudioLanguage extends Error {}

const AWS_LANGUAGES = {en:'en-US',fr:'fr-CA',es:'es-US'} as const;
function awsLanguage(language: string | null) {
  const code = AWS_LANGUAGES[language?.slice(0,2) as keyof typeof AWS_LANGUAGES];
  if (language && !code) throw new UnsupportedAudioLanguage();
  return code;
}

/** Throws what usTranscribe would for a recording it cannot send, without sending it. */
export async function assertAwsTranscribable(file: Blob, language: string | null) {
  awsLanguage(language);
  wavLayout(Buffer.from(await file.slice(0,44).arrayBuffer()), file.size);
}

/** `mixed`: more than one language is spoken, so each is identified rather than only the main one. */
export async function usTranscribe(region: string, file: Blob, language: string | null, signal: AbortSignal, send = transcribe, mixed = false) {
  const code = awsLanguage(language);
  const bytes = Buffer.from(await file.arrayBuffer());
  wavLayout(bytes.subarray(0,44), bytes.length);
  async function* audio() {
    for (let pos = 44; pos < bytes.length; pos += 3200) yield {AudioEvent:{AudioChunk:bytes.subarray(pos,pos+3200)}};
  }
  return send(region, {MediaEncoding:'pcm',MediaSampleRateHertz:SAMPLE_RATE,AudioStream:audio(),
    ...(code ? {LanguageCode:code} : {...(mixed ? {IdentifyMultipleLanguages:true} : {IdentifyLanguage:true}), LanguageOptions:'en-US,fr-CA,es-US'})}, signal);
}
