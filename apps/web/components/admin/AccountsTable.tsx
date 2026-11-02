import Link from 'next/link';

import { ACCOUNTS_COPY } from '../../lib/constants.ts';
import { adminUrl } from '../../lib/admin/adminUrl.ts';
import type { AccountsTableProps } from '../../lib/types.ts';
import { Button } from '../ui/button.tsx';
import { Input } from '../ui/input.tsx';
import { AccountManager } from './AccountManager.tsx';

export function AccountsTable({ data }: AccountsTableProps) {
  if (data.selected !== null)
    return (
      <>
        <Link
          href={adminUrl('accounts', { q: data.filter })}
          className="mb-5 inline-block font-medium text-brand"
        >
          {ACCOUNTS_COPY.back}
        </Link>
        <AccountManager key={data.selected.id} account={data.selected} />
      </>
    );
  return (
    <>
      <form method="get" className="mb-5 flex flex-wrap gap-3">
        <input type="hidden" name="section" value="accounts" />
        <Input
          name="q"
          type="search"
          aria-label={ACCOUNTS_COPY.filter}
          placeholder={ACCOUNTS_COPY.filter}
          defaultValue={data.filter}
          className="h-10 max-w-xs max-sm:h-11"
        />
        <Button type="submit" variant="outline" className="h-10 max-sm:h-11">
          {ACCOUNTS_COPY.apply}
        </Button>
      </form>
      {data.rows.length === 0 ? (
        <p className="text-muted-foreground">{ACCOUNTS_COPY.none}</p>
      ) : (
        <div className="spend-table">
          <table className="w-full text-left">
            <thead className="bg-fill text-xs text-muted-foreground">
              <tr>
                <th scope="col" className="spend-head">
                  {ACCOUNTS_COPY.email}
                </th>
                <th scope="col" className="spend-head">
                  {ACCOUNTS_COPY.facts.role}
                </th>
                <th scope="col" className="spend-head">
                  <span className="sr-only">{ACCOUNTS_COPY.open}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {data.rows.map((row) => (
                <tr key={row.id}>
                  <td className="spend-cell break-all">{row.email}</td>
                  <td className="spend-cell">
                    {row.disabled ? (
                      <span className="tag">{ACCOUNTS_COPY.disabled}</span>
                    ) : row.superAdmin ? (
                      <span className="tag text-brand">
                        {ACCOUNTS_COPY.superAdmin}
                      </span>
                    ) : (
                      ACCOUNTS_COPY.roleMember
                    )}
                  </td>
                  <td className="spend-cell text-right">
                    <Link
                      href={adminUrl('accounts', {
                        q: data.filter,
                        account: row.id,
                      })}
                      aria-label={`${ACCOUNTS_COPY.open} ${row.email}`}
                      className="font-medium text-brand"
                    >
                      {ACCOUNTS_COPY.open}
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {data.more ? (
        <p className="mt-3 text-xs text-muted-foreground">
          {ACCOUNTS_COPY.more}
        </p>
      ) : null}
    </>
  );
}
