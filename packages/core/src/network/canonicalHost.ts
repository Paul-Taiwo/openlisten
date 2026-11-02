import { isIP } from 'node:net';

import { HOST_NAME_CHARACTERS } from '../constants.ts';
import { bareHost } from './bareHost.ts';

export function canonicalHost(raw: string): string | null {
  const literal = isIP(raw);
  if (literal === 0 && !HOST_NAME_CHARACTERS.test(raw)) return null;
  const candidate = `http://${literal === 6 ? `[${raw}]` : raw}/`;
  if (!URL.canParse(candidate)) return null;
  const host = bareHost(new URL(candidate).hostname);
  return host.endsWith('.') ? null : host;
}
