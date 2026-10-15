'use server';

import { requireSession } from '../auth/requireSession.ts';
import { lockProject } from '../projects/lockProject.ts';
import { productFormSchema, projectIdSchema } from '../schemas.ts';
import { serverDb } from '../server/serverDb.ts';
import type { ProductForm, SaveProductResult } from '../types.ts';
import { applyProduct } from './applyProduct.ts';
import { openDraft } from './openDraft.ts';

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
  const status = await serverDb().transaction(async (tx) => {
    if ((await lockProject(tx, id.data, true)) === null)
      return 'invalid' as const;
    return applyProduct(tx, id.data, product.data);
  });
  return status === 'ok' ? { status, projectId: id.data } : { status };
}
