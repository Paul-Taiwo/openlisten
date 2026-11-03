import {
  WORKSPACE_CREATE_COPY,
  WORKSPACE_PLAN_COPY,
} from '../../lib/constants.ts';
import type { WorkspacesTableProps } from '../../lib/types.ts';
import { OwnerLinkForm } from './OwnerLinkForm.tsx';
import { WorkspacePlanSelect } from './WorkspacePlanSelect.tsx';

export function WorkspacesTable({
  rows,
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
              <th scope="col" className="spend-head">
                {WORKSPACE_PLAN_COPY.column}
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
                <td className="spend-cell">
                  <WorkspacePlanSelect workspace={row} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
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
  );
}
