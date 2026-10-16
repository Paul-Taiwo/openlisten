import { INSTANCE_CREATE_REASON } from '../../lib/constants.ts';
import type { InstanceWorkspace } from '../../lib/types.ts';
import { Icon } from '../Icon.tsx';
import { Button } from '../ui/button.tsx';

export function WorkspacesTable({ rows }: { rows: InstanceWorkspace[] }) {
  return (
    <>
      <div className="spend-table">
        <table className="w-full text-left">
          <thead className="bg-fill text-xs text-muted-foreground">
            <tr>
              <th scope="col" className="spend-head">
                Workspace
              </th>
              <th scope="col" className="spend-head">
                Members
              </th>
              <th scope="col" className="spend-head">
                Projects
              </th>
              <th scope="col" className="spend-head">
                Status
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id}>
                <td className="spend-cell font-bold break-words">{row.name}</td>
                <td className="spend-cell">{String(row.members)}</td>
                <td className="spend-cell">{String(row.projects)}</td>
                <td className="spend-cell">
                  <span
                    className={
                      row.status === 'active' ? 'tag text-brand' : 'tag'
                    }
                  >
                    {row.status === 'active' ? 'Active' : 'Suspended'}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="mt-5 flex flex-wrap items-center gap-3">
        <Button
          type="button"
          variant="outline"
          disabled
          aria-describedby="create-reason"
          className="h-8 max-sm:h-11"
        >
          <Icon name="plus" />
          Create workspace
        </Button>
        <span id="create-reason" className="text-xs text-muted-foreground">
          {INSTANCE_CREATE_REASON}
        </span>
      </div>
    </>
  );
}
