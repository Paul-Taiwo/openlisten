import 'server-only';

import { notFound } from 'next/navigation';

import { projectById } from '../projects/projectById.ts';
import { shellData } from '../shell/shellData.ts';
import type { SettingsPage } from '../types.ts';
import { settingsProject } from './settingsProject.ts';

export async function settingsPage(
  requested: string | string[] | undefined,
): Promise<SettingsPage> {
  const choice = await projectById(requested);
  if (choice === null) notFound();
  const shell = await shellData(choice, new Date());
  if (choice.current === null) return { shell, project: null };
  const project = await settingsProject(choice.current.id);
  if (project === null) notFound();
  return { shell, project };
}
