import type { Brief } from '../types.ts';
import { briefSections } from './briefSections.ts';

export function briefText(brief: Brief): string {
  return briefSections(brief)
    .map(({ text, url }) => (url === undefined ? text : `${text}\n${url}`))
    .join('\n\n');
}
