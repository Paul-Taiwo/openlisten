import { workspaces } from '../db/schema.ts';
import type { Db } from '../types.ts';

export async function soleWorkspace(db: Db): Promise<string> {
  const rows = await db.select({ id: workspaces.id }).from(workspaces);
  const [workspace] = rows;
  if (workspace === undefined || rows.length > 1)
    throw new Error(
      `Only one workspace is supported until accounts and per-workspace runtimes ship; found ${String(rows.length)}`,
    );
  return workspace.id;
}
