import type {
  Capability,
  KeywordGroup,
  SettingsKey,
  WorkspaceState,
} from '@openlisten/core';

import type { RouteDraft, RoutesBlocked } from './types.ts';

export const SESSION_COOKIE = 'openlisten_session';
export const SECONDS_PER_MINUTE = 60;
export const SECONDS_PER_DAY = 24 * 60 * SECONDS_PER_MINUTE;
export const LOGIN_WINDOW_MINUTES = 15;
export const LOGIN_PATH = '/login';
export const HOME_PATH = '/';
export const FORWARDED_FOR_HEADER = 'x-forwarded-for';
export const HTTPS_PROTOCOL = 'https:';
export const THEME_COOKIE = 'openlisten_theme';
export const THEMES = ['light', 'dark'] as const;
export const DEFAULT_THEME = 'light';
export const THEME_TTL_SECONDS = 365 * SECONDS_PER_DAY;
export const UI_ICON_NAMES = [
  'arrow-right',
  'arrow-left',
  'arrow-square-out',
  'bell',
  'caret-down',
  'caret-left',
  'caret-right',
  'check',
  'circle',
  'copy',
  'file-text',
  'funnel',
  'gauge',
  'gear-six',
  'key',
  'list',
  'magnifying-glass',
  'moon',
  'pencil-simple',
  'plus',
  'question',
  'shield-check',
  'sun',
  'tray',
  'warning',
  'x',
] as const;
export const BRAND_ICON_NAMES = [
  'bluesky',
  'github',
  'lobsters',
  'reddit',
  'rss',
  'x',
  'ycombinator',
] as const;
export const PROJECT_COOKIE = 'openlisten_project';
export const WORKSPACE_COOKIE = 'openlisten_workspace';
export const PROJECT_TTL_SECONDS = 365 * SECONDS_PER_DAY;
export const WORKSPACE_TTL_SECONDS = 365 * SECONDS_PER_DAY;
export const SETTINGS_PATH = '/settings';
export const SUGGESTIONS_PATH = '/suggestions';
export const NAV_ITEMS = [
  { href: HOME_PATH, label: 'Mentions', icon: 'list', tab: true },
  { href: '/briefs', label: 'Briefs', icon: 'file-text', tab: true },
  { href: '/budget', label: 'Budget', icon: 'gauge', tab: true },
  { href: SUGGESTIONS_PATH, label: 'Suggestions', icon: 'tray', tab: true },
  { href: SETTINGS_PATH, label: 'Settings', icon: 'gear-six', tab: false },
] as const;
export const FEED_STATUSES = ['open', 'all', 'handled'] as const;
export const FEED_SORTS = ['latest', 'relevance'] as const;
export const MIN_RELEVANCE_OPTIONS = [50, 70, 80, 90] as const;
export const RELEVANCE_MAX = 100;
export const FEED_LIMIT = 100;
export const SEARCH_MAX_LENGTH = 200;
export const SEARCH_DEBOUNCE_MS = 300;
export const UNDO_MS = 6000;
export const SOURCE_TYPES = [
  'x',
  'hn',
  'github',
  'bluesky',
  'reddit',
  'rss',
  'lobsters',
] as const;
export const SOURCE_NAMES = {
  x: 'X',
  hn: 'Hacker News',
  github: 'GitHub',
  bluesky: 'Bluesky',
  reddit: 'Reddit',
  rss: 'RSS',
  lobsters: 'Lobsters',
} as const;
export const SOURCE_ICONS = {
  x: 'x',
  hn: 'ycombinator',
  github: 'github',
  bluesky: 'bluesky',
  reddit: 'reddit',
  rss: 'rss',
  lobsters: 'lobsters',
} as const;
export const X_DETAIL_NAME = 'X (Twitter)';
export const SENTIMENT_NAMES = {
  positive: 'Positive',
  neutral: 'Neutral',
  negative: 'Negative',
  angry: 'Angry',
} as const;
export const ANY_FILTER = 'any';
export const FEED_STATUS_NAMES = {
  open: 'Open',
  all: 'All',
  handled: 'Handled',
} as const;
export const MOBILE_QUERY = '(max-width: 639px)';
export const UNCLASSIFIED_GROUP = 'unclassified';
export const MS_PER_SECOND = 1000;
export const MS_PER_MINUTE = SECONDS_PER_MINUTE * MS_PER_SECOND;
export const MINUTES_PER_HOUR = 60;
export const HOURS_PER_DAY = 24;
export const PERCENT_FULL = 100;
export const BUDGET_PROVIDERS = ['x', 'llm'] as const;
export const USD_COLUMN_MAX = 999_999;
export const LOCAL_LLM_PROVIDER = 'ollama';
export const BUDGET_NAMES = { x: 'X', llm: 'LLM' } as const;
export const BRIEF_HISTORY_LIMIT = 30;
export const COUNT_WORDS = ['One', 'Two', 'Three'] as const;
export const BRIEFS_PATH = '/briefs';
export const BUDGET_REFRESH_MS = 60_000;
export const NON_BREAKING_HYPHEN = '\u2011';
export const SETUP_PATH = '/setup';
export const SETUP_STEP_IDS = [
  'product',
  'keywords',
  'region',
  'connections',
  'cost',
  'routes',
  'ready',
] as const;
export const SETUP_STEP_NAMES = {
  product: 'Product',
  keywords: 'Keywords',
  region: 'Region',
  connections: 'Connections',
  cost: 'Cost',
  routes: 'Routes',
  ready: 'Ready',
} as const;
export const KEYWORD_GROUP_NAMES = {
  brand: 'Brand',
  handle: 'Handles',
  misspelling: 'Misspellings',
  founder: 'Founders',
  competitor: 'Competitors',
  complaint_phrase: 'Complaint phrases',
  negative: 'Negative keywords',
} as const;
export const KEYWORD_GROUPS_KEPT_BY_DEFAULT: readonly KeywordGroup[] = [
  'brand',
  'handle',
  'negative',
];
export const HANDLE_GROUPS: readonly KeywordGroup[] = ['handle', 'founder'];
export const NOT_LISTENED_GROUPS: readonly KeywordGroup[] = [
  'negative',
  'founder',
];
export const KEYWORD_CHOICES_MAX = 200;
export const PRODUCT_PROBLEMS = {
  invalid: 'Not saved. Check each field and try again.',
  full: `Not saved. The keyword list already has ${String(KEYWORD_CHOICES_MAX)} terms, so this handle can’t be added. Keep the earlier handle or leave it blank.`,
} as const;
export const KEYWORD_TERM_PROBLEMS = {
  invalid: 'Keywords can’t contain quotes, backslashes or line breaks.',
  handle:
    'Handles look like @name, with up to 15 letters, numbers or underscores.',
  full: `Setup keeps up to ${String(KEYWORD_CHOICES_MAX)} keywords.`,
} as const;
export const KEYWORD_POSITION_MAX = 10_000;
export const SETUP_FORM_ID = 'setup-step';
export const MANUAL_KEYWORD_GROUP: KeywordGroup = 'brand';
export const SUGGEST_QUERY_KEY = 'keywords';
export const PRODUCT_NAME_MAX_LENGTH = 120;
export const PRODUCT_DESCRIPTION_MAX_LENGTH = 500;
export const HANDLE_PREFIX = '@';
export const SUGGEST_NOTICES = {
  'no-ai': {
    title: 'No AI provider configured',
    body: 'Add keywords yourself below. Setup works without AI.',
  },
  failed: {
    title: 'Couldn’t get suggestions',
    body: 'Try again, or add keywords yourself below.',
  },
  full: {
    title: 'The keyword list is full',
    body: `Setup keeps up to ${String(KEYWORD_CHOICES_MAX)} keywords. Untick the ones you don’t need.`,
  },
  budget: {
    title: 'This month’s LLM budget is used up',
    body: 'Add keywords yourself below. Suggestions come back when the budget resets next month.',
  },
} as const;
export const QUIET_DAY_NAMES = {
  send: 'short note on quiet days',
  skip: 'no brief on quiet days',
} as const;
export const QUIET_DAY_FACTS = {
  send: 'Send a short note',
  skip: 'Send nothing',
} as const;
export const EMPTY_PRODUCT = {
  name: '',
  website: '',
  description: '',
  xHandle: '',
};
export const CHECKBOX_CLASS =
  'size-[18px] shrink-0 accent-(--accent) dark:[color-scheme:dark]';
