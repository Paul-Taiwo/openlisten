import 'server-only';

import { schema } from '@openlisten/core';
import { and, eq } from 'drizzle-orm';

import { serverConfig } from '../server/serverConfig.ts';
import { serverDb } from '../server/serverDb.ts';
import { serverPacks } from '../server/serverPacks.ts';
import { productForm } from '../setup/productForm.ts';
import type { SettingsProject } from '../types.ts';
import { xPolling } from './xPolling.ts';

const { projects } = schema;

export async function settingsProject(
  projectId: string,
): Promise<SettingsProject | null> {
  const [project] = await serverDb()
    .select()
    .from(projects)
    .where(and(eq(projects.id, projectId), eq(projects.draft, false)));
  if (project === undefined) return null;
  const installed = await serverPacks();
  const config = serverConfig();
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
      config.X_PREVIEW_MAX_RESULTS * config.X_PRICE_PER_POST_READ,
  };
}
