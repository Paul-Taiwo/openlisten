import { escapeText } from '../classify/escapeText.ts';
import type { DiscoveryInput } from '../types.ts';

export function buildDiscoveryPrompt(posts: DiscoveryInput['posts']): string {
  return [
    '<posts>',
    ...posts.map(
      (post, index) =>
        `<post ref="p${String(index + 1)}">${escapeText(post.text)}</post>`,
    ),
    '</posts>',
  ].join('\n');
}
