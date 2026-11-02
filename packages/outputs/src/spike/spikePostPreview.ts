import { postPreview } from '../text/postPreview.ts';
import type { SpikePost } from '../types.ts';

export function spikePostPreview(post: SpikePost): string {
  return postPreview(post);
}
