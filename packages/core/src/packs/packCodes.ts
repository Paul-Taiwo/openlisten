import { readdir } from 'node:fs/promises';

import { DEFAULT_PACKS_DIR } from '../constants.ts';
import { codeSchema } from '../schemas.ts';

export async function packCodes(dir = DEFAULT_PACKS_DIR): Promise<string[]> {
  const entries = await readdir(/* turbopackIgnore: true */ dir, {
    withFileTypes: true,
  });
  return entries
    .filter((entry) => entry.isDirectory() || entry.isSymbolicLink())
    .map((entry) => codeSchema.parse(entry.name))
    .sort();
}
