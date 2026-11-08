import type { ChildProcess } from 'node:child_process';

import type { ReactNode } from 'react';
import type { z } from 'zod';

import type {
  AccountMailState,
  DeleteBlocker,
  AccountDeleteOutcome,
  AdminResetOutcome,
  SignInStatus,
  SystemMailer,
  SuperAdminDemotion,
  SuperAdminOutcome,
  MemberChangeResult,
  TeamDiscoveryResult,
  McpTokenMetadata,
  McpScope,
  BriefSchedule,
  BudgetProvider,
  Capability,
  Config,
  AdminLimits,
  CoreLabel,
  createRedis,
  Db,
  KeywordGroup,
  LimitImpact,
  schema,
  Sentiment,
  WorkspaceContext,
  WorkspaceRole,
  WorkspaceState,
  StepUpProof,
  AdminChange,
  OAuthApplicationOutcome,
  OAuthApplicationSummary,
  OAuthProvider,
  CleanupView,
  CleanupCursor,
  ConnectStartOutcome,
  OutboundRefusalOutcome,
  OutboundScheme,
  SmtpTlsMode,
  MentionState,
  PlanId,
  WorkspacePlanOutcome,
} from '@openlisten/core';
import type { Brief, OutputConfig, RouteUpdate } from '@openlisten/outputs';

import type {
  BRAND_ICON_NAMES,
  DEFAULTS_KEYS,
  ACCOUNTS_COPY,
  ADMIN_SECTIONS,
  LISTEN_SOURCE_TYPES,
  NETWORK_FORM_KEYS,
  NETWORK_RISKS,
  SETTINGS_SECTION_IDS,
  SOURCE_TYPES,
  UI_ICON_NAMES,
} from './constants.ts';
import type {
  connectionCheckSchema,
  adminFormSchema,
  networkAcknowledgementSchema,
  networkFormSchema,
  networkProposalSchema,
  connectionsFormSchema,
  costFormSchema,
  routeChangeSchema,
  routeInputSchema,
  routesSaveSchema,
  feedParamsSchema,
  keywordChoicesSchema,
  previewMemorySchema,
  productFormSchema,
  projectChangeSchema,
  briefChoiceSchema,
  liveSourcesSchema,
  saveSettingsTabInputSchema,
  settingsTabFormSchema,
  setupParamsSchema,
  themeSchema,
} from './schemas.ts';

export type { MentionState };
export type Theme = z.infer<typeof themeSchema>;

export interface LoginState {
  error: string | null;
}

export interface SignupState {
  error: string | null;
  sent: boolean;
}

export type UiIconName = (typeof UI_ICON_NAMES)[number];
export type BrandIconName = (typeof BRAND_ICON_NAMES)[number];

export interface ShellProject {
  id: string;
  name: string;
  sample: boolean;
}

export interface ReadyConfig {
  config: Config;
  limits: AdminLimits;
}

export interface ShellData {
  identity: ShellIdentity;
  projects: ShellProject[];
  project: ShellProject | null;
  packNames: string[];
  spend: { spentUsd: number; capUsd: number } | null;
  sourceCount: number;
  suggestionCount: number;
  canAddProject: boolean;
  projectLimit: number | null;
  resumed: boolean;
}

export type FeedParams = z.infer<typeof feedParamsSchema>;
export type SourceType = (typeof SOURCE_TYPES)[number];

export interface LabelOption {
  id: string;
  parent: CoreLabel;
  name: string;
}

export interface MentionCopy {
  sourceType: SourceType;
  author: string | null;
}

export interface FeedSection {
  key: string;
  title: string | undefined;
  items: FeedMention[];
}

export interface FeedMention {
  id: string;
  sourceType: SourceType;
  url: string;
  author: string | null;
  text: string;
  age: string;
  relevance: number | null;
  label: string | null;
  parentLabel: CoreLabel | null;
  sentiment: Sentiment | null;
  summary: string | null;
  state: MentionState;
  matchedKeywords: string[];
  copies: MentionCopy[];
}

export interface ActionResult {
  ok: boolean;
}

export type KeywordsSaveResult =
  ActionResult | { ok: false; problem: 'plan-keywords' };

export interface ProjectRow {
  id: string;
  name: string;
  packs: string[];
  sample: boolean;
}

export interface ProjectChoice {
  all: ProjectRow[];
  current: ProjectRow | null;
}

export type FeedRetry =
  | { kind: 'handle'; id: string; state: MentionState }
  | { kind: 'undo'; id: string; state: MentionState }
  | { kind: 'relabel'; id: string; option: LabelOption };

export interface FilterOption {
  value: string;
  name: string;
}

