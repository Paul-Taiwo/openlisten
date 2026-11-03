import {
  roleAllows,
  type Capability,
  type WorkspaceRole,
} from '@openlisten/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import SettingsPage from '../app/settings/page.tsx';
import { ownerContext } from './fakes/ownerContext.ts';

const SENTINELS = [
  'sentinel-smtp.invalid',
  'sentinel-brief-to@invalid',
  'http://sentinel-ollama.invalid:11434',
];

const {
  mockMembersList,
  mockMembersTab,
  mockAppShell,
  mockSettingsPage,
  mockConnectionsData,
  mockProjectSources,
  mockProjectBrief,
  mockBriefTab,
} = vi.hoisted(() => ({
  mockMembersList: vi.fn(),
  mockMembersTab: vi.fn(() => null),
  mockAppShell: vi.fn(({ children }: { children: unknown }) => children),
  mockSettingsPage: vi.fn(),
  mockConnectionsData: vi.fn(),
  mockProjectSources: vi.fn(),
  mockProjectBrief: vi.fn(),
  mockBriefTab: vi.fn(),
}));

vi.mock('../components/members/MembersTab.tsx', () => ({
  MembersTab: mockMembersTab,
}));
vi.mock('next/headers', () => ({
  cookies: () => Promise.resolve({ get: () => ({ value: 'test-session' }) }),
}));
vi.mock('../lib/server/serverMembers.ts', () => ({
  serverMembers: () => ({ list: mockMembersList }),
}));
vi.mock('server-only', () => ({}));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('not-found');
  },
  redirect: (path: string) => {
    throw new Error(`redirect:${path}`);
  },
  useRouter: vi.fn(),
  usePathname: vi.fn(),
}));
vi.mock('../components/shell/AppShell.tsx', () => ({
  AppShell: mockAppShell,
}));
vi.mock('../lib/settings/queries/getSettingsPage.ts', () => ({
  getSettingsPage: mockSettingsPage,
}));
vi.mock('../lib/connections/queries/getConnections.ts', () => ({
  getConnections: mockConnectionsData,
}));
vi.mock('../lib/connections/projectSources.ts', () => ({
  projectSources: mockProjectSources,
}));
vi.mock('../lib/connections/settingsStatus.ts', () => ({
  settingsStatus: () => Promise.resolve('ok'),
}));
vi.mock('../lib/settings/queries/getBriefTab.ts', () => ({
  getBriefTab: mockBriefTab,
}));
vi.mock('../lib/settings/projectBrief.ts', () => ({
  projectBrief: mockProjectBrief,
}));
vi.mock('../lib/server/serverDb.ts', () => ({
  serverDb: () => {
    throw new Error('Unexpected database access in page test');
  },
}));

const schedule = { time: '08:00', timezone: 'UTC', quietDay: 'send' };

function asRole(role: WorkspaceRole, withProject = true) {
  mockSettingsPage.mockImplementation((capability: Capability) => {
    if (!roleAllows(role, capability)) throw new Error('not-found');
    return Promise.resolve({
      shell: {
        identity: {
          email: 'reader@example.test',
          superAdmin: false,
          workspace: {
            id: ownerContext.workspaceId,
            name: 'Zuripay team',
            role,
          },
          workspaces: [],
        },
        projects: [],
        project: null,
        packNames: [],
        spentUsd: 0,
        capUsd: 0,
        sourceCount: 0,
        suggestionCount: 0,
        canAddProject: true,
        projectLimit: null,
      },
      project: withProject
        ? {
            id: '00000000-0000-4000-8000-0000000000a1',
            product: {
              name: 'Zuripay',
              website: 'https://zuripay.example',
              description: 'Payments',
              xHandle: '',
            },
            keywords: ['Zuripay'],
            packs: [],
            installedPacks: [],
            xPolling: false,
            previewWorstCaseUsd: 0,
          }
        : null,
      context: { ...ownerContext, role },
    });
  });
}

