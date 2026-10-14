'use server';

import { schema } from '@openlisten/core';
import { eq } from 'drizzle-orm';

import { requireSession } from '../auth/requireSession.ts';
import { HANDLE_PREFIX, KEYWORD_CHOICES_MAX } from '../constants.ts';
import { productFormSchema, projectIdSchema } from '../schemas.ts';
import { serverDb } from '../server/serverDb.ts';
import type { ProductForm, SaveProductResult } from '../types.ts';
import { lockDraft } from './lockDraft.ts';
import { openDraft } from './openDraft.ts';

const { keywordSuggestions, projects } = schema;

export async function saveProductAction(
  projectId: string | null,
  form: ProductForm,
): Promise<SaveProductResult> {
  await requireSession();
  const product = productFormSchema.safeParse(form);
  if (!product.success) return { status: 'invalid' };
  const id =
    projectId === null
      ? { success: true as const, data: await openDraft(product.data) }
      : projectIdSchema.safeParse(projectId);
  if (!id.success) return { status: 'invalid' };
  const { xHandle } = product.data;
  const status = await serverDb().transaction(async (tx) => {
    if (!(await lockDraft(tx, id.data))) return 'invalid' as const;
    if (xHandle !== null) {
      const term = `${HANDLE_PREFIX}${xHandle}`;
      const stored = await tx
        .select({ term: keywordSuggestions.term })
        .from(keywordSuggestions)
        .where(eq(keywordSuggestions.projectId, id.data));
      const listed = stored.some(
        (row) => row.term.toLowerCase() === term.toLowerCase(),
      );
      if (!listed && stored.length >= KEYWORD_CHOICES_MAX)
        return 'full' as const;
      if (!listed)
        await tx
          .insert(keywordSuggestions)
          .values({ projectId: id.data, term, group: 'handle' });
    }
    await tx.update(projects).set(product.data).where(eq(projects.id, id.data));
    return 'ok' as const;
  });
  return status === 'ok' ? { status, projectId: id.data } : { status };
}
