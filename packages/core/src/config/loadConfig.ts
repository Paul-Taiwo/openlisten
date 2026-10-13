import { configSchema } from '../schemas.ts';
import type { Config } from '../types.ts';

export function loadConfig(source: NodeJS.ProcessEnv = process.env): Config {
  const result = configSchema.safeParse(source);
  if (!result.success) {
    const problems = result.error.issues.map((issue) => {
      const name = issue.path.join('.');
      return source[name] === undefined
        ? `${name} is missing`
        : `${name} ${issue.message}`;
    });
    throw new Error(`Invalid configuration: ${problems.join(', ')}`);
  }
  return result.data;
}
