'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';

import {
  ACCOUNT_PATH,
  ACCOUNTS_COPY,
  LOGIN_PATH,
} from '../../lib/constants.ts';
import { resetAccountAction } from '../../lib/admin/actions/resetAccountAction.ts';
import { setSuperAdminAction } from '../../lib/admin/actions/setSuperAdminAction.ts';
import { unlockAccountAction } from '../../lib/admin/actions/unlockAccountAction.ts';
import { signInLine } from '../../lib/admin/signInLine.ts';
import { formatDate } from '../../lib/format/formatDate.ts';
import type {
  AccountManagerProps,
  AccountProblem,
  AdminResetResult,
  SuperAdminResult,
} from '../../lib/types.ts';
import { ReadFacts } from '../settings/ReadFacts.tsx';
import { SetupField } from '../setup/SetupField.tsx';
import { useToast } from '../toast/useToast.ts';
import { Button } from '../ui/button.tsx';
import { AccountResetLink } from './AccountResetLink.tsx';
import { SuperAdminAccess } from './SuperAdminAccess.tsx';

export function AccountManager({ account }: AccountManagerProps) {
  const router = useRouter();
  const toast = useToast();
  const [password, setPassword] = useState('');
  const [wrongPassword, setWrongPassword] = useState(false);
  const [link, setLink] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [pending, setPending] = useState(false);
  const busy = useRef(false);
  const epoch = useRef(0);
  const reveal = useRef(0);
  const passwordField = useRef<HTMLInputElement>(null);
  const accessHeading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    const clear = () => {
      epoch.current += 1;
      reveal.current += 1;
      flushSync(() => {
        setLink(null);
        setCopied(false);
        setPassword('');
        setWrongPassword(false);
        setPending(false);
      });
      busy.current = false;
    };
    window.addEventListener('pagehide', clear);
    window.addEventListener('pageshow', clear);
    return () => {
      epoch.current += 1;
      reveal.current += 1;
      window.removeEventListener('pagehide', clear);
      window.removeEventListener('pageshow', clear);
    };
  }, []);

  const finish = (problem: AccountProblem | null, success: string) => {
    setWrongPassword(problem === 'password');
    if (problem === 'password') passwordField.current?.focus();
    if (problem !== null && problem !== 'password')
      toast(ACCOUNTS_COPY.problems[problem], 'error');
    if (problem !== null) return;
    setPassword('');
    toast(success, 'success');
    router.refresh();
  };

  const run = async <T,>(
    action: () => Promise<T>,
    done: (result: T) => void,
  ) => {
    if (busy.current) return;
    busy.current = true;
    const trigger = document.querySelector<HTMLElement>(':focus');
    setPending(true);
    const version = epoch.current;
    const result = await action();
    if (epoch.current !== version) return;
    busy.current = false;
    flushSync(() => {
      setPending(false);
    });
    trigger?.focus();
    done(result);
  };

  if (link !== null)
    return (
      <AccountResetLink
        link={link}
        copied={copied}
        onCopy={() => {
          const shown = reveal.current;
          navigator.clipboard.writeText(link).then(
            () => {
              if (reveal.current === shown) setCopied(true);
            },
            () => {
              if (reveal.current !== shown) return;
              document
                .querySelector<HTMLTextAreaElement>('#account-reset-link')
                ?.select();
            },
          );
        }}
        onDone={() => {
          reveal.current += 1;
          setLink(null);
          setCopied(false);
          router.refresh();
        }}
      />
    );

  const canReset =
    !account.self && !account.disabled && account.mailer !== 'unusable';
  return (
    <section>
      <h2 className="settings-heading break-all">{account.email}</h2>
      <ReadFacts
        rows={[
          [
            ACCOUNTS_COPY.facts.role,
            account.disabled
              ? ACCOUNTS_COPY.disabled
              : account.superAdmin
                ? ACCOUNTS_COPY.superAdmin
                : ACCOUNTS_COPY.roleMember,
          ],
          [
            ACCOUNTS_COPY.facts.created,
            formatDate(account.createdAt, 'UTC', {
              day: 'numeric',
              month: 'short',
              year: 'numeric',
            }),
          ],
          [ACCOUNTS_COPY.facts.limit, signInLine(account)],
          ...(account.lastMail === null
            ? []
            : ([
                [
                  ACCOUNTS_COPY.facts.lastEmail,
                  ACCOUNTS_COPY.mail[account.lastMail],
                ],
              ] satisfies [string, string][])),
        ]}
      />
      <p className="mt-2 text-xs text-muted-foreground">
        {ACCOUNTS_COPY.limitHelp}
      </p>
      {account.disabled ? null : (
        <form
          className="mt-6"
          onSubmit={(event) => {
            event.preventDefault();
          }}
        >
          <div className="sm:max-w-sm">
            <SetupField
              ref={passwordField}
              id="account-admin-password"
              label={ACCOUNTS_COPY.password}
              help={ACCOUNTS_COPY.passwordHelp}
              error={
                wrongPassword ? ACCOUNTS_COPY.problems.password : undefined
              }
              type="password"
              autoComplete="current-password"
              disabled={pending}
              value={password}
              onChange={(event) => {
                setPassword(event.target.value);
              }}
            />
          </div>
          <div className="mt-6 grid gap-5">
            {account.self ? (
              <p className="text-muted-foreground">{ACCOUNTS_COPY.selfReset}</p>
            ) : account.mailer === 'unusable' ? (
              <p className="text-muted-foreground">
                {ACCOUNTS_COPY.problems['email-broken']}
              </p>
            ) : null}
            {canReset ? (
              <div>
                <Button
                  type="button"
                  disabled={pending}
                  onClick={() => {
                    void run(
                      () =>
                        resetAccountAction(account.id, password).catch(
                          (): AdminResetResult => ({ status: 'failed' }),
                        ),
                      (result) => {
                        if (result.status !== 'link') {
                          finish(
                            result.status === 'sent' ? null : result.status,
                            ACCOUNTS_COPY.sent,
                          );
                          return;
                        }
                        setPassword('');
                        setWrongPassword(false);
                        reveal.current += 1;
                        setCopied(false);
                        setLink(result.link);
                      },
                    );
                  }}
                >
                  {account.mailer === 'ok'
                    ? ACCOUNTS_COPY.sendReset
                    : ACCOUNTS_COPY.createLink}
                </Button>
                <p className="mt-2 text-xs text-muted-foreground">
                  {account.mailer === 'ok'
                    ? ACCOUNTS_COPY.sendResetHelp
                    : ACCOUNTS_COPY.createLinkHelp}
                </p>
              </div>
            ) : null}
            <div>
              <Button
                type="button"
                variant="outline"
                disabled={pending}
                onClick={() => {
                  void run(
                    () =>
                      unlockAccountAction(account.id, password).catch(
                        () => 'failed' as const,
                      ),
                    (result) => {
                      finish(
                        result === 'ok' ? null : result,
                        ACCOUNTS_COPY.unlocked,
                      );
                    },
                  );
                }}
              >
                {ACCOUNTS_COPY.unlock}
              </Button>
              <p className="mt-2 text-xs text-muted-foreground">
                {ACCOUNTS_COPY.unlockHelp}
              </p>
            </div>
            <div className="border-t pt-5">
              <h3
                ref={accessHeading}
                tabIndex={-1}
                className="mb-3 font-medium outline-none"
              >
                {ACCOUNTS_COPY.access.title}
              </h3>
              <SuperAdminAccess
                key={String(account.superAdmin)}
                account={account}
                pending={pending}
                onChange={(superAdmin, acknowledged) => {
                  void run(
                    () =>
                      setSuperAdminAction(
                        { targetId: account.id, superAdmin, acknowledged },
                        password,
                      ).catch((): SuperAdminResult => 'failed'),
                    (result) => {
                      if (result === 'unchanged') {
                        router.refresh();
                        return;
                      }
                      if (result === 'ok' && account.self && !superAdmin) {
                        window.location.assign(
                          account.earlyAccess ? LOGIN_PATH : ACCOUNT_PATH,
                        );
                        return;
                      }
                      finish(
                        result === 'ok' ? null : result,
                        superAdmin
                          ? ACCOUNTS_COPY.access.granted
                          : ACCOUNTS_COPY.access.revoked,
                      );
                      if (result === 'ok') accessHeading.current?.focus();
                    },
                  );
                }}
              />
            </div>
          </div>
        </form>
      )}
    </section>
  );
}
