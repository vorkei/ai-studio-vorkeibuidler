import { GenerateStreamEventSchema, type GenerateStreamEvent } from '../../shared/contracts';

/** The events of one answer in order. Leaving the loop early also closes the connection. */
export async function* readGenerateStream(body: ReadableStream<Uint8Array>): AsyncGenerator<GenerateStreamEvent> {
  const reader = body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) return;
      buffer += decoder.decode(value, { stream: true });
      const frames = buffer.split(/\r?\n\r?\n/);
      buffer = frames.pop() ?? '';
      for (const frame of frames) {
        const data = frame
          .split(/\r?\n/)
          .filter(line => line.startsWith('data:'))
          .map(line => line.slice(5).trimStart())
          .join('\n');
        if (!data) continue;
        let parsed: unknown;
        try {
          parsed = JSON.parse(data);
        } catch {
          continue;
        }
        const event = GenerateStreamEventSchema.safeParse(parsed);
        if (event.success) yield event.data;
      }
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
}
