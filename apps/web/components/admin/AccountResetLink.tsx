'use client';

import { useEffect, useRef } from 'react';

import { ACCOUNTS_COPY } from '../../lib/constants.ts';
import type { AccountResetLinkProps } from '../../lib/types.ts';
import { Icon } from '../Icon.tsx';
import { Button } from '../ui/button.tsx';

export function AccountResetLink({
  link,
  copied,
  onCopy,
  onDone,
}: AccountResetLinkProps) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus();
  }, []);
  return (
    <section>
      <h2 ref={heading} tabIndex={-1} className="settings-heading outline-none">
        {ACCOUNTS_COPY.linkTitle}
      </h2>
      <p className="settings-lead">{ACCOUNTS_COPY.linkBody}</p>
      <textarea
        id="account-reset-link"
        readOnly
        rows={3}
        spellCheck={false}
        autoComplete="off"
        aria-label={ACCOUNTS_COPY.linkTitle}
        value={link}
        className="w-full rounded-lg border bg-(--field-surface) p-3 font-mono text-sm break-all"
      />
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <Button variant="outline" onClick={onCopy}>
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
