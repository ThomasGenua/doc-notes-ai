/**
 * Model id sent to the inference endpoint. AI_CHAT_MODEL, when set, replaces
 * every chat model id the code names (the defaults are Gemini ids meant for the
 * Lovable gateway). Set it together with AI_GATEWAY_URL when pointing GPTDoc at
 * a self-hosted OpenAI-compatible server such as LM Studio, whose loaded model
 * id is something like "ii-medical-8b". Transcription keeps AI_TRANSCRIBE_MODEL.
 */
export function chatModel(defaultModel: string): string {
  return process.env.AI_CHAT_MODEL?.trim() || defaultModel;
}
