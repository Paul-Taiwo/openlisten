import { OPEN_MENTION_LABEL } from '../constants.ts';
import { escapeHtml } from '../text/escapeHtml.ts';
import type { Brief } from '../types.ts';
import { briefSections } from './briefSections.ts';

export function briefHtml(brief: Brief): string {
  return briefSections(brief)
    .map(
      ({ text, url, linkLabel = OPEN_MENTION_LABEL }) =>
        `<p>${escapeHtml(text).replaceAll('\n', '<br>')}${url === undefined ? '' : `<br><a href="${escapeHtml(url)}">${escapeHtml(linkLabel)}</a>`}</p>`,
    )
    .join('\n');
}
