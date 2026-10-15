'use server';

import { TransactionRollbackError } from 'drizzle-orm';

import { actionScope } from '../auth/actionScope.ts';
import { recheckScope } from '../auth/recheckScope.ts';
import { lockProject } from '../projects/lockProject.ts';
import { productFormSchema, projectIdSchema } from '../schemas.ts';
import { serverDb } from '../server/serverDb.ts';
import type { ProductForm, SaveProductResult } from '../types.ts';
import { applyProduct } from './applyProduct.ts';
import { openDraft } from './openDraft.ts';

export async function saveProductAction(
  draftId: string | null,
  workspaceId: string,
  form: ProductForm,
): Promise<SaveProductResult> {
  const context = await actionScope(
    ['manage-project'],
    draftId === null ? { workspaceId } : { projectId: draftId },
  );
  if (context === null) return { status: 'invalid' };
  const product = productFormSchema.safeParse(form);
  const id = projectIdSchema.nullable().safeParse(draftId);
  if (!product.success || !id.success) return { status: 'invalid' };
  try {
    return await serverDb().transaction(async (tx) => {
      if (!(await recheckScope(tx, context))) return { status: 'invalid' };
      const projectId =
        id.data ?? (await openDraft(tx, context.workspaceId, product.data));
      if ((await lockProject(tx, context, projectId, true)) === null)
        tx.rollback();
      const status = await applyProduct(tx, projectId, product.data);
      return status === 'ok' ? { status, projectId } : { status };
    });
  } catch (error) {
    if (error instanceof TransactionRollbackError) return { status: 'invalid' };
    throw error;
  }
}
