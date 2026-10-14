import { HANDLE_PREFIX } from '../constants.ts';
import type { ProductForm, SetupDraft } from '../types.ts';

export function productForm(draft: SetupDraft): ProductForm {
  return {
    name: draft.name,
    website: draft.website ?? '',
    description: draft.description,
    xHandle: draft.xHandle === null ? '' : `${HANDLE_PREFIX}${draft.xHandle}`,
  };
}
