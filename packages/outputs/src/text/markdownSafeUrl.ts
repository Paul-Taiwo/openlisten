import { MARKDOWN_URL_CHARACTERS } from '../constants.ts';

export function markdownSafeUrl(url: string): string {
  const { origin, pathname, search, hash } = new URL(url);
  return `${origin}${`${pathname}${search}${hash}`.replace(
    MARKDOWN_URL_CHARACTERS,
    (character) =>
      `%${character.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`,
  )}`;
}