export interface FilterOptions {
  label: FilterOption[];
  source: FilterOption[];
  relevance: FilterOption[];
}

export interface BudgetCard {
  provider: BudgetProvider;
  spentUsd: number;
  capUsd: number;
  defaultCapUsd: number;
  custom: boolean;
  requestedUsd: number | null;
  projectedUsd: number;
  estimatedUsd: number;
  reservedUsd: number;
  warning: boolean;
  exhausted: boolean;
  local: boolean;
}

export interface BudgetQuery {
  query: string;
  spentUsd: number;
  projectedUsd: number;
}

export interface RecordedSpend {
  providers: { provider: BudgetProvider; spentUsd: number }[];
  queries: { query: string; spentUsd: number }[];
}

export interface BudgetData {
  cards: BudgetCard[];
  queries: BudgetQuery[];
  recorded: boolean;
  pollIntervalMinutes: number | null;
}

export interface BriefEntry {
  date: string;
  brief: Brief;
}

export interface FeedResult {
  mentions: FeedMention[];
  missingMention: boolean;
  focusId: string | null;
}

export type SetupStep = z.infer<typeof setupParamsSchema>['step'];
export type ProductForm = z.input<typeof productFormSchema>;
export type ProductFields = z.infer<typeof productFormSchema>;
export type DbTransaction = Parameters<Parameters<Db['transaction']>[0]>[0];

export type StartOutcome =
  | 'ok'
  | 'no-keywords'
  | 'x-query'
  | 'x-unavailable'
  | 'plan-projects'
  | 'plan-keywords'
  | 'failed';
export type KeywordChoice = z.infer<typeof keywordChoicesSchema>[number];
export type KeywordTermProblem = 'invalid' | 'handle' | 'full';
export type TermAddition =
  | { choices: KeywordChoice[]; problem: null }
  | { choices: null; problem: KeywordTermProblem };

export type ProjectChange = z.input<typeof projectChangeSchema>;
export type ProjectChangeFields = z.infer<typeof projectChangeSchema>;

export type ProjectSaveOutcome =
  | 'ok'
  | 'invalid'
  | 'full'
  | 'no-keywords'
  | 'x-query'
  | 'plan-keywords'
  | 'failed';

export interface PackBadge {
  id: string;
  name: string;
  installed: boolean;
}

export interface SettingsProject {
  id: string;
  product: ProductForm;
  keywords: string[];
  packs: PackBadge[];
  installedPacks: PackOption[];
  xPolling: boolean;
  previewWorstCaseUsd: number | null;
}

export type SettingsSection = (typeof SETTINGS_SECTION_IDS)[number];
export type SettingsPageId = SettingsSection | 'keywords' | 'region' | 'route';

export interface SettingsPage {
  shell: ShellData;
  project: SettingsProject | null;
  context: WorkspaceContext;
  ready: ReadyConfig | null;
}

export type XQueryState =
  { status: 'ok'; query: string } | { status: 'off' | 'invalid' };

export type SuggestionRow = typeof schema.keywordSuggestions.$inferSelect;

export interface TermEntry {
  term: string;
  group: KeywordGroup;
}

export interface KeywordColumns {
  keywords: string[];
  negativeKeywords: string[];
  founderHandles: string[];
}

export interface SetupDraft {
  id: string;
  name: string;
  website: string | null;
  description: string;
  xHandle: string | null;
  packs: string[];
  keywords: string[];
}

export type SuggestOutcome =
  | { status: 'ok'; suggestions: KeywordChoice[] }
  | { status: 'no-ai' | 'failed' | 'budget' | 'full' | OutboundRefusalOutcome };

export type SaveProductResult =
  { status: 'ok'; projectId: string } | { status: 'invalid' | 'full' };

export interface PackOption {
  id: string;
  name: string;
  description: string;
  installed: boolean;
}

export interface BudgetStatusView {
  text: string;
  tone: string;
  meter: string;
}

export interface TermRules {
  termPattern: string;
  handlePattern: string;
  maxLength: number;
  maxKeywords: number | null;
}

export type CapEditOutcome = 'ok' | 'invalid' | 'password' | 'limit';

export type CapEditProblem = Exclude<CapEditOutcome, 'ok'> | 'unsaved';

export type ConnectionsForm = z.input<typeof connectionsFormSchema>;
export type ConnectionCheckKind = z.infer<typeof connectionCheckSchema>;
export type ConnectionKey = ConnectionsForm['clear'][number];

export interface RouteRepair {
  name: string;
  url: string;
}

export interface MemberWorkspace {
  id: string;
  name: string;
  role: WorkspaceRole;
}

