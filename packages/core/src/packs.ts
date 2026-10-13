import { readFile, readdir, realpath } from 'node:fs/promises';
import { dirname, isAbsolute, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseDocument } from 'yaml';
import { z } from 'zod';

import { CORE_LABELS, SENTIMENTS } from './labels.ts';

export const DEFAULT_PACKS_DIR = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '../../../packs',
);
const codeSchema = z
  .string()
  .max(64)
  .regex(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/);
const textSchema = z.string().trim().min(1);
const labelIdSchema = z.string().regex(/^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/);
const languageSchema = z.string().regex(/^[a-z]{2,3}$/);
const semverPart = '(?:0|[1-9][0-9]*)';
const prereleasePart = '(?:0|[1-9][0-9]*|[0-9]*[A-Za-z-][0-9A-Za-z-]*)';
const semverSchema = z
  .string()
  .regex(
    new RegExp(
      `^${semverPart}\\.${semverPart}\\.${semverPart}(?:-${prereleasePart}(?:\\.${prereleasePart})*)?(?:\\+[0-9A-Za-z-]+(?:\\.[0-9A-Za-z-]+)*)?$`,
    ),
    'Expected a semantic version',
  );
export const xHandleSchema = z.string().regex(/^[A-Za-z0-9_]{1,15}$/);
const watchlistsSchema = z.record(
  labelIdSchema,
  z.array(
    z.strictObject({
      brand: textSchema,
      handle: xHandleSchema,
      source: z.url({ protocol: /^https$/ }).optional(),
    }),
  ),
);
const fields = {
  id: codeSchema,
  name: textSchema,
  version: semverSchema,
  maintainers: z
    .array(
      z
        .string()
        .max(39)
        .regex(/^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?$/)
        .refine((value) => !value.includes('--'), 'Invalid GitHub username'),
    )
    .min(1),
  languages: z.array(languageSchema).min(1),
  x_query: z.strictObject({
    lang_filter: z.union([z.literal('none'), z.array(languageSchema).min(1)]),
  }),
  labels: z.array(
    z.strictObject({
      id: labelIdSchema,
      parent: z.enum(CORE_LABELS),
      description: textSchema,
    }),
  ),
  classifier_examples: z.array(
    z.strictObject({
      text: textSchema,
      label: labelIdSchema,
      sentiment: z.enum(SENTIMENTS),
    }),
  ),
  complaint_phrases: z.array(textSchema),
  nicknames: z.array(
    z.strictObject({ brand: textSchema, nickname: textSchema }),
  ),
  watchlists: watchlistsSchema,
  spike_alerts: z.strictObject({
    window_minutes: z.int().positive(),
    min_mentions: z.int().positive(),
    baseline_multiplier: z.number().positive(),
    baseline_days: z.int().positive(),
    ceo_tag_weight: z.number().min(1),
    surge_hours: z.number().positive(),
  }),
};
export const regionPackSchema = z
  .strictObject(fields)
  .superRefine((pack, ctx) => {
    const ids = new Set<string>(CORE_LABELS);
    pack.labels.forEach((label, index) => {
      if (ids.has(label.id))
        ctx.addIssue({
          code: 'custom',
          path: ['labels', index, 'id'],
          message: 'Label must be unique and cannot shadow a core label',
        });
      ids.add(label.id);
    });
    pack.classifier_examples.forEach((example, index) => {
      if (!ids.has(example.label))
        ctx.addIssue({
          code: 'custom',
          path: ['classifier_examples', index, 'label'],
          message:
            'Example label must be a core label or declared in this pack',
        });
    });
  });
export type RegionPack = z.infer<typeof regionPackSchema>;
const packFileSchema = z.strictObject({
  ...fields,
  watchlists: z.union([
    watchlistsSchema,
    z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]*\.ya?ml$/),
  ]),
});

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

export async function packCodes(dir = DEFAULT_PACKS_DIR): Promise<string[]> {
  const entries = await readdir(/* turbopackIgnore: true */ dir, {
    withFileTypes: true,
  });
  return entries
    .filter((entry) => entry.isDirectory() || entry.isSymbolicLink())
    .map((entry) => codeSchema.parse(entry.name))
    .sort();
}
