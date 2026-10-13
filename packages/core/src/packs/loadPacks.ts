import { readFile, realpath } from 'node:fs/promises';
import { isAbsolute, relative, resolve } from 'node:path';
import { parseDocument } from 'yaml';
import { z } from 'zod';

import { DEFAULT_PACKS_DIR } from '../constants.ts';
import {
  codeSchema,
  packFileSchema,
  regionPackSchema,
  watchlistsSchema,
} from '../schemas.ts';
import type { RegionPack } from '../types.ts';

async function confinedPath(root: string, path: string): Promise<string> {
  const actual = await realpath(path);
  const local = relative(root, actual);
  if (local === '..' || local.startsWith('../') || isAbsolute(local))
    throw new Error('Pack file must stay inside its directory');
  return actual;
}
async function readYaml(path: string): Promise<unknown> {
  const document = parseDocument(await readFile(path, 'utf8'), {
    uniqueKeys: true,
  });
  if (document.errors.length)
    throw new Error(`Invalid YAML in ${path}`, { cause: document.errors[0] });
  const value: unknown = document.toJS({ maxAliasCount: 100 });
  return value;
}
function describeError(cause: unknown): string {
  return cause instanceof z.ZodError
    ? cause.issues
        .map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`)
        .join('; ')
    : String(cause);
}

export async function loadPacks(
  codes: string[],
  dir = DEFAULT_PACKS_DIR,
): Promise<RegionPack[]> {
  const requested = z.array(codeSchema).parse(codes);
  if (!requested.length) return [];
  const root = await realpath(/* turbopackIgnore: true */ dir);
  const packs: RegionPack[] = [];
  const labels = new Set<string>();
  for (const code of new Set(requested)) {
    try {
      const folder = await confinedPath(root, resolve(root, code));
      const path = await confinedPath(folder, resolve(folder, 'pack.yaml'));
      const file = packFileSchema.parse(await readYaml(path));
      if (file.id !== code) throw new Error(`id: expected folder code ${code}`);
      const watchlists = await z
        .union([
          watchlistsSchema.transform((value) => Promise.resolve(value)),
          z
            .string()
            .transform(async (filename) =>
              watchlistsSchema.parse(
                await readYaml(
                  await confinedPath(folder, resolve(folder, filename)),
                ),
              ),
            ),
        ])
        .parseAsync(file.watchlists);
      const pack = regionPackSchema.parse({ ...file, watchlists });
      for (const label of pack.labels) {
        if (labels.has(label.id))
          throw new Error(
            `labels: ${label.id} is declared by more than one active pack`,
          );
        labels.add(label.id);
      }
      packs.push(pack);
    } catch (cause) {
      throw new Error(`Region pack ${code}: ${describeError(cause)}`, {
        cause,
      });
    }
  }
  return packs;
}
