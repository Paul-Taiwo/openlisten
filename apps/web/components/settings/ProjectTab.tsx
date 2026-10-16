'use client';

import { cn } from 'cn';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState, useTransition, type ChangeEvent } from 'react';

import {
  PRODUCT_DESCRIPTION_MAX_LENGTH,
  PRODUCT_NAME_MAX_LENGTH,
  PROJECT_SAVE_PROBLEMS,
  UNAVAILABLE_PACK_NOTICE,
} from '../../lib/constants.ts';
import { saveProjectAction } from '../../lib/settings/saveProjectAction.ts';
import { settingsUrl } from '../../lib/settings/settingsUrl.ts';
import type {
  ProductForm,
  ProjectChange,
  ProjectSaveOutcome,
  SettingsProject,
} from '../../lib/types.ts';
import { SetupField } from '../setup/SetupField.tsx';
import { Button } from '../ui/button.tsx';
import { XQueryPanel } from './XQueryPanel.tsx';

export function ProjectTab({ project }: { project: SettingsProject }) {
  const router = useRouter();
  const [form, setForm] = useState<ProductForm>(project.product);
  const [outcome, setOutcome] = useState<ProjectSaveOutcome | null>(null);
  const [pending, startTransition] = useTransition();
  const change = useMemo<ProjectChange>(
    () => ({ kind: 'product', product: form }),
    [form],
  );
  const field = (key: keyof ProductForm) => ({
    value: form[key],
    onChange: (event: ChangeEvent<HTMLInputElement>) => {
      setForm({ ...form, [key]: event.target.value });
      setOutcome(null);
    },
  });
  return (
    <form
      className="max-w-[760px]"
      onSubmit={(event) => {
        event.preventDefault();
        if (pending) return;
        startTransition(async () => {
          const result = await saveProjectAction(project.id, change).catch(
            () => 'failed' as const,
          );
          setOutcome(result);
          if (result === 'ok') router.refresh();
        });
      }}
    >
      <section className="pb-6">
        <h2 className="settings-heading">Project</h2>
        <p className="settings-lead">
          Context for relevance scoring and your listening queries.
        </p>
        <div className="grid gap-[18px] wide:grid-cols-2 wide:gap-x-6">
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
            {...field('website')}
          />
          <div className="wide:col-span-2">
            <SetupField
              id="product-description"
              label="Product description"
              required
              maxLength={PRODUCT_DESCRIPTION_MAX_LENGTH}
              {...field('description')}
            />
          </div>
          <SetupField
            id="product-handle"
            label="Product X handle"
            placeholder="@"
            pattern="@?[A-Za-z0-9_]{1,15}"
            help="Optional."
            {...field('xHandle')}
          />
        </div>
        {project.xPolling &&
        project.previewWorstCaseUsd !== null &&
        form.xHandle !== project.product.xHandle ? (
          <XQueryPanel
            projectId={project.id}
            change={change}
            worstCaseUsd={project.previewWorstCaseUsd}
          />
        ) : null}
      </section>
      <section className="settings-section">
        <h2 className="settings-heading">Keywords</h2>
        <p className="settings-lead">
          Changes affect future polls. Preview X cost before saving.
        </p>
        <ul className="flex flex-wrap gap-2">
          {project.keywords.map((keyword) => (
            <li key={keyword} className="tag">
              {keyword}
            </li>
          ))}
        </ul>
        <Button
          asChild
          variant="outline"
          className="mt-[18px] h-8 max-sm:h-11 dark:border-line dark:bg-surface dark:hover:bg-accent"
        >
          <Link href={settingsUrl(project.id, 'keywords')}>Edit keywords</Link>
        </Button>
      </section>
      <section className="settings-section">
        <h2 className="settings-heading">Region packs</h2>
        <div className="flex items-center justify-between gap-4">
          <div>
            {project.packs.length === 0 ? (
              <p className="text-muted-foreground">
                No region pack. Global labels only.
              </p>
            ) : (
              <ul className="flex flex-wrap gap-2">
                {project.packs.map((pack) => (
                  <li
                    key={pack.id}
                    className={cn(
                      'tag',
                      pack.installed ? 'text-brand' : 'text-(--warning)',
                    )}
                  >
                    {pack.id.toUpperCase()} · {pack.name}
                  </li>
                ))}
              </ul>
            )}
            <p className="mt-[9px] text-xs text-muted-foreground">
              Local phrases and labels map to the global taxonomy.
            </p>
          </div>
          <Button
            asChild
            variant="outline"
            className="h-8 max-sm:h-11 dark:border-line dark:bg-surface dark:hover:bg-accent"
          >
            <Link href={settingsUrl(project.id, 'region')}>Change</Link>
          </Button>
        </div>
        {project.packs
          .filter((pack) => !pack.installed)
          .map((pack) => (
            <p
              key={pack.id}
              role="status"
              className="mt-4 rounded-md bg-fill p-4 text-(--warning)"
            >
              {UNAVAILABLE_PACK_NOTICE(pack.id)}
            </p>
          ))}
      </section>
      <div className="mt-[25px] flex items-center justify-between gap-4">
        <span
          aria-live="polite"
          className={
            outcome === null || outcome === 'ok'
              ? 'text-xs text-muted-foreground'
              : 'text-xs text-danger'
          }
        >
          {outcome === null
            ? null
            : outcome === 'ok'
              ? 'Saved.'
              : PROJECT_SAVE_PROBLEMS[outcome]}
        </span>
        <Button
          type="submit"
          disabled={pending}
          className="h-8 px-[17px] max-sm:h-11"
        >
          {pending ? 'Saving…' : 'Save changes'}
        </Button>
      </div>
    </form>
  );
}
