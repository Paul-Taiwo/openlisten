'use client';

import { useEffect, useId, useRef } from 'react';

import { ACCOUNTS_COPY } from '../../lib/constants.ts';
import type { OneTimeLinkProps } from '../../lib/types.ts';
import { Icon } from '../Icon.tsx';
import { Button } from '../ui/button.tsx';

export function OneTimeLink({
  title,
  body,
  link,
  copied,
  onCopy,
  onDone,
}: OneTimeLinkProps) {
  const heading = useRef<HTMLHeadingElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const id = useId();
  useEffect(() => {
    heading.current?.focus();
  }, []);
  return (
    <section>
      <h2 ref={heading} tabIndex={-1} className="settings-heading outline-none">
        {title}
      </h2>
      <p className="settings-lead">{body}</p>
      <textarea
        ref={field}
        id={id}
        readOnly
        rows={3}
        spellCheck={false}
        autoComplete="off"
        aria-label={title}
        value={link}
        className="w-full rounded-lg border bg-(--field-surface) p-3 font-mono text-sm break-all"
      />
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <Button
          variant="outline"
          onClick={() => {
            onCopy(() => {
              field.current?.select();
            });
          }}
        >
          <Icon name={copied ? 'check' : 'copy'} />
          {ACCOUNTS_COPY.copy}
        </Button>
        <Button onClick={onDone}>{ACCOUNTS_COPY.done}</Button>
        <span role="status" className="text-xs text-brand">
          {copied ? ACCOUNTS_COPY.copied : ''}
        </span>
      </div>
    </section>
  );
}
