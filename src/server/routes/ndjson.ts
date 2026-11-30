import { Readable } from 'node:stream';

export const NDJSON = 'application/x-ndjson; charset=utf-8';

/** Events as newline-delimited JSON, one line each as it arrives; reply.send() streams it. */
export function ndjson(events: AsyncIterable<unknown>): Readable {
  return Readable.from(lines(events), { objectMode: false });
}

async function* lines(events: AsyncIterable<unknown>): AsyncGenerator<string> {
  for await (const event of events) yield `${JSON.stringify(event)}\n`;
}
