import { schema, type Config, type Db } from '@openlisten/core';

import { EMAIL_DESTINATION } from '../constants.ts';
import { briefRouteCondition } from './briefRouteCondition.ts';
import { smtpConfig } from './smtpConfig.ts';

const { routes } = schema;

export async function briefDestinations(
  db: Db,
  config: Config,
  projectId: string,
): Promise<string[]> {
  const chatRoutes = await db
    .select({ id: routes.id })
    .from(routes)
    .where(briefRouteCondition(projectId));
  return [
    ...(smtpConfig(config) === null ? [] : [EMAIL_DESTINATION]),
    ...chatRoutes.map((route) => route.id),
  ];
}
