import { escapeText } from '../classify/escapeText.ts';
import type { SuggestInput } from '../types.ts';

export function buildSuggestPrompt(input: SuggestInput): string {
  return [
    '<product>',
    `<name>${escapeText(input.name)}</name>`,
    input.website === null
      ? null
      : `<website>${escapeText(input.website)}</website>`,
    input.xHandle === null
      ? null
      : `<x_handle>@${escapeText(input.xHandle)}</x_handle>`,
    `<description>${escapeText(input.description)}</description>`,
    '</product>',
  ]
    .filter((line) => line !== null)
    .join('\n');
}
