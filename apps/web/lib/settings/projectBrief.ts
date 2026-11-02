import 'server-only';

import { briefSchedule, schema, timeZones } from '@openlisten/core';
import { eq } from 'drizzle-orm';

import { serverDb } from '../server/serverDb.ts';
import type { ProjectBrief, ReadyConfig } from '../types.ts';

const { projects } = schema;

export async function projectBrief(
  { config }: ReadyConfig,
  projectId: string,
): Promise<ProjectBrief> {
  const [row] = await serverDb()
    .select({
      briefTime: projects.briefTime,
      briefTimezone: projects.briefTimezone,
      briefQuietDay: projects.briefQuietDay,
    })
    .from(projects)
    .where(eq(projects.id, projectId));
  if (row === undefined) throw new Error('Settings project is missing');
  return {
    useDefault:
      row.briefTime === null &&
      row.briefTimezone === null &&
      row.briefQuietDay === null,
    schedule: briefSchedule(row, config),
    defaults: briefSchedule(
      { briefTime: null, briefTimezone: null, briefQuietDay: null },
      config,
    ),
    zones: timeZones(),
  };
}
