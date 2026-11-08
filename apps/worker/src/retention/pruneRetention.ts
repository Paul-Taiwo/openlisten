import {
  LIMITED_PLAN_IDS,
  localDate,
  planLimits,
  readAdminSettings,
  schema,
  type Db,
} from '@openlisten/core';
import { sql } from 'drizzle-orm';

import { MS_PER_DAY, PRUNE_HISTORY_ROWS } from '../constants.ts';

const { briefs, mentions, projects, spikes, workspaces } = schema;

export async function pruneRetention(db: Db, now: Date): Promise<number> {
  const admin = await readAdminSettings(db);
  if (admin.status !== 'ok') return 0;
  let deleted = 0;
  for (const plan of LIMITED_PLAN_IDS) {
    const { retentionDays } = planLimits(plan, admin.settings);
    const cutoff = new Date(now.getTime() - retentionDays * MS_PER_DAY);
    const old = await db.execute(
      sql`delete from ${mentions} where ${mentions.id} in (select m.id from ${mentions} m join ${projects} p on p.id = m.project_id join ${workspaces} w on w.id = p.workspace_id where w.plan = ${plan} and m.found_at < ${cutoff.toISOString()}::timestamptz and (m.classify_batch_id is null or m.classified_at is not null or m.classify_held_at is not null) and (m.alerts_batch_id is null or m.alerts_settled_at is not null or m.alerts_held_reason = 'quarantined') limit ${PRUNE_HISTORY_ROWS} for update of m skip locked for share of w)`,
    );
    const stale = await db.execute(
      sql`delete from ${briefs} where ${briefs.id} in (select b.id from ${briefs} b join ${projects} p on p.id = b.project_id join ${workspaces} w on w.id = p.workspace_id where w.plan = ${plan} and b.date < ${localDate(cutoff, 'UTC')}::date limit ${PRUNE_HISTORY_ROWS} for update of b skip locked for share of w)`,
    );
    const expired = await db.execute(
      sql`delete from ${spikes} where ${spikes.id} in (select s.id from ${spikes} s join ${projects} p on p.id = s.project_id join ${workspaces} w on w.id = p.workspace_id where w.plan = ${plan} and s.detected_at < ${cutoff.toISOString()}::timestamptz limit ${PRUNE_HISTORY_ROWS} for update of s skip locked for share of w)`,
    );
    deleted += old.count + stale.count + expired.count;
  }
  return deleted;
}
