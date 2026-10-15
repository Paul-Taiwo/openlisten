import 'server-only';

import type { Capability } from '@openlisten/core';
import { notFound } from 'next/navigation';

import { pageProject } from '../projects/pageProject.ts';
import { shellData } from '../shell/shellData.ts';
import type { SettingsPage } from '../types.ts';
import { settingsProject } from './settingsProject.ts';

export async function settingsPage(
  capability: Capability,
  requested: string | undefined,
): Promise<SettingsPage | null> {
  const page = await pageProject(capability, requested);
  if (page === null) return null;
  const { choice } = page;
  const { context } = page.scope;
  const shell = await shellData(page.scope, choice, new Date());
  if (choice.current === null) return { shell, project: null, context };
  const project = await settingsProject(choice.current.id);
  if (project === null) notFound();
  return { shell, project, context };
}
