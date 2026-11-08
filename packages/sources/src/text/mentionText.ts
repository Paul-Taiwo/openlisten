import { MENTION_TEXT_MAX_LENGTH } from '@openlisten/core';

export function mentionText(parts: string[]): string {
  return parts.filter(Boolean).join('\n\n').slice(0, MENTION_TEXT_MAX_LENGTH);
}
