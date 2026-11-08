import 'server-only';

import { readSystemEmail, schema, superAdminDemotion } from '@openlisten/core';
import { and, asc, desc, eq, ilike } from 'drizzle-orm';

import { ADMIN_ACCOUNTS_LIMIT } from '../../constants.ts';
import { serverAccountAdmin } from '../../server/serverAccountAdmin.ts';
import { serverConfig } from '../../server/serverConfig.ts';
import { serverDb } from '../../server/serverDb.ts';
import type { AdminAccounts } from '../../types.ts';

const { accountMail, users } = schema;

export async function getAdminAccounts(
  filter: string,
  selectedId: string | undefined,
  actorId: string,
): Promise<AdminAccounts> {
  const db = serverDb();
  const found = await db
    .select({
      id: users.id,
      email: users.email,
      superAdmin: users.superAdmin,
      disabledAt: users.disabledAt,
      createdAt: users.createdAt,
    })
    .from(users)
    .where(
      filter === ''
        ? undefined
        : ilike(users.email, `%${filter.replace(/[\\%_]/g, '\\$&')}%`),
    )
    .orderBy(asc(users.email))
    .limit(ADMIN_ACCOUNTS_LIMIT + 1);
  const rows = found.slice(0, ADMIN_ACCOUNTS_LIMIT).map((user) => ({
    id: user.id,
    email: user.email,
    superAdmin: user.superAdmin,
    disabled: user.disabledAt !== null,
  }));
  if (selectedId === undefined)
    return { rows, more: found.length > rows.length, filter, selected: null };
  const [user] = await db.select().from(users).where(eq(users.id, selectedId));
  if (user === undefined)
    return { rows, more: found.length > rows.length, filter, selected: null };
  const [mail] = await db
    .select({ state: accountMail.state })
    .from(accountMail)
    .where(
      and(
        eq(accountMail.email, user.email.toLowerCase()),
        eq(accountMail.kind, 'reset'),
      ),
    )
    .orderBy(desc(accountMail.requestedAt))
    .limit(1);
  const [signIn, mailer, demotion] = await Promise.all([
    serverAccountAdmin().signInStatus(user),
    readSystemEmail(db, serverConfig().ENCRYPTION_KEY),
    superAdminDemotion(db, user.id),
  ]);
  return {
    rows,
    more: found.length > rows.length,
    filter,
    selected: {
      id: user.id,
      email: user.email,
      superAdmin: user.superAdmin,
      disabled: user.disabledAt !== null,
      createdAt: user.createdAt,
      self: user.id === actorId,
      signIn,
      lastMail: mail?.state ?? null,
      mailer: mailer.status,
      demotion,
    },
  };
}
