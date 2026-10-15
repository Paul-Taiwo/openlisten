import { createHash } from 'node:crypto';

import type { XInput } from '../types.ts';
import { buildXQuery } from './buildXQuery.ts';

export function xPreviewKey(input: XInput): string {
  return `preview:${createHash('sha256')
    .update(JSON.stringify([input.config, buildXQuery(input)]))
    .digest('hex')}`;
}
