import { pino, type DestinationStream, type Logger } from 'pino';
import { build as prettyStream } from 'pino-pretty';

import { REDACTED, SECRET_KEY } from '../constants.ts';
import type { LoggerOptions } from '../types.ts';

function redact(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redact);
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [
      key,
      SECRET_KEY.test(key) ? REDACTED : redact(item),
    ]),
  );
}

function redacting(target: DestinationStream): DestinationStream {
  return {
    write(line: string) {
      target.write(`${JSON.stringify(redact(JSON.parse(line)))}\n`);
    },
  };
}

export function createLogger({
  name,
  level = 'info',
  format = 'json',
  destination,
}: LoggerOptions): Logger {
  const target =
    destination ??
    (format === 'pretty'
      ? prettyStream({ sync: true })
      : pino.destination({ dest: 1, sync: true }));
  return pino({ name, level }, redacting(target));
}