export type WorkspaceChoice =
  | { status: 'ok'; workspace: MemberWorkspace; workspaces: MemberWorkspace[] }
  | { status: 'none' }
  | { status: 'forbidden' };

export interface ShellActor {
  userId: string;
  superAdmin: boolean;
}

export interface ShellScope {
  actor: ShellActor;
  workspace: MemberWorkspace | null;
  workspaces: MemberWorkspace[];
  resumed: boolean;
}

export interface ShellIdentity {
  email: string;
  superAdmin: boolean;
  workspace: MemberWorkspace | null;
  workspaces: MemberWorkspace[];
}

export type ScopeTarget = { projectId: string } | { workspaceId: string };

export interface ActionContext extends WorkspaceContext {
  capabilities: Capability[];
}

export interface AdmittedAction<Input> {
  context: ActionContext;
  input: Input;
}

export type ScopedActionAdmission<Input> =
  | { status: 'refused' }
  | { status: 'invalid' }
  | ({ status: 'admitted' } & AdmittedAction<Input>);

export interface PageProject {
  scope: PageScope;
  choice: ProjectChoice;
}

export interface PageScope {
  context: WorkspaceContext;
  workspace: MemberWorkspace;
  workspaces: MemberWorkspace[];
  actor: ShellActor;
  resumed: boolean;
}

export interface SettingsScope {
  db: Db;
  workspaceId: string;
  state: WorkspaceState;
}

export type ConnectionsStatus =
  'ok' | 'unreadable' | 'no-key' | 'locked' | 'routes-unreadable' | 'suspended';

export interface ConnectionsData {
  projectId: string;
  status: ConnectionsStatus;
  routeRepairs: RouteRepair[];
  problems: string[];
  repairable: boolean;
  revision: number;
  stored: ConnectionKey[];
  secrets: ConnectionKey[];
  values: Partial<Record<ConnectionKey, string>>;
  sources: { hn: boolean; lobsters: boolean; rss: string[] };
  adminAi: AdminAi | null;
}

export interface DefaultsField {
  key: DefaultsKey;
  label: string;
  type: 'number' | 'text' | 'time' | 'zone';
  help?: string;
}

export interface DefaultsGroup {
  title: string;
  info?: string;
  collapsed: boolean;
  capNote: boolean;
  quietDay: boolean;
  fields: readonly DefaultsField[];
}

export type DefaultsKey = (typeof DEFAULTS_KEYS)[number];

export type DefaultsValues = Partial<Record<DefaultsKey, string>>;

export interface DefaultsData {
  revision: number;
  values: DefaultsValues;
  effective: Partial<Record<DefaultsKey, string>>;
  inherited: Partial<Record<DefaultsKey, string>>;
  stored: DefaultsKey[];
  limitHelp: Partial<Record<DefaultsKey, string>>;
  zones: string[];
}

export interface DefaultsForm {
  revision: number;
  set: Partial<Record<DefaultsKey, string>>;
  clear: DefaultsKey[];
  password: string | null;
}

export type DefaultsOutcome = SaveConnectionsOutcome;

export interface SelectOption {
  value: string;
  label: string;
}

export interface AdminAi {
  prices: Partial<Record<ConnectionKey, string>>;
  minOutputTokens: number;
  maxOutputTokens: number;
  jevModels: string[];
}

export interface ConnectionsFormState {
  data: ConnectionsData;
  values: Partial<Record<ConnectionKey, string>>;
  cleared: ConnectionKey[];
  checks: Partial<Record<ConnectionCheckKind, CheckOutcome | 'pending'>>;
  locked: boolean;
  change: Pick<ConnectionsForm, 'set' | 'clear'>;
  changing: boolean;
  setValue: (name: ConnectionKey, value: string) => void;
  setCleared: (name: ConnectionKey, clear: boolean) => void;
  confirm: PasswordConfirm;
  configured: (...keys: ConnectionKey[]) => boolean;
  runCheck: (kind: ConnectionCheckKind) => void;
}

export type PasswordAttempt = (
  password: string | null,
) => Promise<'password' | 'done'>;

export interface PasswordConfirmRequest {
  attempt: PasswordAttempt;
  askFirst: boolean;
  reason: string;
  action: string;
}

export interface PasswordConfirmState {
  open: boolean;
  reason: string;
  action: string;
  password: string;
  wrong: boolean;
  pending: boolean;
  setPassword: (password: string) => void;
  submit: () => void;
  restoreFocus: () => void;
  cancel: () => void;
}

export interface PasswordConfirm {
  run: (request: PasswordConfirmRequest) => Promise<void>;
  dialog: PasswordConfirmState;
}

