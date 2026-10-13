import { Parser } from 'htmlparser2';

import { BLOCK_TAGS } from '../constants.ts';

export function plainText(html: string): string {
  const parts: string[] = [];
  const parser = new Parser({
    onopentag(name) {
      if (BLOCK_TAGS.has(name)) parts.push(' ');
    },
    ontext(text) {
      parts.push(text);
    },
    onclosetag(name) {
      if (BLOCK_TAGS.has(name)) parts.push(' ');
    },
  });
  parser.end(html);
  return parts.join('').replace(/\s+/g, ' ').trim();
}
