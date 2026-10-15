import { xPreviewSchema } from '../schemas.ts';
import type { XCostPreview } from '../types.ts';

export function cachedPreview(value: string | null): XCostPreview | null {
  if (value === null) return null;
  try {
    const parsed = xPreviewSchema.safeParse(JSON.parse(value));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
