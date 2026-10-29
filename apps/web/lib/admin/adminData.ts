import 'server-only';

import {
  DEFAULT_OUTBOUND_PORTS,
  MAX_TCP_PORT,
  NETWORK_EXCEPTION_LABEL_MAX,
  OUTBOUND_SCHEMES,
  SMTP_TLS_MODES,
  loadPacks,
  adminConfig,
  adminLimitChoicesSchema,
  adminLimitsSchema,
  packCodes,
  readOAuthApplications,
  readAdminSettings,
  schema,
  firstOwnerState,
  tenancyEnabled,
} from '@openlisten/core';
import { asc, count, eq } from 'drizzle-orm';

import {
  ADMIN_ADVANCED_GROUPS,
  ADMIN_LIMIT_FIELDS,
  ADMIN_PRICE_GROUPS,
} from '../constants.ts';
import { callbackUrl } from '../oauth/callbackUrl.ts';
import { serverConfig } from '../server/serverConfig.ts';
import { serverDb } from '../server/serverDb.ts';
import type { CountRow, AdminData, AdminSection } from '../types.ts';
import { adminFields } from './adminFields.ts';
import { rangeSize } from './rangeSize.ts';

const { memberships, networkExceptions, projects, workspaces } = schema;

function bounds(key: (typeof ADMIN_LIMIT_FIELDS)[number]['key']): string {
  const { minValue, maxValue } = adminLimitChoicesSchema.shape[key].unwrap();
  return maxValue === null || !Number.isFinite(maxValue)
    ? `At least ${String(minValue)}.`
    : `From ${String(minValue)} to ${String(maxValue)}.`;
}

export async function adminData(
  section: Exclude<AdminSection, 'accounts'>,
): Promise<AdminData | 'unreadable'> {
  const db = serverDb();
  if (section === 'workspaces') {
    const [rows, members, owned] = await Promise.all([
      db.select().from(workspaces).orderBy(workspaces.name),
      db
        .select({ id: memberships.workspaceId, total: count() })
        .from(memberships)
        .groupBy(memberships.workspaceId),
      db
        .select({ id: projects.workspaceId, total: count() })
        .from(projects)
        .where(eq(projects.draft, false))
        .groupBy(projects.workspaceId),
    ]);
    const states = await Promise.all(
      rows.map(({ id }) => firstOwnerState(db, id)),
    );
    const total = (list: CountRow[], id: string) =>
      list.find((entry) => entry.id === id)?.total ?? 0;
    return {
      section,
      creationOpen: tenancyEnabled(),
      rows: rows.map(({ id, name, status }, index) => ({
        id,
        name,
        status,
        members: total(members, id),
        projects: total(owned, id),
        awaitingOwner: states[index] === 'awaiting',
      })),
    };
  }
  if (section === 'connected-apps') {
    const apps = await readOAuthApplications(db, process.env);
    return {
      section,
      apps: apps.map((app) => ({
        ...app,
        callbackUrl: callbackUrl(app.provider, serverConfig().APP_URL),
      })),
    };
  }
  if (section === 'network') {
    const [scopes, rows] = await Promise.all([
      db
        .select({
          id: workspaces.id,
          name: workspaces.name,
          status: workspaces.status,
          revision: workspaces.networkPolicyRevision,
        })
        .from(workspaces)
        .orderBy(asc(workspaces.name)),
      db
        .select({
          id: networkExceptions.id,
          revision: workspaces.networkPolicyRevision,
          workspaceId: workspaces.id,
          workspaceName: workspaces.name,
          label: networkExceptions.label,
          scheme: networkExceptions.scheme,
          host: networkExceptions.host,
          port: networkExceptions.port,
          address: networkExceptions.address,
          cidr: networkExceptions.cidr,
          smtpTls: networkExceptions.smtpTls,
        })
        .from(networkExceptions)
        .innerJoin(workspaces, eq(workspaces.id, networkExceptions.workspaceId))
        .where(eq(networkExceptions.scope, 'workspace'))
        .orderBy(asc(workspaces.name), asc(networkExceptions.label)),
    ]);
    return {
      section,
      workspaces: scopes.map(({ id, name, status, revision }) => ({
        id,
        name,
        revision,
        active: status === 'active',
      })),
      exceptions: rows.map((row) => ({
        ...row,
        addresses: row.cidr === null ? null : rangeSize(row.cidr),
      })),
      schemes: OUTBOUND_SCHEMES,
      smtpTlsModes: SMTP_TLS_MODES,
      smtpStandardPorts: DEFAULT_OUTBOUND_PORTS.smtp,
      labelMax: NETWORK_EXCEPTION_LABEL_MAX,
      portMax: MAX_TCP_PORT,
    };
  }
  const [state, effective] = await Promise.all([
    readAdminSettings(db),
    adminConfig(db, process.env),
  ]);
  if (state.status === 'invalid' || effective.status !== 'ok')
    return 'unreadable';
  const { settings, revision } = state;
  if (section === 'system-email')
    return {
      section,
      revision,
      email: {
        host: settings.email?.host ?? '',
        port: settings.email === undefined ? '' : String(settings.email.port),
        user: settings.email?.user ?? '',
        from: settings.email?.from ?? '',
        configured: settings.email !== undefined,
        passwordSaved: state.emailPasswordSaved,
      },
    };
  if (section === 'packs') {
    const [installed, used] = await Promise.all([
      loadPacks(await packCodes()),
      db.select({ packs: projects.packs }).from(projects),
    ]);
    return {
      section,
      revision,
      packs: installed.map(({ id, name, description }) => ({
        id,
        name,
        description,
        available: effective.config.REGION_PACKS.includes(id),
        projects: used.filter((project) => project.packs.includes(id)).length,
      })),
    };
  }
  if (section === 'prices')
    return {
      section,
      revision,
      groups: ADMIN_PRICE_GROUPS.map(({ id, title, fields }) => ({
        id,
        title,
        fields: adminFields(fields, settings.values),
      })),
    };
  if (section === 'advanced')
    return {
      section,
      revision,
      groups: ADMIN_ADVANCED_GROUPS.map(({ id, title, fields }) => ({
        id,
        title,
        fields: adminFields(fields, settings.values),
      })),
    };
  const defaults = adminLimitsSchema.parse({});
  return {
    section,
    revision,
    fields: ADMIN_LIMIT_FIELDS.map(({ key, label, unit }) => ({
      key,
      label,
      help: `${unit} ${bounds(key)}`,
      value:
        settings.limits[key] === undefined ? '' : String(settings.limits[key]),
      inherited: String(defaults[key]),
    })),
    jevModels: {
      key: 'JEV_MODELS',
      label: 'Allowed Jev models',
      help: 'Separate models with commas. Workspaces choose one of these.',
      value: settings.limits.JEV_MODELS?.join(', ') ?? '',
      inherited: defaults.JEV_MODELS.join(', '),
    },
  };
}
