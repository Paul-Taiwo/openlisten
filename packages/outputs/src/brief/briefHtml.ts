import { escapeHtml } from '../text/escapeHtml.ts';
import type { Brief } from '../types.ts';
import { briefSections } from './briefSections.ts';

export function briefHtml(brief: Brief): string {
  return briefSections(brief)
    .map(
      ({ text, url }) =>
        `<p>${escapeHtml(text).replaceAll('\n', '<br>')}${url === undefined ? '' : `<br><a href="${escapeHtml(url)}">Open mention</a>`}</p>`,
    )
    .join('\n');
}