export const PROJECT_SETTINGS_SECTIONS = [
  'project',
  'sources',
  'routes',
  'brief',
] as const;
export const WORKSPACE_SETTINGS_SECTIONS = [
  'connections',
  'ai',
  'email',
  'members',
] as const;
export const SETTINGS_SECTION_IDS = [
  ...PROJECT_SETTINGS_SECTIONS,
  ...WORKSPACE_SETTINGS_SECTIONS,
] as const;
export const SETTINGS_SECTION_NAMES = {
  project: 'Project',
  sources: 'Sources',
  routes: 'Routes',
  brief: 'Brief',
  connections: 'Connections',
  ai: 'AI',
  email: 'Email',
  members: 'Members',
} as const;
export const READ_ONLY_SETTINGS =
  'Ask a workspace admin to change these settings.';
export const NO_PROJECT_MEMBER = 'Ask a workspace admin to set one up.';
export const KEYED_SOURCES = ['github', 'bluesky', 'reddit'] as const;
export const FREE_SOURCES = ['hn', 'lobsters'] as const;
export const MEMBER_NOTICES = {
  unreadable: {
    title: 'Saved keys can’t be read',
    body: 'Polling, classification and alerts are paused. Only a workspace admin can reset them.',
  },
  locked: {
    title: 'Saved keys are locked',
    body: 'Polling, classification and alerts are paused. Only a workspace admin can fix this.',
  },
  'import-required': {
    title: 'Settings need an upgrade',
    body: 'Polling, classification and alerts are paused until it’s finished.',
  },
  'routes-unreadable': {
    title: 'A saved route can’t be read',
    body: 'Polling, classification and alerts are paused. Only a workspace admin can remove it.',
  },
  suspended: {
    title: 'This workspace is suspended',
    body: 'Polling, classification and alerts are stopped. Ask whoever runs this Openlisten instance to resume it.',
  },
} as const;
export const SETTINGS_UPGRADE_OPERATOR =
  'Finish the settings upgrade. Run pnpm settings:import on the server.';
