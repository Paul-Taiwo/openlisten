import 'server-only';

import {
  briefSchedule,
  schema,
  timeZones,
  type WorkspaceContext,
} from '@openlisten/core';
import { eq } from 'drizzle-orm';

import { runtimeConfig } from '../server/runtimeConfig.ts';
import { serverDb } from '../server/serverDb.ts';
import type { ProjectBrief } from '../types.ts';

const { projects } = schema;

export async function projectBrief(
  context: WorkspaceContext,
  projectId: string,
): Promise<ProjectBrief> {
  const [[row], effective] = await Promise.all([
    serverDb()
      .select({
        briefTime: projects.briefTime,
        briefTimezone: projects.briefTimezone,
        briefQuietDay: projects.briefQuietDay,
      })
      .from(projects)
      .where(eq(projects.id, projectId)),
    runtimeConfig(context),
  ]);
  if (row === undefined) throw new Error('Settings project is missing');
  return {
    useDefault:
      row.briefTime === null &&
      row.briefTimezone === null &&
      row.briefQuietDay === null,
    schedule: briefSchedule(row, effective.config),
    defaults: briefSchedule(
      { briefTime: null, briefTimezone: null, briefQuietDay: null },
      effective.config,
    ),
    zones: timeZones(),
  };
}
