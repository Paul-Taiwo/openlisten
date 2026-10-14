import { sql, type SQL } from 'drizzle-orm';

import { mentions } from '../db/schema.ts';

export function copyGroup(projectId: string, originalId: string): SQL {
  return sql`${mentions.projectId} = ${projectId} and (${mentions.id} = ${originalId} or ${mentions.duplicateOf} = ${originalId})`;
}
