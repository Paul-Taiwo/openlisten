import { INVITATION_TTL_DAYS, roleAllows } from '@openlisten/core';
import { membersData } from '../../lib/members/membersData.ts';
import { settingsCapability } from '../../lib/settings/settingsCapability.ts';
import { MembersTab } from '../../components/members/MembersTab.tsx';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';

import { Suspense } from 'react';
import { DeleteDialog } from '../../components/accounts/DeleteDialog.tsx';
import { McpTokensSection } from '../../components/mcp/McpTokensSection.tsx';
import { McpTokensLoading } from '../../components/mcp/McpTokensLoading.tsx';
import { EmptyState } from '../../components/EmptyState.tsx';
import { Icon } from '../../components/Icon.tsx';
import { AiTab } from '../../components/settings/AiTab.tsx';
import { BriefFacts } from '../../components/settings/BriefFacts.tsx';
import { BriefTab } from '../../components/settings/BriefTab.tsx';
import { ConfigUnavailable } from '../../components/settings/ConfigUnavailable.tsx';
import { DefaultsTab } from '../../components/settings/DefaultsTab.tsx';
import { ProjectFacts } from '../../components/settings/ProjectFacts.tsx';
import { ProjectTab } from '../../components/settings/ProjectTab.tsx';
import { RoutesTab } from '../../components/settings/RoutesTab.tsx';
import { ScopeNote } from '../../components/settings/ScopeNote.tsx';
import { SettingsNav } from '../../components/settings/SettingsNav.tsx';
import { SourcesFacts } from '../../components/settings/SourcesFacts.tsx';
import { SourcesTab } from '../../components/settings/SourcesTab.tsx';
import { AppShell } from '../../components/shell/AppShell.tsx';
import { NoWorkspace } from '../../components/shell/NoWorkspace.tsx';
import { Button } from '../../components/ui/button.tsx';
import { getConnections } from '../../lib/connections/queries/getConnections.ts';
import { getLiveSources } from '../../lib/connections/queries/getLiveSources.ts';
import { getMemberSources } from '../../lib/connections/queries/getMemberSources.ts';
import {
  DELETE_COPY,
  MOVED_SETTINGS_SECTIONS,
  NEW_PROJECT_LABEL,
  NO_PROJECT_MEMBER,
  PROJECT_SETTINGS_SECTIONS,
  READ_ONLY_SETTINGS,
  SAMPLE_COPY,
  SETTINGS_SECTION_NAMES,
  SETUP_PATH,
  WORKSPACE_SETTINGS_SECTIONS,
} from '../../lib/constants.ts';
import { getRoutes } from '../../lib/routes/queries/getRoutes.ts';
import {
  movedSettingsSectionSchema,
  settingsParamsSchema,
} from '../../lib/schemas.ts';
import { settingsUrl } from '../../lib/settings/settingsUrl.ts';
import { getBriefTab } from '../../lib/settings/queries/getBriefTab.ts';
import { getDefaults } from '../../lib/settings/queries/getDefaults.ts';
import { getMemberBrief } from '../../lib/settings/queries/getMemberBrief.ts';
import { getSettingsPage } from '../../lib/settings/queries/getSettingsPage.ts';

export const metadata: Metadata = { title: 'Settings' };

