import { keywordFinder } from './keywordFinder.ts';

export function keywordMatcher(keywords: string[]): (text: string) => boolean {
  const find = keywordFinder(keywords);
  return (text) => find(text).length > 0;
}
