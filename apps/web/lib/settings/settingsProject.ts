import 'server-only';

import { schema } from '@openlisten/core';
import { and, eq, isNull } from 'drizzle-orm';

import { serverDb } from '../server/serverDb.ts';
import { serverPacks } from '../server/serverPacks.ts';
import { productForm } from '../setup/productForm.ts';
import type { ReadyConfig, SettingsProject } from '../types.ts';
import { xPolling } from './xPolling.ts';

const { projects } = schema;

export async function settingsProject(
  ready: ReadyConfig | null,
  projectId: string,
): Promise<SettingsProject | null> {
  const [project] = await serverDb()
    .select()
    .from(projects)
    .where(
      and(
        eq(projects.id, projectId),
        eq(projects.draft, false),
        isNull(projects.deletedAt),
      ),
    );
  if (project === undefined) return null;
  const installed = await serverPacks();
  return {
    id: project.id,
    product: productForm(project),
    keywords: project.keywords,
    packs: project.packs.map((code) => {
      const pack = installed.find((candidate) => candidate.id === code);
      return pack === undefined
        ? { id: code, name: code.toUpperCase(), installed: false }
        : { id: code, name: pack.name, installed: true };
    }),
    installedPacks: installed.map(({ id, name, description }) => ({
      id,
      name,
      description,
      installed: true,
    })),
    xPolling: await xPolling(serverDb(), project.id),
    previewWorstCaseUsd:
      ready === null
        ? null
        : ready.config.X_PREVIEW_MAX_RESULTS *
          ready.config.X_PRICE_PER_POST_READ,
  };
}
