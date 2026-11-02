import { escapeText } from '../classify/escapeText.ts';
import type { BriefInput } from '../types.ts';

export function buildBriefPrompt(mentions: BriefInput['mentions']): string {
  return [
    '<posts>',
    ...mentions.map(
      (mention, index) =>
        `<post ref="m${String(index + 1)}" source="${escapeText(mention.sourceType)}" label="${escapeText(mention.label)}">${escapeText(mention.text)}</post>`,
    ),
    '</posts>',
  ].join('\n');
}
