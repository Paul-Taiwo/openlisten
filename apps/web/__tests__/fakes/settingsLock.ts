import {
  createDb,
  lockInstanceSettings,
  lockSettings,
  schema,
  type Db,
  type DbTransaction,
} from '@openlisten/core';
import { eq, sql } from 'drizzle-orm';
import { z } from 'zod';

const waitingSchema = z.array(z.object({ waiting: z.number() }));
const WAIT_ATTEMPTS = 200;
const WAIT_STEP_MS = 25;

async function holdWhile(
  url: string,
  hold: (tx: DbTransaction) => Promise<unknown>,
) {
  const holder = createDb(url);
  const signals = {
    locked: (): void => undefined,
    release: (): void => undefined,
  };
  const locked = new Promise<void>((resolve) => {
    signals.locked = resolve;
  });
  const release = new Promise<void>((resolve) => {
    signals.release = resolve;
  });
  const done = holder.transaction(async (tx) => {
    await hold(tx);
    signals.locked();
    await release;
  });
  await locked;
  return async () => {
    signals.release();
    await done;
    await holder.$client.end();
  };
}

export function holdSettingsLock(
  url: string,
  workspaceId: string,
  meanwhile: (tx: DbTransaction) => Promise<unknown> = () => Promise.resolve(),
) {
  return holdWhile(url, async (tx) => {
    await lockSettings(tx, workspaceId);
    await meanwhile(tx);
  });
}

export function holdInstanceSettings(
  url: string,
  meanwhile: (tx: DbTransaction) => Promise<unknown>,
) {
  return holdWhile(url, async (tx) => {
    await lockInstanceSettings(tx);
    await meanwhile(tx);
  });
}

export function holdProjectRow(url: string, projectId: string) {
  return holdWhile(url, (tx) =>
    tx
      .select({ id: schema.projects.id })
      .from(schema.projects)
      .where(eq(schema.projects.id, projectId))
      .for('update'),
  );
}

export async function untilWaitingOnLock(db: Db, waiters = 1) {
  for (let attempt = 0; attempt < WAIT_ATTEMPTS; attempt += 1) {
    const [row] = waitingSchema.parse(
      await db.execute(
        sql`select count(*)::int as waiting from pg_stat_activity where wait_event_type = 'Lock' and datname = current_database()`,
      ),
    );
    if ((row?.waiting ?? 0) >= waiters) return;
    await new Promise((resolve) => setTimeout(resolve, WAIT_STEP_MS));
  }
  throw new Error('Nothing waited on the settings lock');
}
