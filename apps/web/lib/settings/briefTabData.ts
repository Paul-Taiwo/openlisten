import 'server-only';

import {
  briefSchedule,
  schema,
  timeZones,
  type WorkspaceContext,
} from '@openlisten/core';
import { eq } from 'drizzle-orm';

import { connectionsData } from '../connections/connectionsData.ts';
import { runtimeConfig } from '../server/runtimeConfig.ts';
import { serverDb } from '../server/serverDb.ts';
import type { BriefTabData } from '../types.ts';

const { projects } = schema;

export async function briefTabData(
  context: WorkspaceContext,
  projectId: string,
): Promise<BriefTabData> {
  const [[row], connections, effective] = await Promise.all([
    serverDb()
      .select({
        briefTime: projects.briefTime,
        briefTimezone: projects.briefTimezone,
        briefQuietDay: projects.briefQuietDay,
      })
      .from(projects)
      .where(eq(projects.id, projectId)),
    connectionsData(context, projectId),
    runtimeConfig(context),
  ]);
  if (row === undefined) throw new Error('Settings project is missing');
  const stored = row;
  const defaults = briefSchedule(
    { briefTime: null, briefTimezone: null, briefQuietDay: null },
    effective.config,
  );
  return {
    connections,
    useDefault:
      stored.briefTime === null &&
      stored.briefTimezone === null &&
      stored.briefQuietDay === null,
    schedule: briefSchedule(stored, effective.config),
    defaults,
    zones: timeZones(),
  };
}