export type ListenSourceType = (typeof LISTEN_SOURCE_TYPES)[number];
export type LiveSources = z.infer<typeof liveSourcesSchema>;
export type BriefChoice = z.infer<typeof briefChoiceSchema>;
export type SettingsTabForm = z.input<typeof settingsTabFormSchema>;
export type SettingsTabFields = z.infer<typeof settingsTabFormSchema>;
export type SaveSettingsTabInput = z.infer<typeof saveSettingsTabInputSchema>;
export type LiveSourcesOutcome =
  'ok' | 'credentials' | 'x-consent' | 'x-query' | 'limit';
export type SettingsTabOutcome =
  SaveConnectionsOutcome | Exclude<LiveSourcesOutcome, 'ok'>;

export interface SuggestionCard {
  id: string;
  term: string;
  group: KeywordGroup;
  suggestedAt: string | null;
  evidenceCount: number;
  sources: string[];
}

export interface SuggestionsData {
  cards: SuggestionCard[];
  xSpend: { projectedUsd: number; capUsd: number } | null;
  xPolling: boolean;
  previewWorstCaseUsd: number | null;
}

export interface EvidenceMention {
  id: string;
  author: string | null;
  sourceType: string;
  createdAt: string;
  excerpt: string;
  href: string;
}

export type EvidenceOutcome =
  { status: 'ok'; mentions: EvidenceMention[] } | { status: 'missing' };

export type SuggestionOutcome =
  | 'ok'
  | 'resolved'
  | 'x-query'
  | 'full'
  | 'plan-keywords'
  | 'invalid'
  | 'failed';

export interface ProjectBrief {
  useDefault: boolean;
  schedule: BriefSchedule;
  defaults: BriefSchedule;
  zones: string[];
}

export interface BriefDestination {
  id: string;
  label: string;
  briefs: boolean;
}

export interface BriefTabData extends ProjectBrief {
  connections: ConnectionsData;
  destinations: BriefDestination[];
}

export interface MemberBrief {
  useDefault: boolean;
  schedule: BriefSchedule;
}

export interface ProjectSources {
  projectName: string;
  listen: Record<ListenSourceType, boolean>;
  ready: Record<ListenSourceType, boolean>;
  rss: { url: string; on: boolean }[];
  xPollIntervalMinutes: number;
  xPollIntervalOverride: number | null;
  xCapUsd: number;
  xInterval: IntervalDefaults;
}

export interface IntervalDefaults {
  workspaceMinutes: number;
  floorMinutes: number;
}

export type KeyedSource = 'x' | 'reddit' | 'github' | 'bluesky';

export type ToastTone = 'success' | 'info' | 'warning' | 'error';

export interface ToastAction {
  label: string;
  onClick: () => void;
}

export interface ToastOptions {
  key?: string;
  action?: ToastAction;
  durationMs?: number;
  onClose?: () => void;
}

export interface ToastMessage extends ToastOptions {
  id: string;
  identity: string;
  message: string;
  tone: ToastTone;
}

export type ShowToast = (
  message: string,
  tone: ToastTone,
  options?: ToastOptions,
) => void;

export interface ToastApi {
  show: ShowToast;
  dismiss: (key: string) => void;
}

export interface SavedKeyProps {
  form: ConnectionsFormState;
  type: KeyedSource;
  editing: boolean;
  onEdit: (editing: boolean) => void;
  fields: ReactNode;
  test: ReactNode;
}

export interface LiveSourcesData extends ProjectSources {
  connections: ConnectionsData;
}

export interface MemberSourcesData extends ProjectSources {
  status: ConnectionsStatus;
}

export type SaveConnectionsOutcome =
  | 'ok'
  | 'conflict'
  | 'invalid'
  | 'password'
  | 'no-key'
  | 'unreadable'
  | 'failed'
  | 'limit'
  | 'smtp-password';

export type CheckOutcome =
  | 'ok'
  | 'failed'
  | 'missing'
  | 'invalid'
  | 'busy'
  | 'password'
  | OutboundRefusalOutcome;

declare global {
  var openlistenClients:
    | {
        db?: Db;
        redis?: ReturnType<typeof createRedis>;
        rebinds?: Map<string, Promise<void>>;
      }
    | undefined;
}

export type CostForm = z.input<typeof costFormSchema>;

export interface CostData {
  xReady: boolean;
  xChosen: boolean;
  xCapUsd: number;
  llmBudgetUsd: number;
  xCustom: boolean;
  llmCustom: boolean;
  llmLocal: boolean;
  pollIntervalMinutes: number;
  pollIntervalOverride: number | null;
  interval: IntervalDefaults;
  previewWorstCaseUsd: number;
}

