import {
  BUDGET_NAMES,
  NON_BREAKING_HYPHEN,
  SPEND_CAPS_UNAVAILABLE,
} from '../../lib/constants.ts';
import { formatCents } from '../../lib/format/formatCents.ts';
import type { RecordedSpend } from '../../lib/types.ts';

export function RecordedSpendView({ data }: { data: RecordedSpend }) {
  return (
    <>
      <div className="mb-8 grid gap-4 sm:grid-cols-2 wide:gap-6">
        {data.providers.map(({ provider, spentUsd }) => (
          <section key={provider} className="budget-card">
            <h2 className="text-lg leading-[1.4] font-semibold">
              {BUDGET_NAMES[provider]}
            </h2>
            <div className="mt-6 mb-1 font-mono text-3xl">
              {formatCents(spentUsd)}
              <small className="ml-5 font-sans text-sm text-muted-foreground">
                this month
              </small>
            </div>
            <p className="text-xs text-muted-foreground">
              {SPEND_CAPS_UNAVAILABLE}
            </p>
          </section>
        ))}
      </div>
      {data.queries.length === 0 ? null : (
        <div className="spend-table">
          <table className="w-full table-fixed text-left">
            <thead className="bg-fill text-xs text-muted-foreground">
              <tr>
                <th className="spend-head">Query</th>
                <th className="spend-head w-[30%]">Spent</th>
              </tr>
            </thead>
            <tbody>
              {data.queries.map((row) => (
                <tr key={row.query}>
                  <td className="border-t p-4 font-bold break-words max-sm:p-3">
                    {row.query.replaceAll('-', NON_BREAKING_HYPHEN)}
                  </td>
                  <td className="spend-cell">{formatCents(row.spentUsd)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
