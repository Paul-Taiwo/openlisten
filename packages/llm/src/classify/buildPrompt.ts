import { escapeText } from './escapeText.ts';
import type { ClassifyInput } from '../types.ts';

export function buildPrompt(mentions: ClassifyInput['mentions']): string {
  return [
    '<posts>',
    ...mentions.map(
      (mention, index) =>
        `<post ref="m${String(index + 1)}" source="${escapeText(mention.sourceType)}">${escapeText(mention.text)}</post>`,
    ),
    '</posts>',
  ].join('\n');
}