export const SETTINGS_UPGRADE_MEMBER =
  'Settings need an upgrade. Ask the instance operator to finish it.';
export const CONFIG_UNAVAILABLE_TITLE = 'Not available right now';
export const SETTINGS_UNREADABLE = 'Saved settings can’t be read right now.';
export const SPEND_CAPS_UNAVAILABLE =
  'The cap and projection show once settings can be read.';
export const CAPS_REASON_ID = 'caps-reason';
export const CAPS_READ_ONLY = 'Only workspace admins can change caps.';
export const SUGGESTIONS_REASON_ID = 'suggestions-reason';
export const SUGGESTIONS_READ_ONLY =
  'Only workspace admins can add or dismiss suggestions.';
export const QUERY_CHECK_DEBOUNCE_MS = 400;
export const UNAVAILABLE_PACK_NOTICE = (code: string) =>
  `Region pack ${code} is unavailable. Listening continues without its local context.`;
export const X_QUERY_REJECTED =
  'X would reject this search. Remove some terms.';
export const PROJECT_SAVE_PROBLEMS = {
  ...PRODUCT_PROBLEMS,
  'no-keywords':
    'Not saved. Tick at least one keyword to listen for. Negative keywords and founder handles don’t count.',
  'x-query': `Not saved. ${X_QUERY_REJECTED}`,
  failed: 'Not saved. Try again.',
} as const;
export const START_PROBLEMS = {
  'no-keywords':
    'Couldn’t start listening. Go back to Keywords and tick at least one keyword.',
  'x-query':
    'X would reject this search. Go back to Keywords and remove some terms.',
  'x-unavailable':
    'X can’t start because its token is missing now. Reload this page to start without X, or add the token in Connections.',
  failed: 'Couldn’t start listening. Try again.',
} as const;
export const CONNECTION_KEYS = [
  'X_BEARER_TOKEN',
  'REDDIT_CLIENT_ID',
  'REDDIT_CLIENT_SECRET',
  'REDDIT_USERNAME',
  'REDDIT_PASSWORD',
  'REDDIT_USER_AGENT',
  'GITHUB_TOKEN',
  'BLUESKY_HANDLE',
  'BLUESKY_APP_PASSWORD',
  'LLM_PROVIDER',
  'LLM_MODEL',
  'OPENAI_API_KEY',
  'ANTHROPIC_API_KEY',
  'OLLAMA_BASE_URL',
  'LLM_PRICE_INPUT_PER_MTOK',
  'LLM_PRICE_OUTPUT_PER_MTOK',
  'TYPESAFE_API_KEY',
  'SMTP_HOST',
  'SMTP_PORT',
  'SMTP_USER',
  'SMTP_PASSWORD',
  'BRIEF_FROM',
  'BRIEF_TO',
] as const satisfies readonly SettingsKey[];
export const RSS_URLS_MAX = 20;
export const CONNECTION_CHECKS = ['ai', 'github', 'bluesky', 'reddit'] as const;
export const CHECK_RESULTS = {
  pending: 'Checking…',
  ok: 'Connected.',
  failed: 'Couldn’t connect. Check the details and try again.',
  missing: 'Fill in every field for this connection first.',
  invalid: 'One of the values isn’t valid.',
  busy: 'Too many tests. Wait a minute and try again.',
  password: 'Enter your password to test a self-hosted address.',
} as const;
export const CONNECTION_PROBLEMS = {
  conflict:
    'Not saved. These settings changed somewhere else. Reload to see them, then make your changes again.',
  invalid: 'Not saved. One of the values isn’t valid.',
  password: `Not saved. Enter your password to save key, provider or new feed address changes. After too many wrong tries, wait ${String(LOGIN_WINDOW_MINUTES)} minutes.`,
  'no-key': 'Not saved. Set ENCRYPTION_KEY in .env first.',
  unreadable: 'Not saved. Clear the saved keys first.',
  failed: 'Not saved. Try again.',
  limit: 'Not saved. A value is outside the limit the instance allows.',
  'import-required': 'Not saved. Settings need an upgrade first.',
} as const;
export const CONNECTION_TESTS_KEY = 'web:connection-tests';
export const CONNECTION_TESTS_MAX = 10;
export const CONNECTION_TESTS_WINDOW_SECONDS = 60;
export const CREDENTIAL_SOURCE_TYPES: readonly string[] = [
  'x',
  'reddit',
  'github',
  'bluesky',
];
export const LLM_PROVIDER_OPTIONS = [
  { value: 'anthropic', label: 'Anthropic' },
  { value: 'openai', label: 'OpenAI' },
  { value: 'ollama', label: 'Ollama' },
] as const;
export const LISTEN_SOURCE_TYPES = [
  'x',
  'reddit',
  'github',
  'bluesky',
  'hn',
  'lobsters',
] as const;
export const SOURCE_CREDENTIAL_KEYS = {
  x: ['X_BEARER_TOKEN'],
  reddit: [
    'REDDIT_CLIENT_ID',
    'REDDIT_CLIENT_SECRET',
    'REDDIT_USERNAME',
    'REDDIT_PASSWORD',
    'REDDIT_USER_AGENT',
  ],
  github: ['GITHUB_TOKEN'],
  bluesky: ['BLUESKY_HANDLE', 'BLUESKY_APP_PASSWORD'],
} as const satisfies Record<string, readonly SettingsKey[]>;
export const SETTINGS_TAB_PROBLEMS = {
  ...CONNECTION_PROBLEMS,
  credentials:
    'Not saved. Add the source’s credentials before turning it on for this project.',
  'x-consent':
    'Not saved. Tick the paid X polling box to turn X on for this project.',
  'x-query': `Not saved. ${X_QUERY_REJECTED}`,
} as const;
export const NO_KEY_SOURCES = [
  { key: 'hn', label: 'Hacker News' },
  { key: 'lobsters', label: 'Lobsters' },
] as const;
export const RESET_PROBLEMS = {
  password: `That password is wrong, or there were too many tries. After too many, wait ${String(LOGIN_WINDOW_MINUTES)} minutes.`,
  'no-key': 'Set ENCRYPTION_KEY in .env and restart first.',
  'not-needed': 'The saved keys can be read now. Nothing was cleared.',
  conflict: 'The saved keys changed while you were here. Nothing was cleared.',
} as const;
export const X_POLL_INTERVAL_OPTIONS = [
  { minutes: 30, label: 'Every 30 minutes' },
  { minutes: 60, label: 'Every 60 minutes' },
  { minutes: 5, label: 'Every 5 minutes' },
  { minutes: MINUTES_PER_HOUR * HOURS_PER_DAY, label: 'Daily' },
] as const;
export const PREVIEW_PROBLEMS = {
  'no-x': 'X isn’t connected yet. Add an X bearer token in Connections first.',
  budget:
    'The sample doesn’t fit the remaining cap. It could cost more than this month’s remaining X budget, so no request was sent. Raise the cap or continue without a preview.',
  failed:
    'The preview didn’t run. Check the X token in Connections and try again.',
  invalid: 'Choose at least one keyword before running a preview.',
  busy: 'You’ve run the preview several times in the last hour. Try again later.',
} as const;
export const OUTSIDE_LIMIT =
  'Not saved. A value is outside the limit the instance allows.';
