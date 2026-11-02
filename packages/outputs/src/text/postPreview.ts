import { POST_PREVIEW_LIMIT } from '../constants.ts';
import { clipText } from './clipText.ts';

export function postPreview(post: {
  summary: string | null;
  text: string;
}): string {
  return clipText(
    post.summary ?? post.text.replaceAll(/\s+/g, ' ').trim(),
    POST_PREVIEW_LIMIT,
  );
}
