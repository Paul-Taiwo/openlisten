import type { EnvSource } from '../types.ts';

export function testEnv(overrides: EnvSource = {}): EnvSource {
  return {
    DATABASE_URL: process.env.DATABASE_URL,
    REDIS_URL: process.env.REDIS_URL,
    ...overrides,
  };
}