export const CAP_ABOVE_LIMIT =
  'Not saved. That cap is above the most this instance allows per project.';
export const COST_PROBLEMS = {
  finished: 'Not saved. This setup has already been finished.',
  password: `Not saved. Raising a cap needs your password. After too many wrong tries, wait ${String(LOGIN_WINDOW_MINUTES)} minutes.`,
  invalid: 'Not saved. Enter amounts of $0 or more.',
  failed: 'Not saved. Try again.',
  limit: OUTSIDE_LIMIT,
} as const;
export const DRAFT_SPEND_NAMES = { x: 'X spend', llm: 'AI spend' } as const;
export const PREVIEWS_KEY = 'web:x-previews';
export const PREVIEW_MEMORY_KEY = 'web:x-preview-last';
export const PREVIEWS_MAX = 5;
export const PREVIEWS_WINDOW_SECONDS = 3600;
export const SELECT_CLASS =
  'h-[37.5px] rounded-sm border border-input bg-(--field-surface) px-3 max-sm:h-11 max-sm:text-[length:var(--text-input-mobile)]';
export const ROUTE_KINDS = [
  { value: 'slack', label: 'Slack' },
  { value: 'discord', label: 'Discord' },
  { value: 'webhook', label: 'Webhook' },
  { value: 'linear', label: 'Linear' },
] as const;
export const ROUTES_PER_SAVE_MAX = 50;
export const ROUTE_TESTS_KEY = 'web:route-tests';
export const ROUTE_TESTS_MAX = 1;
export const ROUTE_TESTS_WINDOW_SECONDS = 10;
export const TEST_MESSAGE_TEXT =
  'This is a test message from Openlisten setup. It is not a real mention.';
