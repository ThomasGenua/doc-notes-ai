/** Parses SSE data fields across arbitrary UTF-8 chunks and CRLF boundaries. */
export async function* sseData(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let pending = '';
  let fields: string[] = [];
  try {
    while (true) {
      const { done, value } = await reader.read();
      pending += done ? decoder.decode() + '\n\n' : decoder.decode(value, { stream: true });
      let end: number;
      while ((end = pending.indexOf('\n')) !== -1) {
        const line = pending.slice(0, end).replace(/\r$/, '');
        pending = pending.slice(end + 1);
        if (!line && fields.length) {
          yield fields.join('\n');
          fields = [];
        } else if (line.startsWith('data:')) {
          fields.push(line.slice(5).replace(/^ /, ''));
        }
      }
      // A successful consumer exits on its protocol's explicit terminal event.
      if (done) throw new Error('incomplete_ai_stream');
    }
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}
