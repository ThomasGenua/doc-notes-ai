/**
 * Reasoning models served from LM Studio / llama.cpp (II-Medical-8B among them)
 * can put their chain of thought in the content between <think> tags. It is not
 * part of the answer and must never reach a note, so drop it. A closing tag
 * with no opener means the template already consumed the opener.
 */
export function stripReasoning(content: string): string {
  return content
    .replace(/<think>[\s\S]*?<\/think>\s*/gi, '')
    .replace(/^[\s\S]*?<\/think>\s*/i, '')
    .trim();
}
