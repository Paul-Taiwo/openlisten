import { outputConfigSchema } from '../schemas.ts';
import type { OutputConfig, OutputPatch } from '../types.ts';

export function mergeRouteOutput(
  saved: OutputConfig,
  patch: OutputPatch,
): OutputConfig | null {
  const typed = Object.fromEntries(
    Object.entries(patch).filter(([, value]) => value !== ''),
  );
  const merged = outputConfigSchema.safeParse(
    patch.kind === saved.kind ? { ...saved, ...typed } : typed,
  );
  return merged.success ? merged.data : null;
}
