import { createHash } from 'node:crypto';

import { LINK } from '../constants.ts';

function normalize(text: string): string {
  return text.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
}

export function contentHash(text: string): string {
  const withoutLinks = normalize(text.replace(LINK, ' '));
  return createHash('sha256')
    .update(withoutLinks === '' ? normalize(text) : withoutLinks)
    .digest('hex');
}
