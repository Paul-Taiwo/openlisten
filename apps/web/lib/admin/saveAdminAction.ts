'use server';

import {
  limitImpact,
  adminConfig,
  schema,
  adminLimitsSchema,
  packCodes,
  readAdminSettings,
  writeAdminSettings,
  type AdminLimits,
} from '@openlisten/core';

import { actionOrigin } from '../auth/actionOrigin.ts';
import { currentActor } from '../auth/currentActor.ts';
import { stepUpProof } from '../auth/stepUpProof.ts';
import {
  acknowledgementSchema,
  adminFormSchema,
  adminRevisionSchema,
} from '../schemas.ts';
import { serverAccounts } from '../server/serverAccounts.ts';
import { serverDb } from '../server/serverDb.ts';
import type { AdminOutcome } from '../types.ts';
import { adminChange } from './adminChange.ts';

const { projects } = schema;

function tighter(next: AdminLimits, current: AdminLimits): boolean {
  return (
    next.X_MONTHLY_CAP_MAX_USD < current.X_MONTHLY_CAP_MAX_USD ||
    next.LLM_MONTHLY_BUDGET_MAX_USD < current.LLM_MONTHLY_BUDGET_MAX_USD ||
    next.POLL_INTERVAL_FLOOR_MINUTES > current.POLL_INTERVAL_FLOOR_MINUTES ||
    next.BRIEF_MAX_MENTIONS_LIMIT < current.BRIEF_MAX_MENTIONS_LIMIT ||
    next.BRIEF_LOOKBACK_DAYS_LIMIT < current.BRIEF_LOOKBACK_DAYS_LIMIT ||
    next.SUGGEST_MAX_POSTS_LIMIT < current.SUGGEST_MAX_POSTS_LIMIT ||
    next.SUGGEST_POST_CHARS_LIMIT < current.SUGGEST_POST_CHARS_LIMIT ||
    next.SUGGEST_MAX_TERMS_LIMIT < current.SUGGEST_MAX_TERMS_LIMIT ||
    next.X_PREVIEW_MAX_RESULTS_LIMIT < current.X_PREVIEW_MAX_RESULTS_LIMIT ||
    next.X_PREVIEW_SAMPLE_MINUTES_LIMIT <
      current.X_PREVIEW_SAMPLE_MINUTES_LIMIT ||
    next.LLM_MAX_OUTPUT_TOKENS_LIMIT < current.LLM_MAX_OUTPUT_TOKENS_LIMIT ||
    current.JEV_MODELS.some((model) => !next.JEV_MODELS.includes(model))
  );
}

export async function saveAdminAction(
  form: unknown,
  password: unknown,
  revision: unknown,
  acknowledgement: unknown,
): Promise<AdminOutcome> {
  if (!(await actionOrigin())) return { status: 'failed' };
  const actor = await currentActor();
  if (actor?.superAdmin !== true) return { status: 'forbidden' };
  const parsed = adminFormSchema.safeParse(form);
  const acknowledged = acknowledgementSchema.safeParse(acknowledgement);
  const version = adminRevisionSchema.safeParse(revision);
  if (!parsed.success || !version.success || !acknowledged.success)
    return { status: 'invalid', keys: [] };
  const db = serverDb();
  const parts = adminChange(parsed.data, await packCodes());
  if ('invalid' in parts) return { status: 'invalid', keys: parts.invalid };
  const state = await readAdminSettings(db);
  if (state.status === 'invalid') return { status: 'unreadable' };
  if (!acknowledged.data && parsed.data.section === 'limits') {
    const stored = state.settings.limits;
    const next = adminLimitsSchema.safeParse(
      Object.fromEntries(
        Object.entries({ ...stored, ...parts.limits }).filter(
          ([key]) => !parts.clearLimits.some((name) => name === key),
        ),
      ),
    );
    if (next.success && tighter(next.data, adminLimitsSchema.parse(stored))) {
      const counts = await limitImpact(
        db,
        process.env,
        state.settings.values,
        next.data,
      );
      if (Object.values(counts).some((total) => total > 0))
        return { status: 'confirm', impact: { kind: 'limits', counts } };
    }
  }
  if (!acknowledged.data && parsed.data.section === 'packs') {
    const keep = parsed.data.available;
    const current = await adminConfig(db, process.env);
    if (current.status !== 'ok') return { status: 'unreadable' };
    const removed = current.config.REGION_PACKS.filter(
      (code) => !keep.includes(code),
    );
    const used = await db.select({ packs: projects.packs }).from(projects);
    const affected = used.filter((project) =>
      project.packs.some((code) => removed.includes(code)),
    ).length;
    if (affected > 0)
      return {
        status: 'confirm',
        impact: { kind: 'packs', projects: affected },
      };
  }
  const proven = await stepUpProof(password);
  if (proven === null) return { status: 'password' };
  const outcome = await writeAdminSettings(
    db,
    process.env,
    { ...parts, revision: version.data },
    new Date(),
    async (tx) =>
      (await serverAccounts().stepUpHolds(proven.token, proven.proof, tx))
        ?.superAdmin === true,
  );
  return outcome;
}