async function render(section: string) {
  const page = await SettingsPage({
    searchParams: Promise.resolve({ section }),
  });
  return JSON.stringify(page);
}

beforeEach(() => {
  mockMembersList.mockReset();
  mockMembersList.mockResolvedValue({
    people: [],
    pending: [],
    enabled: false,
  });
  mockConnectionsData.mockReset();
  const connections = {
    projectId: '00000000-0000-4000-8000-0000000000a1',
    status: 'ok',
    routeRepairs: [],
    problems: [],
    repairable: false,
    revision: 1,
    stored: ['SMTP_HOST', 'BRIEF_TO'],
    fromEnv: [],
    secrets: [],
    values: {
      SMTP_HOST: SENTINELS[0],
      BRIEF_TO: SENTINELS[1],
      OLLAMA_BASE_URL: SENTINELS[2],
    },
    sources: { hn: true, lobsters: true, rss: [] },
  };
  mockConnectionsData.mockResolvedValue(connections);
  mockProjectSources.mockResolvedValue({
    projectName: 'Zuripay',
    listen: {
      x: false,
      reddit: false,
      github: false,
      bluesky: false,
      hn: true,
      lobsters: false,
    },
    ready: {
      x: false,
      reddit: false,
      github: false,
      bluesky: false,
      hn: true,
      lobsters: true,
    },
    rss: [],
    xPollIntervalMinutes: 30,
  });
  const brief = {
    useDefault: true,
    schedule,
    defaults: schedule,
    zones: ['UTC'],
  };
  mockProjectBrief.mockResolvedValue(brief);
  mockBriefTab.mockReset();
  mockBriefTab.mockResolvedValue({
    ...brief,
    connections,
    destinations: [],
  });
});

describe('settings data a member receives', () => {
  it.each(['sources', 'brief'])(
    'sends no workspace settings to a member on %s',
    async (section) => {
      asRole('member');
      const payload = await render(section);
      expect(mockConnectionsData).not.toHaveBeenCalled();
      expect(mockBriefTab).not.toHaveBeenCalled();
      for (const sentinel of SENTINELS) expect(payload).not.toContain(sentinel);
    },
  );

  it.each(['sources', 'brief'])(
    'gives an admin the settings form data on %s',
    async (section) => {
      asRole('admin');
      const payload = await render(section);
      const loader = section === 'sources' ? mockConnectionsData : mockBriefTab;
      expect(loader).toHaveBeenCalled();
      expect(payload).toContain(SENTINELS[0]);
    },
  );

  it.each([
    ['connections', 'sources'],
    ['email', 'brief'],
  ])(
    'redirects an old %s link to %s before loading any settings',
    async (old, section) => {
      asRole('member');
      await expect(render(old)).rejects.toThrow(
        `redirect:/settings?section=${section}`,
      );
      expect(mockSettingsPage).not.toHaveBeenCalled();
    },
  );

  it.each(['ai'])(
    'refuses a member’s direct link to %s before loading any settings',
    async (section) => {
      asRole('member');
      await expect(render(section)).rejects.toThrow('not-found');
      expect(mockSettingsPage).toHaveBeenCalledWith(
        'manage-settings',
        undefined,
      );
      expect(mockConnectionsData).not.toHaveBeenCalled();
    },
  );
});

describe('Members section permissions', () => {
  it.each(['admin', 'member'] as const)(
    'refuses %s before loading member data',
    async (role) => {
      asRole(role);
      await expect(render('members')).rejects.toThrow('not-found');
      expect(mockSettingsPage).toHaveBeenCalledWith(
        'manage-members',
        undefined,
      );
      expect(mockMembersList).not.toHaveBeenCalled();
    },
  );
});

describe('Members without a project', () => {
  it('loads an owner’s workspace membership before the first project exists', async () => {
    asRole('owner', false);
    await render('members');
    expect(mockMembersList).toHaveBeenCalledWith(
      'test-session',
      ownerContext.workspaceId,
    );
  });
});
