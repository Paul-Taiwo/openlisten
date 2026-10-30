import { and, eq, isNull, ne } from 'drizzle-orm';

import { users } from '../db/schema.ts';
import type { Db, DbTransaction, SuperAdminDemotion } from '../types.ts';

export async function superAdminDemotion(
  connection: Db | DbTransaction,
  targetId: string,
): Promise<SuperAdminDemotion> {
  const [other] = await connection
    .select({ id: users.id })
    .from(users)
    .where(
      and(
        eq(users.superAdmin, true),
        isNull(users.disabledAt),
        ne(users.id, targetId),
      ),
    )
    .limit(1);
  return other === undefined ? 'last' : 'ok';
}