export default async function SettingsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const {
    section,
    project: requested,
    connect,
    removed,
    cleanupBefore,
  } = settingsParamsSchema.parse(params);
  const moved = movedSettingsSectionSchema.safeParse(params.section);
  if (moved.success)
    redirect(
      settingsUrl(requested ?? null, MOVED_SETTINGS_SECTIONS[moved.data]),
    );
  if (section === null) notFound();
  const inProject = PROJECT_SETTINGS_SECTIONS.some((id) => id === section);
  const settings = await getSettingsPage(
    settingsCapability(section),
    requested,
  );
  if (settings === null) return <NoWorkspace title="Settings" />;
  const { shell, project, context, ready } = settings;
  const { workspace } = shell.identity;
  if (workspace === null) notFound();
  const can = {
    project: roleAllows(context.role, 'manage-project'),
    routes: roleAllows(context.role, 'manage-routes'),
    settings: roleAllows(context.role, 'manage-settings'),
  };
  const editable =
    section === 'routes' ? can.routes : inProject ? can.project : true;
  const deleteVariant = shell.project?.sample === true ? 'sample' : 'project';
  const deleteCopy = DELETE_COPY[deleteVariant];
  return (
    <AppShell shell={shell} title="Settings">
      <div className="w-full max-w-(--app-content-width) p-6 max-sm:px-4 wide:p-8">
        {project === null && section !== 'members' && section !== 'mcp' ? (
          <EmptyState
            title="No project yet"
            body={
              can.project
                ? 'Set up a project to start listening.'
                : NO_PROJECT_MEMBER
            }
            action={
              can.project ? (
                <Button asChild className="h-8 max-sm:h-11">
                  <Link href={SETUP_PATH}>Start setup</Link>
                </Button>
              ) : undefined
            }
          />
        ) : (
          <div className="grid gap-[18px] wide:grid-cols-[220px_minmax(0,1fr)] wide:gap-10">
            <SettingsNav
              projectId={project?.id ?? null}
              projectName={project?.product.name ?? 'No project'}
              workspaceName={workspace.name}
              workspaceSections={WORKSPACE_SETTINGS_SECTIONS.filter((id) =>
                roleAllows(context.role, settingsCapability(id)),
              )}
              current={section}
            />
            <div className="max-w-[760px] min-w-0">
              <div
                className={
                  section === 'mcp'
                    ? 'mcp-settings-heading mb-[22px]'
                    : 'mb-[22px]'
                }
              >
                <p className="text-xs font-semibold text-muted-foreground">
                  {inProject && project !== null
                    ? `This project · ${project.product.name}`
                    : `Workspace · ${workspace.name}`}
                </p>
                <div className="mt-1 flex flex-wrap items-center justify-between gap-3">
                  <h1 className="text-2xl font-semibold">
                    {SETTINGS_SECTION_NAMES[section]}
                  </h1>
                  {section === 'project' &&
                  can.project &&
                  shell.projectLimit === null ? (
                    <Button
                      asChild
                      variant="outline"
                      className="h-8 max-sm:h-11"
                    >
                      <Link href={SETUP_PATH}>
                        <Icon name="plus" />
                        {NEW_PROJECT_LABEL}
                      </Link>
                    </Button>
                  ) : null}
                </div>
              </div>
              {editable ? null : <ScopeNote>{READ_ONLY_SETTINGS}</ScopeNote>}
              {section === 'mcp' ? (
                <Suspense
                  key={context.workspaceId}
                  fallback={<McpTokensLoading />}
                >
                  <McpTokensSection
                    workspaceId={context.workspaceId}
                    workspaceName={workspace.name}
                    creatorEmail={shell.identity.email}
                    navigationKey={requested ?? ''}
                  />
                </Suspense>
              ) : section === 'members' ? (
                <>
                  <MembersTab
                    invitationDays={INVITATION_TTL_DAYS}
                    key={context.workspaceId}
                    data={await membersData(context.workspaceId)}
                    workspaceId={context.workspaceId}
                    workspaceName={workspace.name}
                    userId={context.principal.userId}
                  />
                  {roleAllows(context.role, 'manage-ownership') ? (
                    <section className="mt-8 border-t pt-5">
                      <h2 className="settings-heading">
                        {DELETE_COPY.workspace.title}
                      </h2>
                      <p className="mb-4 text-muted-foreground">
                        {DELETE_COPY.workspace.body}
                      </p>
                      <DeleteDialog
                        target={{
                          kind: 'workspace',
                          workspaceId: context.workspaceId,
                          name: workspace.name,
                        }}
                      />
                    </section>
                  ) : null}
                </>
              ) : project === null ? null : shell.project?.sample === true &&
                inProject &&
                section !== 'project' ? (
                <EmptyState
                  title={SAMPLE_COPY.settingsTitle}
                  body={SAMPLE_COPY.settingsBody}
                  action={
                    <Button asChild className="h-8 max-sm:h-11">
                      <Link href={SETUP_PATH}>Start setup</Link>
                    </Button>
                  }
                />
              ) : (
                <>
                  {section === 'project' ? (
                    editable ? (
                      <ProjectTab key={project.id} project={project} />
                    ) : (
                      <ProjectFacts project={project} />
                    )
                  ) : null}
                  {section === 'project' && can.project ? (
                    <section className="mt-8 max-w-[760px] border-t pt-5">
                      <h2 className="settings-heading">{deleteCopy.title}</h2>
                      <p className="mb-4 text-muted-foreground">
                        {deleteCopy.body}
                      </p>
                      <DeleteDialog
                        target={{
                          kind: 'project',
                          projectId: project.id,
                          name: project.product.name,
                          variant: deleteVariant,
                        }}
                      />
                    </section>
                  ) : null}
                  {section === 'sources' ||
                  section === 'brief' ||
                  section === 'defaults' ? (
                    ready === null ? (
                      <ConfigUnavailable />
                    ) : null
                  ) : null}
                  {section === 'sources' && ready !== null ? (
                    editable ? (
                      <SourcesTab
                        key={project.id}
                        projectId={project.id}
                        manageKeys={can.settings}
                        data={await getLiveSources(context, ready, project)}
                      />
                    ) : (
                      <SourcesFacts
                        data={await getMemberSources(context, ready, project)}
                      />
                    )
                  ) : null}
                  {section === 'routes' ? (
                    <RoutesTab
                      projectId={project.id}
                      editable={editable}
                      connect={connect}
                      removed={removed}
                      data={await getRoutes(
                        context,
                        {
                          id: project.id,
                          packs: project.packs.map((pack) => pack.id),
                        },
                        cleanupBefore ?? null,
                      )}
                    />
                  ) : null}
                  {section === 'brief' && ready !== null ? (
                    editable ? (
                      <BriefTab
                        key={project.id}
                        projectId={project.id}
                        projectName={project.product.name}
                        manageEmail={can.settings}
                        manageRoutes={can.routes}
                        data={await getBriefTab(context, ready, project.id)}
                      />
                    ) : (
                      <BriefFacts
                        data={await getMemberBrief(context, ready, project.id)}
                      />
                    )
                  ) : null}
                  {section === 'ai' ? (
                    <AiTab
                      key={project.id}
                      projectId={project.id}
                      workspaceName={workspace.name}
                      data={await getConnections(context, project.id)}
                    />
                  ) : null}
                  {section === 'defaults' && ready !== null ? (
                    <DefaultsTab
                      key={project.id}
                      projectId={project.id}
                      workspaceName={workspace.name}
                      data={await getDefaults(context, ready)}
                    />
                  ) : null}
                </>
              )}
            </div>
          </div>
        )}
      </div>
    </AppShell>
  );
}
