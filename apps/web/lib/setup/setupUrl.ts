import { SETUP_PATH } from '../constants.ts';
import type { SetupStep } from '../types.ts';

export function setupUrl(projectId: string | null, step: SetupStep): string {
  const params = new URLSearchParams({ step });
  if (projectId !== null) params.set('project', projectId);
  return `${SETUP_PATH}?${params.toString()}`;
}
