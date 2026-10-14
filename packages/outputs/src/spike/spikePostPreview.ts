import { SPIKE_POST_TEXT_LIMIT } from '../constants.ts';
import { clipText } from '../text/clipText.ts';
import type { SpikePost } from '../types.ts';

export function spikePostPreview(post: SpikePost): string {
  return clipText(post.summary ?? post.text, SPIKE_POST_TEXT_LIMIT);
}