export type CostSaveOutcome =
  'ok' | 'invalid' | 'password' | 'finished' | 'failed' | 'limit';

export interface PreviewEstimateView {
  status: 'ok';
  estimatedMonthlyCostUsd: number;
  sampledPosts: number;
  lowerBound: boolean;
  capUsd: number;
}

export type PreviewMemory = z.infer<typeof previewMemorySchema>;

export type ReadyPreview =
  | { status: 'none' }
  | { status: 'changed' | 'expired'; sampledAt: string }
  | {
      status: 'fresh';
      sampledAt: string;
      estimatedMonthlyCostUsd: number;
      lowerBound: boolean;
    };

export type PreviewOutcome =
  | PreviewEstimateView
  | {
      status:
        | 'no-x'
        | 'budget'
        | 'busy'
        | 'failed'
        | 'invalid'
        | OutboundRefusalOutcome;
    };

export type CapChanges = Partial<Record<BudgetProvider, number | null>>;

export type RouteInput = z.input<typeof routeInputSchema>;
export type RoutesSave = z.input<typeof routesSaveSchema>;

export type RouteChange = z.input<typeof routeChangeSchema>;
export type RouteChangeFields = z.infer<typeof routeChangeSchema>;
export type RouteSaveOutcome =
  | 'ok'
  | 'invalid'
  | 'password'
  | 'no-key'
  | 'missing'
  | 'manual'
  | 'manual-slack'
  | 'manual-linear'
  | 'manual-unreadable'
  | 'unreadable'
  | 'busy'
  | 'needs-resolution'
  | 'full'
  | 'failed';
export type RoutePlan =
  | { status: 'unchanged' | 'missing' | 'invalid' }
  | { status: 'changed'; update: RouteUpdate; outputChanged: boolean };

export interface RouteMatchDraft {
  label?: string;
  source?: string;
  minRelevance?: number;
}

export interface SavedRoute {
  id: string;
  name: string | null;
  kind: string;
  label: string | null;
  minRelevance: number | null;
  source: string | null;
  briefs: boolean;
  connection: ConnectionView | null;
  activity: string;
}

export interface ConnectionView {
  provider: OAuthProvider;
  account: string;
  target: string;
  health:
    | 'connected'
    | 'needs-reconnect'
    | 'paused-app'
    | 'unreadable'
    | 'disconnect-pending'
    | 'needs-resolution';
  closed: boolean;
  configurationUrl: string | null;
}

export interface AbandonReview {
  routeId: string;
  name: string | null;
  projectName: string;
  account: string;
  target: string;
  kind: 'request' | 'check' | 'refresh';
  reference: { requestId: string; issueId: string | null } | null;
}
export interface AbandonReviewProps {
  projectId: string;
  review: AbandonReview;
}
export type AbandonActionOutcome =
  | 'ok'
  | 'invalid'
  | 'password'
  | 'no-key'
  | 'missing'
  | 'not-closed'
  | 'not-unresolved'
  | 'unreadable'
  | 'failed';

export interface ConnectionHealthState {
  readable: boolean;
  unresolved: boolean;
  closed: boolean;
  reconnect: boolean;
  usable: boolean;
}

export interface ConnectedRouteTestProps {
  projectId: string;
  routeId: string;
  provider: OAuthProvider;
  disabled: boolean;
}

export interface ConnectCard {
  provider: OAuthProvider;
  availability:
    'ready' | 'needs-https' | 'app-missing' | 'app-attention' | 'unsupported';
}

export type RoutesBlocked =
  'no-key' | 'settings-unreadable' | 'routes-unreadable' | 'suspended';

export interface RoutesData {
  canSave: boolean;
  canRemove: boolean;
  blocked: RoutesBlocked | null;
  routeRepairs: RouteRepair[];
  routes: SavedRoute[];
  labels: LabelOption[];
  connect: ConnectCard[];
  superAdmin: boolean;
  cleanup: CleanupView[];
  cleanupNext: CleanupCursor | null;
}

export type RoutesSaveOutcome =
  | 'ok'
  | 'password'
  | 'invalid'
  | 'no-key'
  | 'failed'
  | 'finished'
  | 'connected'
  | 'full';

export type RouteTestOutcome =
  | 'ok'
  | 'failed'
  | 'invalid'
  | 'busy'
  | 'password'
  | 'unavailable'
  | OutboundRefusalOutcome;

export interface RouteDraft {
  kind: OutputConfig['kind'];
  name: string;
  url: string;
  secret: string;
  apiKey: string;
  teamId: string;
  label: string;
  minRelevance: string;
  source: string;
  briefs: boolean;
}

