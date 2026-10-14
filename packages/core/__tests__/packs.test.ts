import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { stringify } from 'yaml';
import { beforeAll, describe, expect, it } from 'vitest';

import { CORE_LABELS } from '../src/constants.ts';
import { loadPacks } from '../src/packs/loadPacks.ts';
import { packCodes } from '../src/packs/packCodes.ts';
import { projectPacks } from '../src/packs/projectPacks.ts';
import { regionPackSchema } from '../src/schemas.ts';
import type { RegionPack } from '../src/types.ts';

let ng: RegionPack;
beforeAll(async () => {
  const [pack] = await loadPacks(['ng']);
  if (!pack) throw new Error('Nigeria pack missing');
  ng = pack;
});
async function inDirectory(run: (root: string) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), 'openlisten-packs-'));
  try {
    await run(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}
async function save(root: string, code: string, value: unknown) {
  await mkdir(join(root, code), { recursive: true });
  await writeFile(join(root, code, 'pack.yaml'), stringify(value));
}
describe('region packs', () => {
  it('loads Nigeria unchanged and validates every core parent/example reference', async () => {
    expect(ng.id).toBe('ng');
    expect(ng.x_query.lang_filter).toBe('none');
    expect(ng.labels.every((label) => CORE_LABELS.includes(label.parent))).toBe(
      true,
    );
    expect(
      ng.classifier_examples.some((example) => example.label === 'praise'),
    ).toBe(true);
    expect(ng.watchlists.founders).toEqual([]);
    expect(await packCodes()).toContain('ng');
    expect(await loadPacks(['ng', 'ng'])).toHaveLength(1);
  });
  it('allows no packs without requiring a packs directory', async () => {
    expect(await loadPacks([], '/does-not-exist')).toEqual([]);
  });
  it('names the pack and invalid parent field', async () => {
    await inDirectory(async (root) => {
      await save(root, 'ng', {
        ...ng,
        labels: [{ id: 'local', parent: 'bogus', description: 'synthetic' }],
      });
      await expect(loadPacks(['ng'], root)).rejects.toThrow(
        /Region pack ng: labels\.0\.parent/,
      );
    });
  });
  it('rejects duplicate/shadowing labels, dangling examples, bad sentiments and unknown keys', () => {
    expect(
      regionPackSchema.safeParse({
        ...ng,
        labels: [ng.labels[0], ng.labels[0]],
      }).success,
    ).toBe(false);
    expect(
      regionPackSchema.safeParse({
        ...ng,
        labels: [
          { id: 'complaint', parent: 'complaint', description: 'shadow' },
        ],
      }).success,
    ).toBe(false);
    expect(
      regionPackSchema.safeParse({
        ...ng,
        classifier_examples: [
          { text: 'fake', label: 'missing', sentiment: 'negative' },
        ],
      }).success,
    ).toBe(false);
    expect(
      regionPackSchema.safeParse({
        ...ng,
        classifier_examples: [
          { text: 'fake', label: 'praise', sentiment: 'bogus' },
        ],
      }).success,
    ).toBe(false);
    expect(regionPackSchema.safeParse({ ...ng, typo: true }).success).toBe(
      false,
    );
  });
  it('validates semantic versions, handles, languages and positive spike settings', () => {
    expect(
      regionPackSchema.safeParse({ ...ng, version: '1.0.0-beta.1+build.7' })
        .success,
    ).toBe(true);
    expect(
      regionPackSchema.safeParse({ ...ng, version: '1.0.0-01' }).success,
    ).toBe(false);
    expect(
      regionPackSchema.safeParse({ ...ng, version: '01.0.0' }).success,
    ).toBe(false);
    expect(
      regionPackSchema.safeParse({ ...ng, languages: ['not_a_code'] }).success,
    ).toBe(false);
    expect(
      regionPackSchema.safeParse({
        ...ng,
        watchlists: { test: [{ brand: 'fake', handle: '@fake' }] },
      }).success,
    ).toBe(false);
    expect(
      regionPackSchema.safeParse({
        ...ng,
        spike_alerts: { ...ng.spike_alerts, min_mentions: 0 },
      }).success,
    ).toBe(false);
  });
  it('loads pack-local watchlist files into the canonical schema', async () => {
    await inDirectory(async (root) => {
      await save(root, 'ng', { ...ng, watchlists: 'watchlists.yaml' });
      await writeFile(
        join(root, 'ng', 'watchlists.yaml'),
        stringify(ng.watchlists),
      );
      const [pack] = await loadPacks(['ng'], root);
      expect(pack?.watchlists).toEqual(ng.watchlists);
      expect(regionPackSchema.safeParse(pack).success).toBe(true);
    });
  });
  it('rejects YAML duplicate keys, folder mismatch and cross-pack label collisions', async () => {
    await inDirectory(async (root) => {
      await save(root, 'ng', ng);
      await writeFile(
        join(root, 'ng', 'pack.yaml'),
        `${stringify(ng)}\nid: ng\n`,
      );
      await expect(loadPacks(['ng'], root)).rejects.toThrow('Invalid YAML');
      await save(root, 'ng', { ...ng, id: 'other' });
      await expect(loadPacks(['ng'], root)).rejects.toThrow(
        'expected folder code ng',
      );
      await save(root, 'ng', ng);
      await save(root, 'other', { ...ng, id: 'other' });
      await expect(loadPacks(['ng', 'other'], root)).rejects.toThrow(
        'more than one active pack',
      );
    });
  });
  it('rejects traversal and symlink escapes in watchlist files and pack directories', async () => {
    await expect(loadPacks(['../outside'])).rejects.toThrow();
    await inDirectory(async (root) => {
      await save(root, 'ng', { ...ng, watchlists: '../outside.yaml' });
      await expect(loadPacks(['ng'], root)).rejects.toThrow('watchlists');
      const outside = join(root, 'outside');
      await save(outside, 'ng', ng);
      await symlink(
        join(outside, 'ng', 'pack.yaml'),
        join(root, 'ng', 'linked.yaml'),
      );
      await save(root, 'ng', { ...ng, watchlists: 'linked.yaml' });
      await expect(loadPacks(['ng'], root)).rejects.toThrow(
        'inside its directory',
      );
      const external = await mkdtemp(
        join(tmpdir(), 'openlisten-external-pack-'),
      );
      try {
        await save(external, 'ng', ng);
        await symlink(join(external, 'ng'), join(root, 'linked'));
        await expect(loadPacks(['linked'], root)).rejects.toThrow(
          'inside its directory',
        );
      } finally {
        await rm(external, { recursive: true, force: true });
      }
    });
  });
});

describe('projectPacks', () => {
  it('keeps only the installed packs a project chose, and none for a global project', () => {
    const installed = [{ id: 'ng' }, { id: 'ke' }];
    expect(projectPacks(installed, { packs: ['ke', 'zz', 'ng'] })).toEqual([
      { id: 'ke' },
      { id: 'ng' },
    ]);
    expect(projectPacks(installed, { packs: [] })).toEqual([]);
  });
});