export const TEST_MESSAGE_URL = 'https://openlisten.invalid/test';
export const TEST_PROJECT_NAME = 'Openlisten test';
export const ROUTE_PROBLEMS = {
  password: `Not saved. Route changes need your password. After too many wrong tries, wait ${String(LOGIN_WINDOW_MINUTES)} minutes.`,
  invalid: 'Not saved. Check the route details.',
  'no-key': 'Not saved. Set ENCRYPTION_KEY in .env and restart to save routes.',
  failed: 'Not saved. Try again.',
  finished: 'Not saved. This setup has already been finished.',
  incomplete: 'This route isn’t finished. Fill in the rest or discard it.',
} as const;
export const ROUTE_EDIT_PROBLEMS = {
  password: ROUTE_PROBLEMS.password,
  invalid: 'Not saved. Check the route details.',
  'no-key': ROUTE_PROBLEMS['no-key'],
  missing: 'Not saved. This route no longer exists. Go back to Routes.',
  failed: ROUTE_PROBLEMS.failed,
  incomplete: 'Fill in the destination before saving.',
} as const;
export const ROUTE_TEST_RESULTS = {
  pending: 'Sending…',
  ok: 'Test sent.',
  failed: 'Couldn’t send. Check the details and try again.',
  invalid: 'Check the route details first.',
  busy: 'Wait a few seconds between tests.',
  password: 'Enter your password to test this address.',
  unavailable: 'Routes can’t be tested right now.',
} as const;
export const DEFAULT_MIN_RELEVANCE = 70;
export const EMPTY_ROUTE: RouteDraft = {
  kind: 'slack',
  name: '',
  url: '',
  secret: '',
  apiKey: '',
  teamId: '',
  label: '',
  minRelevance: String(DEFAULT_MIN_RELEVANCE),
  source: '',
  briefs: true,
};
export const VENDOR_WEBHOOKS = {
  slack: { hosts: ['hooks.slack.com'], path: '/services/' },
  discord: {
    hosts: ['discord.com', 'discordapp.com'],
    path: '/api/webhooks/',
  },
} as const;
export const EVIDENCE_EXCERPT_CHARS = 200;
export const HASHTAG_PREFIX = '#';
export const SUGGESTION_KIND_NAMES = {
  brand: 'Nickname',
  handle: 'Handle',
  misspelling: 'Misspelling',
  founder: 'Founder',
  competitor: 'Competitor',
  complaint_phrase: 'Complaint phrase',
  negative: 'Negative keyword',
} as const satisfies Record<KeywordGroup, string>;
export const SUGGESTION_PROBLEMS = {
  resolved: 'This suggestion was already handled. The list has been refreshed.',
  'x-query': `Not added. ${X_QUERY_REJECTED}`,
  full: `Not added. The keyword list already has ${String(KEYWORD_CHOICES_MAX)} terms.`,
  invalid: 'Not added. This suggestion is no longer available.',
  failed: 'Not saved. Try again.',
} as const;
export const ACCEPTABLE_SUGGESTION_GROUPS: readonly KeywordGroup[] = [
  'brand',
  'misspelling',
  'handle',
];
export const ROUTES_NOTICES: Record<
  RoutesBlocked,
  { title: string; body: string }
