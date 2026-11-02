import { configSchema } from '../schemas.ts';
import type { Config, EnvSource } from '../types.ts';

export function loadConfig(source: EnvSource = process.env): Config {
  const result = configSchema.safeParse(source);
  if (!result.success) {
    const problems = result.error.issues.map((issue) => {
      const [setting, entry] = issue.path;
      const name = String(setting);
      if (source[name] === undefined) return `${name} is missing`;
      return typeof entry === 'number'
        ? `${name} entry ${String(entry + 1)} ${issue.message}`
        : `${name} ${issue.message}`;
    });
    throw new Error(`Invalid configuration: ${problems.join(', ')}`);
  }
  return result.data;
}
