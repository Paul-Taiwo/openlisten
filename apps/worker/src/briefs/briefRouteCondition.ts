import { schema } from '@openlisten/core';
import { and, eq, ne, type SQL } from 'drizzle-orm';

const { routes } = schema;

export function briefRouteCondition(projectId: string): SQL | undefined {
  return and(
    eq(routes.projectId, projectId),
    eq(routes.briefs, true),
    ne(routes.outputType, 'linear'),
  );
}
