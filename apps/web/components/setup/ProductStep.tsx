'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition, type ChangeEvent } from 'react';

import {
  EMPTY_PRODUCT,
  PRODUCT_DESCRIPTION_MAX_LENGTH,
  PRODUCT_NAME_MAX_LENGTH,
  PRODUCT_PROBLEMS,
  SETUP_FORM_ID,
} from '../../lib/constants.ts';
import { saveProductAction } from '../../lib/setup/saveProductAction.ts';
import { setupUrl } from '../../lib/setup/setupUrl.ts';
import { submitTarget } from '../../lib/setup/submitTarget.ts';
import { productForm } from '../../lib/setup/productForm.ts';
import type { ProductForm, SetupDraft } from '../../lib/types.ts';
import { SetupCard } from './SetupCard.tsx';
import { SetupField } from './SetupField.tsx';
import { WizardFooter } from './WizardFooter.tsx';

export function ProductStep({
  draft,
  workspaceId,
}: {
  draft: SetupDraft | null;
  workspaceId: string;
}) {
  const router = useRouter();
  const [form, setForm] = useState<ProductForm>(
    draft === null ? EMPTY_PRODUCT : productForm(draft),
  );
  const [problem, setProblem] = useState<keyof typeof PRODUCT_PROBLEMS | null>(
    null,
  );
  const [pending, startTransition] = useTransition();
  const draftId = draft === null ? null : draft.id;
  const field = (key: keyof ProductForm) => ({
    value: form[key],
    onChange: (event: ChangeEvent<HTMLInputElement>) => {
      setForm({ ...form, [key]: event.target.value });
    },
  });
  return (
    <form
      id={SETUP_FORM_ID}
      onSubmit={(event) => {
        event.preventDefault();
        const target = submitTarget(event, 'keywords');
        startTransition(async () => {
          const result = await saveProductAction(
            draftId,
            workspaceId,
            form,
          ).catch(() => ({
            status: 'invalid' as const,
          }));
          if (result.status !== 'ok') {
            setProblem(result.status);
            return;
          }
          router.push(setupUrl(result.projectId, target));
        });
      }}
    >
      <SetupCard
        title="What should Openlisten listen for?"
        lead="Start with your product. You can edit these details later."
      >
        <div className="grid gap-5">
          <SetupField
            id="product-name"
            label="Product name"
            required
            maxLength={PRODUCT_NAME_MAX_LENGTH}
            {...field('name')}
          />
          <SetupField
            id="product-website"
            label="Website"
            type="url"
            required
            placeholder="https://"
            help="Used to understand the product and suggest relevant terms."
            {...field('website')}
          />
          <SetupField
            id="product-description"
            label="Product description"
            required
            maxLength={PRODUCT_DESCRIPTION_MAX_LENGTH}
            help="Describe the product in plain language. This informs relevance scoring."
            {...field('description')}
          />
          <SetupField
            id="product-handle"
            label="Product X handle"
            placeholder="@"
            pattern="@?[A-Za-z0-9_]{1,15}"
            help="Optional."
            {...field('xHandle')}
          />
          {problem === null ? null : (
            <p role="alert" className="text-xs text-danger">
              {PRODUCT_PROBLEMS[problem]}
            </p>
          )}
        </div>
      </SetupCard>
      <WizardFooter step="product" submitLabel="Continue" disabled={pending} />
    </form>
  );
}
