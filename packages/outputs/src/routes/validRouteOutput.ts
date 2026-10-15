import { outputConfigSchema } from '../schemas.ts';

export function validRouteOutput(value: unknown): boolean {
  return outputConfigSchema.safeParse(value).success;
}