export interface AccountActionState {
  error: string | null;
  completed: boolean;
  unavailable?: boolean;
}

export interface RecoverFormProps {
  rules: AccountFormRules;
}

export interface ForgotFormProps {
  rules: AccountFormRules;
  byEmail: boolean;
}

export interface AccountFormRules {
  passwordMin: number;
  passwordMax: number;
  emailMax: number;
  tokenLength: number;
  sessionDays: number;
}

export type DeleteTarget =
  | { kind: 'workspace'; workspaceId: string; name: string }
  | {
      kind: 'project';
      projectId: string;
      name: string;
      variant: 'project' | 'setup' | 'sample';
    }
  | { kind: 'account' };

export interface DeleteWorkspaceOutcome {
  status:
    | 'ok'
    | 'forbidden'
    | 'invalid'
    | 'password'
    | 'name'
    | 'failed'
    | DeleteBlocker;
}

export type DeleteAccountOutcome =
  | Exclude<AccountDeleteOutcome, { status: 'refused' }>
  | { status: 'forbidden' | 'invalid' | 'password' | 'failed' };

export type MembershipOutcome =
  | Exclude<MemberChangeResult, { status: 'invited' }>
  | { status: 'failed' }
  | { status: 'invited'; url: string; expiresAt: string };
export type MembershipTarget =
  | { kind: 'invite' }
  | { kind: 'revoke'; invitationId: string; email: string }
  | {
      kind: 'role' | 'remove' | 'transfer';
      userId: string;
      email: string;
      role: 'owner' | 'admin' | 'member';
    }
  | { kind: 'leave' };

export type AdminSection = (typeof ADMIN_SECTIONS)[number];
export type AdminForm = z.infer<typeof adminFormSchema>;

export interface AdminField {
  key: string;
  label: string;
  help: string;
  value: string;
  inherited: string;
}

export interface AdminGroup {
  id: string;
  title: string;
  fields: AdminField[];
}

export interface AdminWorkspace {
  id: string;
  name: string;
  members: number;
  projects: number;
  status: string;
  plan: PlanId;
  awaitingOwner: boolean;
}

export type WorkspacePlanResult =
  WorkspacePlanOutcome | { status: 'forbidden' | 'failed' };

export interface AdminPack {
  id: string;
  name: string;
  description: string;
  available: boolean;
  projects: number;
}

export interface AdminEmail {
  host: string;
  port: string;
  user: string;
  from: string;
  configured: boolean;
  passwordSaved: boolean;
}

export type AdminData =
  | { section: 'workspaces'; rows: AdminWorkspace[] }
  | { section: 'system-email'; revision: number; email: AdminEmail }
  | { section: 'packs'; revision: number; packs: AdminPack[] }
  | {
      section: 'prices' | 'advanced';
      revision: number;
      groups: AdminGroup[];
    }
  | {
      section: 'limits';
      revision: number;
      fields: AdminField[];
      jevModels: AdminField;
    }
  | {
      section: 'plans';
      revision: number;
      fields: AdminField[];
      signupOpen: boolean;
      maxWorkspaces: AdminField;
      emailReady: boolean;
      freeCount: number;
    }
  | { section: 'connected-apps'; apps: OAuthApplicationView[] }
  | ({ section: 'network' } & NetworkData);

export interface AdminAccountRow {
  id: string;
  email: string;
  superAdmin: boolean;
  disabled: boolean;
}
export interface AdminAccounts {
  rows: AdminAccountRow[];
  more: boolean;
  filter: string;
  selected: AdminAccountDetail | null;
}
export interface AdminAccountDetail extends AdminAccountRow {
  createdAt: Date;
  self: boolean;
  signIn: SignInStatus;
  lastMail: AccountMailState | null;
  mailer: SystemMailer['status'];
  demotion: SuperAdminDemotion;
}
export type SampleOutcome =
  { status: 'ok'; projectId: string } | { status: 'refused' | 'failed' };
export interface SampleDataButtonProps {
  workspaceId: string;
}
export interface AccountsTableProps {
  data: AdminAccounts;
}
export interface AccountManagerProps {
  account: AdminAccountDetail;
}
export interface SuperAdminAccessProps {
  account: AdminAccountDetail;
  pending: boolean;
  onChange: (superAdmin: boolean, acknowledged: boolean) => void;
}
export interface OneTimeLinkProps {
  title: string;
  body: string;
  link: string;
  copied: boolean;
  onCopy: (select: () => void) => void;
  onDone: () => void;
}
export type SuperAdminResult =
  SuperAdminOutcome | 'forbidden' | 'invalid' | 'failed';
