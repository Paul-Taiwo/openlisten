import {
  ADMIN_CREATE_REASON,
  WORKSPACE_CREATE_COPY,
} from '../../lib/constants.ts';
import type { WorkspacesTableProps } from '../../lib/types.ts';
import { Icon } from '../Icon.tsx';
import { Button } from '../ui/button.tsx';
import { OwnerLinkForm } from './OwnerLinkForm.tsx';

export function WorkspacesTable({
  rows,
  creationOpen,
  invitationDays,
}: WorkspacesTableProps) {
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
      {creationOpen ? (
        <>
          <div className="mt-5">
            <OwnerLinkForm invitationDays={invitationDays} />
          </div>
          {rows.some((row) => row.awaitingOwner) ? (
            <section className="mt-8">
              <h2 className="settings-heading">
                {WORKSPACE_CREATE_COPY.waitingTitle}
              </h2>
              <ul className="grid gap-4">
                {rows
                  .filter((row) => row.awaitingOwner)
                  .map((row) => (
                    <li key={row.id} className="grid gap-2">
                      <span className="font-bold break-words">{row.name}</span>
                      <div>
                        <OwnerLinkForm
                          invitationDays={invitationDays}
                          workspace={{ id: row.id, name: row.name }}
                        />
                      </div>
                    </li>
                  ))}
              </ul>
            </section>
          ) : null}
        </>
      ) : (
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
            {ADMIN_CREATE_REASON}
          </span>
        </div>
      )}
    </>
  );
}
