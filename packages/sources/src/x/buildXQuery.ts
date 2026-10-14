import { xHandleSchema } from '@openlisten/core';
import { z } from 'zod';

import type { XInput } from '../types.ts';

function literal(value: string): string {
  const term = value.trim();
  if (!term || /["\\\r\n]/.test(term)) {
    throw new Error(
      'X keywords must be nonempty and cannot contain quotes, backslashes or newlines',
    );
  }
  if (term.startsWith('@')) return `@${xHandleSchema.parse(term.slice(1))}`;
  return `"${term}"`;
}

export function buildXQuery(input: XInput): string {
  const { config, keywords, negativeKeywords, packs } = input;
  if (!keywords.length) throw new Error('X search needs at least one keyword');
  const terms = [`(${keywords.map(literal).join(' OR ')})`, '-is:retweet'];
  if (config.ownHandle) terms.push(`-from:${config.ownHandle}`);
  terms.push(...negativeKeywords.map((term) => `-${literal(term)}`));
  const filters = packs.map((pack) => pack.x_query.lang_filter);
  if (!filters.includes('none')) {
    const languages = [
      ...new Set([
        ...config.languages,
        ...filters.flatMap((filter) => (filter === 'none' ? [] : filter)),
      ]),
    ];
    if (languages.length)
      terms.push(`(${languages.map((lang) => `lang:${lang}`).join(' OR ')})`);
  }
  return z
    .string()
    .max(512, 'X recent-search query exceeds the 512-character limit')
    .parse(terms.join(' '));
}
