import { Parser } from 'htmlparser2';

const blockTags = new Set(['p', 'br', 'div', 'li', 'pre', 'blockquote']);
const regexSpecials = /[.*+?^${}()|[\]\\]/g;

export function plainText(html: string): string {
  const parts: string[] = [];
  const parser = new Parser({
    onopentag(name) {
      if (blockTags.has(name)) parts.push(' ');
    },
    ontext(text) {
      parts.push(text);
    },
    onclosetag(name) {
      if (blockTags.has(name)) parts.push(' ');
    },
  });
  parser.end(html);
  return parts.join('').replace(/\s+/g, ' ').trim();
}

export function keywordMatcher(keywords: string[]): (text: string) => boolean {
  const terms = [
    ...new Set(keywords.map((term) => term.trim()).filter(Boolean)),
  ];
  if (terms.length === 0) return () => false;
  const alternatives = terms
    .map((term) => term.replace(regexSpecials, '\\$&'))
    .join('|');
  const pattern = new RegExp(
    `(?<![\\p{L}\\p{N}])(?:${alternatives})(?![\\p{L}\\p{N}])`,
    'iu',
  );
  return (text) => pattern.test(text);
}