> = {
  'no-key': {
    title: 'Routes can’t be added or edited yet',
    body: 'Set ENCRYPTION_KEY in .env and restart. You can still remove a saved route with your password.',
  },
  'settings-unreadable': {
    title: 'Routes can’t be added or edited right now',
    body: 'Saved keys can’t be read. Reset them where keys are saved, then come back.',
  },
  'routes-unreadable': {
    title: 'A saved route can’t be read',
    body: 'Remove it with your password, in the project it belongs to. Adding and editing routes is paused until then.',
  },
  suspended: {
    title: 'This workspace is suspended',
    body: 'Routes can’t be changed.',
  },
};

export const ACCOUNT_PATH = '/account';
export const ROLE_NAMES = {
  owner: 'Owner',
  admin: 'Admin',
  member: 'Member',
} as const;
export const NO_WORKSPACE_ROLE = 'No workspace';
export const SWITCH_FAILED = 'Couldn’t switch workspace. Try again.';
export const PROJECT_SWITCH_FAILED = 'Couldn’t switch project. Try again.';
export const ACCOUNT_INITIAL_STATE = { error: null, completed: false };
export const PROJECT_SETTINGS_CAPABILITIES: Capability[] = [
  'manage-project',
  'manage-settings',
];
export const PAID_PROJECT_CAPABILITIES: Capability[] = [
  'manage-project',
  'spend',
];

export const TEAM_ACCESS_DISABLED =
  'Team access isn’t enabled on this instance yet.';
export const INVITE_REPLACEMENT = 'Creating a new link cancels the old one.';
export const MEMBERSHIP_BUTTONS = {
  invite: 'Create invite link',
  revoke: 'Revoke invite',
  leave: 'Leave workspace',
  transfer: 'Transfer ownership',
  remove: 'Remove member',
  role: 'Save role',
} as const;

export const MEMBERSHIP_PROBLEMS = {
  invalid: 'This change is no longer available. Reload and try again.',
  forbidden:
    'You no longer have permission for this change. Reload to continue.',
  password: 'Check your password and try again.',
  'last-owner':
    'Transfer ownership before you leave. A workspace must have at least one owner.',
  gate: TEAM_ACCESS_DISABLED,
  'already-member': 'This account already belongs to the workspace.',
  failed: 'The change was not saved. Check the connection and try again.',
} as const;
export const CONFIG_READABLE_STATES: readonly WorkspaceState[] = [
  'ready',
  'routes-unreadable',
];
export const ENV_KEYS_UNUSED =
  'Product settings in .env are not used at runtime. Run pnpm settings:import before removing legacy settings.';