export type AccountProblem = keyof typeof ACCOUNTS_COPY.problems;
export type AdminResetResult =
  AdminResetOutcome | { status: 'forbidden' | 'failed' };
export interface NetworkData {
  workspaces: NetworkWorkspace[];
  exceptions: NetworkExceptionRow[];
  schemes: readonly OutboundScheme[];
  smtpTlsModes: readonly SmtpTlsMode[];
  smtpStandardPorts: readonly number[];
  labelMax: number;
  portMax: number;
}
export type NetworkFieldLimits = Pick<NetworkData, 'labelMax' | 'portMax'>;

export type NetworkRisk = (typeof NETWORK_RISKS)[number];
export type NetworkFormKey = (typeof NETWORK_FORM_KEYS)[number];
export type NetworkForm = z.infer<typeof networkFormSchema>;
export type NetworkProposal = z.infer<typeof networkProposalSchema>;
export type NetworkAcknowledgement = z.infer<
  typeof networkAcknowledgementSchema
>;
export interface NetworkConfirmation {
  proposal: NetworkProposal;
  risks: NetworkRisk[];
  addresses: string | null;
}
export type NetworkOutcome =
  | { status: 'ok' }
  | ({ status: 'confirm' } & NetworkConfirmation)
  | { status: 'invalid'; keys: NetworkFormKey[] }
  | {
      status:
        | 'password'
        | 'conflict'
        | 'exists'
        | 'missing'
        | 'suspended'
        | 'forbidden'
        | 'failed';
    };
export type NetworkProposalResult =
  { proposal: NetworkProposal } | { keys: NetworkFormKey[] };
export interface NetworkWorkspace {
  id: string;
  name: string;
  revision: number;
  active: boolean;
}
export type NetworkDraft = Omit<NetworkForm, 'revision'>;
export interface NetworkExceptionRow {
  id: string;
  revision: number;
  workspaceId: string;
  workspaceName: string;
  label: string;
  scheme: OutboundScheme;
  host: string;
  port: number;
  address: string;
  cidr: string | null;
  smtpTls: SmtpTlsMode | null;
  addresses: string | null;
}
export interface NetworkApprovalState {
  outcome: NetworkOutcome | null;
  confirmation: NetworkConfirmation | null;
  pending: boolean;
}
export type NetworkApprovalEvent =
  | { type: 'submit' }
  | { type: 'result'; outcome: NetworkOutcome }
  | { type: 'back' }
  | { type: 'refreshed' };
export type NetworkView =
  { kind: 'list' } | { kind: 'approve' } | { kind: 'remove'; id: string };

export type AdminImpact =
  { kind: 'limits'; counts: LimitImpact } | { kind: 'packs'; projects: number };

export type AdminOutcome =
  | {
      status:
        | 'ok'
        | 'password'
        | 'conflict'
        | 'no-key'
        | 'unreadable'
        | 'forbidden'
        | 'failed'
        | 'smtp-password';
    }
  | { status: 'invalid'; keys: string[] }
  | { status: 'confirm'; impact: AdminImpact };

export interface ProvenStepUp {
  token: string;
  proof: StepUpProof;
}

export type AdminChangeParts = Omit<AdminChange, 'revision'>;

export interface AdminChangeInvalid {
  invalid: string[];
}

export interface AdminFieldSpec {
  key: keyof Config;
  label: string;
  unit: string;
}

export interface CountRow {
  id: string;
  total: number;
}

export interface AdminSaveState {
  outcome: AdminOutcome | null;
  proposal: AdminForm | null;
  pending: boolean;
}

export type AdminSaveEvent =
  | { type: 'submit'; form: AdminForm }
  | { type: 'result'; outcome: AdminOutcome }
  | { type: 'edited' }
  | { type: 'dismiss' };

export interface StepUpGate {
  proven: boolean;
  live: (
    db: Db | DbTransaction,
    capabilities: Capability[],
  ) => Promise<boolean>;
  holds: (
    db: Db | DbTransaction,
    capabilities: Capability[],
  ) => Promise<boolean>;
}

export interface McpTokenView extends Omit<
  McpTokenMetadata,
  'createdAt' | 'expiresAt' | 'lastUsedAt' | 'revokedAt'
> {
  createdAt: string;
  expiresAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
}

export interface McpTokenListItem extends McpTokenView {
  creatorEmail: string | null;
}

export interface McpTokensData {
  workspaceId: string;
  scopes: readonly McpScope[];
  lifetimes: readonly number[];
  defaultLifetimeDays: number;
  nameMax: number;
  tokenMax: number;
  tokens: McpTokenListItem[];
}

export type McpTokenIssueActionOutcome =
  | { status: 'issued'; token: string; metadata: McpTokenView }
  | {
      status:
        | 'forbidden'
        | 'invalid'
        | 'password'
        | 'unavailable'
        | 'limit'
        | 'failed';
    };

export interface McpTokenRevokeActionOutcome {
  status: 'ok' | 'invalid' | 'forbidden' | 'missing' | 'failed';
}
export interface OAuthApplicationView extends OAuthApplicationSummary {
  callbackUrl: string | null;
}
export type OAuthApplicationActionOutcome =
  OAuthApplicationOutcome | 'forbidden' | 'invalid' | 'failed';
export type StartConnectOutcome =
  ConnectStartOutcome | { status: 'refused' | 'failed' };
export type ConnectResult =
  'denied' | 'expired' | 'failed' | 'uncertain' | 'refused';
export type ConnectSaveOutcome =
  | Exclude<
      RouteSaveOutcome,
      | 'manual'
      | 'manual-slack'
      | 'manual-linear'
      | 'manual-unreadable'
      | 'unreadable'
      | 'busy'
      | 'needs-resolution'
      | 'password'
    >
  | 'unavailable'
  | 'changed'
  | 'stale-teams';
export type LinearTeamsOutcome = TeamDiscoveryResult['status'] | 'failed';
export interface ConnectRouteInput {
  name: string;
  match: RouteMatchDraft;
  briefs: boolean;
}

export interface McpScreenProps {
  data: McpTokensData;
  workspaceName: string;
  mcpUrl: string | null;
  creatorEmail: string;
  now: number;
  issueAction: (
    workspaceId: string,
    form: unknown,
    password: unknown,
  ) => Promise<McpTokenIssueActionOutcome>;
  revokeAction: (
    workspaceId: string,
    form: unknown,
  ) => Promise<McpTokenRevokeActionOutcome>;
}
export interface McpCreateProps {
  data: McpTokensData;
  workspaceName: string;
  pending: boolean;
  problem: Exclude<McpTokenIssueActionOutcome['status'], 'issued'> | null;
  onSubmit: (
    grant: { name: string; scopes: McpScope[]; lifetimeDays: number },
    password: string | null,
  ) => ReturnType<PasswordAttempt>;
  onCancel: () => void;
}
export type McpScreenView = 'list' | 'create' | 'shown' | 'revoke' | 'setup';

export interface McpRevokeProps {
  token: McpTokenListItem;
  workspaceName: string;
  pending: boolean;
  problem: Exclude<McpTokenRevokeActionOutcome['status'], 'ok'> | null;
  onRevoke: () => void;
  onCancel: () => void;
}
export type DevListener =
  | { status: 'ok'; host: string; port: string }
  | { status: 'refused'; reason: string };
export interface OwnerLinkFormProps {
  invitationDays: number;
  workspace?: { id: string; name: string };
}
export interface WorkspacesTableProps {
  rows: AdminWorkspace[];
  invitationDays: number;
}
export type OwnerLinkResult =
  | { status: 'created'; url: string }
  | { status: 'joined' }
  | {
      status:
        | 'invalid'
        | 'password'
        | 'forbidden'
        | 'failed'
        | 'missing'
        | 'initialized'
        | 'ineligible';
    };
export interface OpenSpike {
  id: string;
  detectedAt: string;
  windowMinutes: number;
  mentions: number;
  authors: number;
  founderTags: number;
  labelCounts: { label: string; count: number }[];
  topPosts: {
    url: string;
    sourceType: string;
    author: string | null;
    text: string;
  }[];
}
export interface SpikeBannerProps {
  spike: OpenSpike;
}
export type GroupSignalOutcome = 'sent' | 'gone' | 'failed';
export interface SuperviseGroupOptions {
  start: () => ChildProcess;
  onError: (error: Error) => void;
  signals?: Pick<NodeJS.EventEmitter, 'on' | 'off'>;
  drainMs?: number;
  shutdownMs?: number;
  killConfirmMs?: number;
  inspect?: (group: number, timeoutMs: number) => Promise<number>;
  send?: (group: number, signal: NodeJS.Signals) => GroupSignalOutcome;
}
export interface SupervisionState {
  signalFailed: boolean;
  shutdownDeadline: number | null;
}
export interface LegalSection {
  heading: string;
  paragraphs: readonly string[];
}
export interface LegalDocument {
  title: string;
  updated: string;
  intro: readonly string[];
  sections: readonly LegalSection[];
}
