import type {
  Capability,
  KeywordGroup,
  OAuthProvider,
  OutboundRefusalOutcome,
  PlanId,
  PlanLimits,
  SettingsKey,
  SmtpTlsMode,
  WorkspaceState,
} from '@openlisten/core';

import type {
  DefaultsGroup,
  LegalDocument,
  RouteDraft,
  RoutesBlocked,
  ToastTone,
  UiIconName,
} from './types.ts';

export const SESSION_COOKIE = 'openlisten_session';
export const SECONDS_PER_MINUTE = 60;
export const SECONDS_PER_DAY = 24 * 60 * SECONDS_PER_MINUTE;
export const LOGIN_WINDOW_MINUTES = 15;
export const LOGIN_PATH = '/login';
export const BOOTSTRAP_PATH = '/bootstrap';
export const FORGOT_PATH = '/forgot';
export const SIGNUP_PATH = '/signup';
export const TERMS_PATH = '/terms';
export const PRIVACY_PATH = '/privacy';
export const SIGNUP_FORM_COPY = {
  title: 'Create your Openlisten account',
  lead: 'Hear what people say about your product. We’ll email you a link to confirm your address and choose a password.',
  agree: 'I agree to the',
  terms: 'Terms',
  and: 'and the',
  privacy: 'Privacy policy',
  submit: 'Create account',
  pending: 'Creating account…',
  sentTitle: 'Check your email',
  sentBody:
    'Open the link we sent to choose your password and finish creating your account. It works for 24 hours. If you already have an account, sign in instead.',
  closedTitle: 'Sign-up isn’t open',
  closedBody: 'Ask the person who runs this server for an invitation.',
  signInPrompt: 'Already have an account?',
  signInLink: 'Sign in',
  loginPrompt: 'New to Openlisten?',
  loginLink: 'Create an account',
  resendPrompt: 'Didn’t get your confirmation email?',
  resendLink: 'Sign up again with the same address',
  problems: {
    invalid: 'Check your email, and tick the box to agree to the terms.',
    closed: 'Sign-up isn’t open right now.',
    full: 'Sign-up is full for now. Try again later.',
    limited: 'Too many tries. Wait 15 minutes, then try again.',
    failed: 'Sign-up is unavailable. Try again.',
  },
} as const;
export const VERIFY_COPY = {
  title: 'Choose your password',
  doneTitle: 'Your account is ready',
  missingTitle: 'This link isn’t complete',
  lead: 'This confirms your email and finishes creating your account.',
  submit: 'Create account',
  pending: 'Creating account…',
  results: {
    ok: 'Your email is confirmed and your workspace is ready. Sign in to start.',
    already: 'Your email is already confirmed. Sign in to continue.',
    invalid:
      'This link has expired or was already used. Sign up again to get a new one.',
    full: 'Sign-up is full right now, so your account wasn’t created. Try again later.',
    limited: 'Too many tries. Wait 15 minutes, then try again.',
    failed: 'Confirming is unavailable. Try again.',
  },
  missing:
    'This link is missing its code. Open the link from your email again.',
  signIn: 'Sign in',
  signUp: 'Sign up again',
} as const;

export const SAMPLE_COPY = {
  load: 'Try sample data',
  pending: 'Loading sample data…',
  failed: 'Sample data couldn’t be loaded. Try again.',
  lead: 'Or look around with an invented project first.',
  banner:
    'Sample project. Its mentions are invented, and it sends no real requests.',
  settingsTitle: 'Sample projects don’t listen',
  settingsBody: 'Start setup to listen for your own product.',
} as const;
export const ACCOUNT_EXPORT_FILE = 'openlisten-data.json';
export const ACCOUNT_EXPORT_PATH = '/account/export';
export const RESUMED_BANNER =
  'Listening paused while nobody used this workspace. It’s on again now.';
export const BUDGET_COPY = {
  estimated: (amount: string) =>
    `Includes ${amount} estimated where usage wasn't reported.`,
  reserved: (amount: string) =>
    `${amount} is reserved for requests in progress.`,
} as const;
export const RECOVER_COPY = {
  title: 'Recover super admin access',
  lead: 'For when no super admin can sign in. The person running the server turns on recovery and finds the code in the server log.',
  codeLabel: 'Recovery code',
  codeHelp:
    'Set RECOVERY_VERSION to a higher number and restart. The code appears in the log next to “Openlisten recovery”.',
  emailLabel: 'Super admin email',
  passwordLabel: 'New password',
  submit: 'Set new password',
  pending: 'Setting password…',
  failed:
    'That didn’t work. Check the code and that the email belongs to a super admin. Codes work once, for 1 hour.',
  unavailable: 'Recovery is unavailable. Try again.',
  passwordHelp: (min: number) => `Use at least ${String(min)} characters.`,
  signIn: 'Sign in',
  back: 'Back to sign in',
  doneTitle: 'Password changed',
  doneLead:
    'Sign in with your new password. You can remove RECOVERY_VERSION now; the used code no longer works.',
} as const;
export const FORGOT_COPY = {
  sent: 'If an account uses that email, a reset link is on its way. It works for 1 hour.',
  noEmail:
    'This server can’t send email yet. Ask your super admin for a reset link.',
  failed: 'Couldn’t send the request. Try again.',
} as const;
export const HOME_PATH = '/';
export const FORWARDED_FOR_HEADER = 'x-forwarded-for';
export const HTTPS_PROTOCOL = 'https:';
export const THEME_COOKIE = 'openlisten_theme';
export const THEMES = ['light', 'dark'] as const;
export const DEFAULT_THEME = 'light';
export const THEME_TTL_SECONDS = 365 * SECONDS_PER_DAY;
export const UI_ICON_NAMES = [
  'check-circle',
  'info',
  'warning-circle',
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
export const FEED_STATUSES = ['open', 'handled', 'dismissed', 'all'] as const;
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
  dismissed: 'Dismissed',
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
export const NEW_MENTIONS_POLL_MS = 60_000;
export const STATE_DONE = {
  open: 'Mention reopened.',
  handled: 'Marked handled.',
  dismissed: 'Dismissed.',
} as const;
export const STATE_PENDING = {
  open: 'Reopened',
  handled: 'Marked handled',
  dismissed: 'Dismissed',
} as const;
export const INFO_TIP_CLOSE = 'Got it';
export const SAVED_SECRET_MASK = '••••••••••••';
export const SAVED_SECRET_HELP = 'Saved. Type a new one to replace it.';
export const SAVED_CLIENT_ID_HELP =
  'Saved. A new client ID means a different app.';
export const OAUTH_SETUP_TITLE = (name: string) =>
  `How to create the ${name} app`;
export const OAUTH_SETUP_STEPS = {
  slack: [
    'Go to api.slack.com/apps and choose Create New App, then From scratch.',
    'In OAuth & Permissions, under Redirect URLs, add the callback URL below and choose Save URLs. Slack refuses to connect without it.',
    'Under Bot Token Scopes, add incoming-webhook. Leave user scopes and event subscriptions off.',
    'In Basic Information, copy the Client ID and Client Secret from App Credentials. Openlisten doesn’t use the bot or app tokens.',
  ],
  discord: [
    'Go to discord.com/developers/applications and choose New Application.',
    'Open OAuth2, add the callback URL below under Redirects and save. Discord refuses to connect without it.',
    'Copy the Client ID. Choose Reset Secret to get the Client Secret.',
    'You don’t need to add a bot.',
  ],
  linear: [
    'In Linear, open Settings, then API, and create a new OAuth application.',
    'Set its callback URL to the address below. Linear refuses to connect without it.',
    'Copy the Client ID and Client Secret it shows. Openlisten asks for read and issue creation access when someone connects.',
  ],
} as const satisfies Record<OAuthProvider, readonly string[]>;
export const NON_BREAKING_HYPHEN = '\u2011';
export const APP_DESCRIPTION =
  'Hear what people say about your product on X, Hacker News, GitHub, Bluesky and more. Open source and self-hosted.';
export const SETUP_PATH = '/setup';
export const NEW_PROJECT_LABEL = 'New project';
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
  routes: 'Destinations',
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
export const KEYWORD_TERM_SEPARATOR = ',';
export const SUGGEST_QUERY_KEY = 'keywords';
export const PRODUCT_NAME_MAX_LENGTH = 120;
export const PRODUCT_DESCRIPTION_MAX_LENGTH = 500;
export const HANDLE_PREFIX = '@';
export const OUTBOUND_REFUSALS = {
  'refused-address':
    'The network policy blocks this address. Ask the super admin to review it.',
  'refused-unresolved':
    'This address couldn’t be found. Check the host name and try again.',
  'refused-redirect':
    'This address redirects somewhere else, and redirects aren’t followed. Check the address.',
  'refused-insecure':
    'This address doesn’t use https, so keys aren’t sent to it. Use an https address.',
  'refused-policy':
    'The network policy couldn’t be checked. Try again in a moment. If it keeps happening, ask the super admin.',
  'refused-cancelled': 'The connection was cancelled. Try again.',
  'refused-size':
    'This address sent back more data than Openlisten accepts, so the reply was dropped. Check the address.',
} as const satisfies Record<OutboundRefusalOutcome, string>;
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
  'refused-address': {
    title: 'The AI provider’s address is blocked',
    body: OUTBOUND_REFUSALS['refused-address'],
  },
  'refused-unresolved': {
    title: 'The AI provider’s address couldn’t be found',
    body: OUTBOUND_REFUSALS['refused-unresolved'],
  },
  'refused-redirect': {
    title: 'The AI provider’s address redirects somewhere else',
    body: OUTBOUND_REFUSALS['refused-redirect'],
  },
  'refused-insecure': {
    title: 'The AI provider’s address doesn’t use https',
    body: OUTBOUND_REFUSALS['refused-insecure'],
  },
  'refused-policy': {
    title: 'The network policy couldn’t be checked',
    body: OUTBOUND_REFUSALS['refused-policy'],
  },
  'refused-cancelled': {
    title: 'The request was cancelled',
    body: OUTBOUND_REFUSALS['refused-cancelled'],
  },
  'refused-size': {
    title: 'The AI provider’s reply was too large',
    body: OUTBOUND_REFUSALS['refused-size'],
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
export const QUIET_DAY_SEND_LABEL =
  'Send a short note on days with no relevant mentions or pile-ons';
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
  'ai',
  'defaults',
  'members',
  'mcp',
] as const;
export const SETTINGS_SECTION_IDS = [
  ...PROJECT_SETTINGS_SECTIONS,
  ...WORKSPACE_SETTINGS_SECTIONS,
] as const;
export const MOVED_SETTINGS_SECTION_IDS = ['connections', 'email'] as const;
export const MOVED_SETTINGS_SECTIONS = {
  connections: 'sources',
  email: 'brief',
} as const satisfies Record<
  (typeof MOVED_SETTINGS_SECTION_IDS)[number],
  string
>;
export const SETTINGS_SECTION_NAMES = {
  project: 'Project',
  sources: 'Sources',
  routes: 'Destinations',
  brief: 'Brief',
  ai: 'AI',
  defaults: 'Defaults',
  members: 'Members',
  mcp: 'MCP tokens',
} as const;
export const READ_ONLY_SETTINGS =
  'Ask a workspace admin to change these settings.';
export const NO_PROJECT_MEMBER = 'Ask a workspace admin to set one up.';
export const KEYED_SOURCES = ['github', 'bluesky', 'reddit'] as const;
export const FREE_SOURCES = ['hn', 'lobsters'] as const;
export const MEMBER_NOTICES = {
  unreadable: {
    title: 'Settings need attention',
    body: 'Ask whoever runs this server to review the settings. Polling, classification and alerts are paused until this is fixed.',
  },
  locked: {
    title: 'Saved keys are locked',
    body: 'Polling, classification and alerts are paused. Ask whoever runs this server to restore the encryption key.',
  },
  'routes-unreadable': {
    title: 'A saved destination can’t be read',
    body: 'Polling, classification and alerts are paused. Only a workspace admin can remove it.',
  },
  suspended: {
    title: 'This workspace is suspended',
    body: 'Polling, classification and alerts are stopped. Ask your super admin to resume it.',
  },
} as const;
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
export const PLAN_PROBLEMS = {
  'plan-projects':
    'This workspace can listen with one project. Stop listening on the other project first.',
  'plan-keywords':
    'This workspace has a keyword limit. Untick some, then try again.',
} as const;
export const PROJECT_SAVE_PROBLEMS = {
  ...PRODUCT_PROBLEMS,
  'no-keywords':
    'Not saved. Tick at least one keyword to listen for. Negative keywords and founder handles don’t count.',
  'x-query': `Not saved. ${X_QUERY_REJECTED}`,
  'plan-keywords': `Not saved. ${PLAN_PROBLEMS['plan-keywords']}`,
  failed: 'Not saved. Try again.',
} as const;
export const START_PROBLEMS = {
  ...PLAN_PROBLEMS,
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
  'LLM_EFFORT',
  'LLM_MAX_OUTPUT_TOKENS',
  'SUMMARY_MIN_RELEVANCE',
  'TYPESAFE_API_KEY',
  'JEV_MODEL',
  'JEV_MIN_LABEL_CONFIDENCE',
  'SMTP_HOST',
  'SMTP_PORT',
  'SMTP_USER',
  'SMTP_PASSWORD',
  'BRIEF_FROM',
  'BRIEF_TO',
] as const satisfies readonly SettingsKey[];
export const BUDGET_PATH = '/budget';
export const DEFAULTS_KEYS = [
  'X_MONTHLY_CAP_USD',
  'LLM_MONTHLY_BUDGET_USD',
  'BUDGET_WARNING_PERCENT',
  'X_POLL_INTERVAL_MINUTES',
  'POLL_INTERVAL_MINUTES',
  'X_SURGE_POLL_INTERVAL_MINUTES',
  'X_QUERY_LANGUAGES',
  'BRIEF_TIME',
  'BRIEF_TIMEZONE',
  'BRIEF_MIN_RELEVANCE',
  'BRIEF_MAX_MENTIONS',
  'BRIEF_LOOKBACK_DAYS',
  'BRIEF_QUIET_DAY',
  'SPIKE_WINDOW_MINUTES',
  'SPIKE_MIN_MENTIONS',
  'SPIKE_MIN_AUTHORS',
  'SPIKE_BASELINE_MULTIPLIER',
  'SPIKE_BASELINE_DAYS',
  'SPIKE_CEO_TAG_WEIGHT',
  'SPIKE_SURGE_HOURS',
  'SPIKE_MIN_RELEVANCE',
  'SPIKE_WEIGHT_BUG',
  'SPIKE_WEIGHT_COMPLAINT',
  'SPIKE_WEIGHT_QUESTION',
  'SPIKE_WEIGHT_FEATURE_REQUEST',
  'SPIKE_WEIGHT_COMPETITOR_MENTION',
  'SPIKE_WEIGHT_LEAD',
  'SPIKE_WEIGHT_PRAISE',
  'SPIKE_WEIGHT_OTHER',
  'SUGGEST_MAX_POSTS',
  'SUGGEST_POST_CHARS',
  'SUGGEST_MAX_TERMS',
  'X_PREVIEW_MAX_RESULTS',
  'X_PREVIEW_SAMPLE_MINUTES',
] as const satisfies readonly SettingsKey[];
export const CAP_DEFAULT_KEYS = [
  'X_MONTHLY_CAP_USD',
  'LLM_MONTHLY_BUDGET_USD',
] as const satisfies readonly SettingsKey[];
export const SENSITIVE_SETTINGS_KEYS = [
  'X_BEARER_TOKEN',
  'REDDIT_CLIENT_ID',
  'REDDIT_CLIENT_SECRET',
  'REDDIT_USERNAME',
  'REDDIT_PASSWORD',
  'GITHUB_TOKEN',
  'BLUESKY_HANDLE',
  'BLUESKY_APP_PASSWORD',
  'OPENAI_API_KEY',
  'ANTHROPIC_API_KEY',
  'OLLAMA_BASE_URL',
  'TYPESAFE_API_KEY',
  'SMTP_HOST',
  'SMTP_PORT',
  'SMTP_USER',
  'SMTP_PASSWORD',
  'BRIEF_TO',
  'X_PRICE_PER_POST_READ',
  'X_PRICE_PER_USER_READ',
  'JEV_PRICE_PER_MTOK',
  'LLM_PRICE_INPUT_PER_MTOK',
  'LLM_PRICE_OUTPUT_PER_MTOK',
] as const satisfies readonly SettingsKey[];
export const DEFAULTS_GROUPS = [
  {
    title: 'Spending',
    collapsed: false,
    capNote: true,
    quietDay: false,
    fields: [
      { key: 'X_MONTHLY_CAP_USD', label: 'X cap per project', type: 'number' },
      {
        key: 'LLM_MONTHLY_BUDGET_USD',
        label: 'AI budget per project',
        type: 'number',
      },
      {
        key: 'BUDGET_WARNING_PERCENT',
        label: 'Warn at',
        type: 'number',
        help: 'Percent of a cap.',
      },
    ],
  },
  {
    title: 'Polling',
    collapsed: false,
    capNote: false,
    quietDay: false,
    fields: [
      { key: 'X_POLL_INTERVAL_MINUTES', label: 'X every', type: 'number' },
      {
        key: 'POLL_INTERVAL_MINUTES',
        label: 'Other sources every',
        type: 'number',
      },
      {
        key: 'X_SURGE_POLL_INTERVAL_MINUTES',
        label: 'X during a spike',
        type: 'number',
      },
      {
        key: 'X_QUERY_LANGUAGES',
        label: 'X languages',
        type: 'text',
        help: 'Codes such as en, fr. Empty means any.',
      },
    ],
  },
  {
    title: 'Daily brief',
    collapsed: false,
    capNote: false,
    quietDay: true,
    fields: [
      { key: 'BRIEF_TIME', label: 'Send at', type: 'time' },
      { key: 'BRIEF_TIMEZONE', label: 'Timezone', type: 'zone' },
      {
        key: 'BRIEF_MIN_RELEVANCE',
        label: 'Include mentions from relevance',
        type: 'number',
        help: 'Allowed: 0 to 100.',
      },
      {
        key: 'BRIEF_MAX_MENTIONS',
        label: 'Most mentions per brief',
        type: 'number',
      },
      { key: 'BRIEF_LOOKBACK_DAYS', label: 'Look back up to', type: 'number' },
    ],
  },
  {
    title: 'Spike alerts',
    info: 'Only mentions the classifier has scored count toward a spike. Each label counts as the number you set, from 0 to 5, and 0 leaves it out. With no AI or TypeSafe key, spikes never fire.',
    collapsed: true,
    capNote: false,
    quietDay: false,
    fields: [
      {
        key: 'SPIKE_WINDOW_MINUTES',
        label: 'Window',
        type: 'number',
        help: 'Minutes.',
      },
      { key: 'SPIKE_MIN_MENTIONS', label: 'Mentions needed', type: 'number' },
      {
        key: 'SPIKE_MIN_AUTHORS',
        label: 'Different authors needed',
        type: 'number',
      },
      {
        key: 'SPIKE_BASELINE_MULTIPLIER',
        label: 'Times the normal rate',
        type: 'number',
      },
      {
        key: 'SPIKE_BASELINE_DAYS',
        label: 'Normal rate from the last',
        type: 'number',
        help: 'Days.',
      },
      {
        key: 'SPIKE_CEO_TAG_WEIGHT',
        label: 'Founder tag counts as',
        type: 'number',
        help: 'Mentions.',
      },
      {
        key: 'SPIKE_SURGE_HOURS',
        label: 'Faster X polling lasts',
        type: 'number',
        help: 'Hours.',
      },
      {
        key: 'SPIKE_MIN_RELEVANCE',
        label: 'Count mentions from relevance',
        type: 'number',
        help: 'Allowed: 0 to 100.',
      },
      { key: 'SPIKE_WEIGHT_BUG', label: 'Bug counts as', type: 'number' },
      {
        key: 'SPIKE_WEIGHT_COMPLAINT',
        label: 'Complaint counts as',
        type: 'number',
      },
      {
        key: 'SPIKE_WEIGHT_QUESTION',
        label: 'Question counts as',
        type: 'number',
      },
      {
        key: 'SPIKE_WEIGHT_FEATURE_REQUEST',
        label: 'Feature request counts as',
        type: 'number',
      },
      {
        key: 'SPIKE_WEIGHT_COMPETITOR_MENTION',
        label: 'Competitor mention counts as',
        type: 'number',
      },
      { key: 'SPIKE_WEIGHT_LEAD', label: 'Lead counts as', type: 'number' },
      { key: 'SPIKE_WEIGHT_PRAISE', label: 'Praise counts as', type: 'number' },
      { key: 'SPIKE_WEIGHT_OTHER', label: 'Other counts as', type: 'number' },
    ],
  },
  {
    title: 'Suggestions and cost previews',
    collapsed: true,
    capNote: false,
    quietDay: false,
    fields: [
      {
        key: 'SUGGEST_MAX_POSTS',
        label: 'Posts read per weekly scan',
        type: 'number',
      },
      {
        key: 'SUGGEST_POST_CHARS',
        label: 'Characters kept per post',
        type: 'number',
      },
      {
        key: 'SUGGEST_MAX_TERMS',
        label: 'Suggestions per week',
        type: 'number',
      },
      {
        key: 'X_PREVIEW_MAX_RESULTS',
        label: 'Posts in a cost preview',
        type: 'number',
      },
      {
        key: 'X_PREVIEW_SAMPLE_MINUTES',
        label: 'Cost preview window',
        type: 'number',
      },
    ],
  },
] as const satisfies readonly DefaultsGroup[];
export const AI_PRICE_KEYS = [
  'LLM_PRICE_INPUT_PER_MTOK',
  'LLM_PRICE_OUTPUT_PER_MTOK',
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
  ...OUTBOUND_REFUSALS,
} as const;
export const SMTP_PASSWORD_AGAIN =
  'Enter the SMTP password again to use a different server.';
export const CONNECTION_PROBLEMS = {
  conflict:
    'Not saved. These settings changed somewhere else. Reload to see them, then make your changes again.',
  invalid: 'Not saved. One of the values isn’t valid.',
  password: `Not saved. This change needs your password. After too many wrong tries, wait ${String(LOGIN_WINDOW_MINUTES)} minutes.`,
  'no-key': 'Not saved. Set ENCRYPTION_KEY in .env first.',
  unreadable: 'Not saved. Clear the saved keys and defaults first.',
  failed: 'Not saved. Try again.',
  limit: 'Not saved. A value is outside the allowed limit.',
  'smtp-password': `Not saved. ${SMTP_PASSWORD_AGAIN}`,
} as const;
export const CONNECTION_TESTS_KEY = 'web:connection-tests';
export const CONNECTION_TESTS_MAX = 10;
export const LLM_PROVIDER_KEYS = {
  openai: ['OPENAI_API_KEY'],
  anthropic: ['ANTHROPIC_API_KEY'],
  ollama: ['OLLAMA_BASE_URL'],
} as const satisfies Record<string, readonly SettingsKey[]>;
export const CONNECTION_TEST_KEYS = {
  github: ['GITHUB_TOKEN'],
  bluesky: ['BLUESKY_HANDLE', 'BLUESKY_APP_PASSWORD'],
  reddit: [
    'REDDIT_CLIENT_ID',
    'REDDIT_CLIENT_SECRET',
    'REDDIT_USERNAME',
    'REDDIT_PASSWORD',
  ],
} as const satisfies Record<string, readonly SettingsKey[]>;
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
export const LLM_EFFORT_OPTIONS = [
  { value: 'low', label: 'Low' },
  { value: 'medium', label: 'Medium' },
  { value: 'high', label: 'High' },
  { value: 'xhigh', label: 'Extra high' },
  { value: 'max', label: 'Max' },
] as const;
export const EFFORT_PROVIDER = 'anthropic';
export const LISTEN_SOURCE_TYPES = [
  'x',
  'reddit',
  'github',
  'bluesky',
  'hn',
  'lobsters',
] as const;
export const BRIEF_ROUTES_MAX = 100;
export const TOAST_FADE_MS = 4000;
export const TOAST_WARNING_MS = 8000;
export const TOAST_TONES = {
  success: { icon: 'check-circle', className: 'text-brand', urgent: false },
  info: { icon: 'info', className: 'text-muted-foreground', urgent: false },
  warning: { icon: 'warning', className: 'text-(--warning)', urgent: true },
  error: { icon: 'warning-circle', className: 'text-danger', urgent: true },
} as const satisfies Record<
  ToastTone,
  { icon: UiIconName; className: string; urgent: boolean }
>;
export const SAVED_TOAST = 'Saved.';
export const PASSWORD_CONFIRM_COPY = {
  title: 'Enter your password',
  label: 'Password',
  wrong: `That password didn’t work. After too many wrong tries, wait ${String(LOGIN_WINDOW_MINUTES)} minutes.`,
  cancel: 'Cancel',
  pending: 'Checking…',
} as const;
export const BRIEF_OVERFLOW_COPY = {
  intro: (count: number) =>
    `${String(count)} more relevant ${count === 1 ? 'mention isn’t' : 'mentions aren’t'} shown here:`,
} as const;
export const DELETE_COPY = {
  workspace: {
    title: 'Delete workspace',
    body: 'Deletes this workspace for everyone: its projects, mentions, briefs and settings. You can’t undo this. Remove its connected destinations in Destinations first.',
    nameLabel: 'Workspace name',
    action: 'Delete workspace',
  },
  project: {
    title: 'Delete project',
    body: 'Deletes this project for everyone: its keywords, sources, mentions and briefs. You can’t undo this. Remove its connected destinations in Destinations first.',
    nameLabel: 'Project name',
    action: 'Delete project',
  },
  setup: {
    title: 'Discard setup',
    body: 'Deletes this unfinished project and the choices you made for it. You can’t undo this.',
    action: 'Discard setup',
  },
  sample: {
    title: 'Remove sample data',
    body: 'Deletes the sample project and its invented mentions.',
    action: 'Remove sample data',
  },
  account: {
    title: 'Delete account',
    body: 'Deletes your account and every workspace where you’re the only member. You can’t undo this. If you own a workspace with other members, make someone else an owner first.',
    action: 'Delete account',
  },
  cancel: 'Cancel',
  pending: 'Deleting…',
  name: 'That isn’t the workspace name.',
  projectName: 'That isn’t the project name.',
  failed: 'Nothing was deleted. Reload the page and try again.',
  busy: 'Your workspaces changed while deleting. Try again.',
  lastSuperAdmin:
    'You’re the only super admin. Make someone else a super admin first.',
  lastOwner: (workspace: string) =>
    `Make someone else an owner of ${workspace} first.`,
  blockers: {
    destinations: 'Remove the connected destinations in Destinations first.',
    connecting:
      'A destination is still connecting. Finish or cancel it in Destinations first.',
    cleanup:
      'A Discord webhook is still being deleted. Try again in a few minutes.',
    linear: 'A removed Linear connection is still settling. Try again later.',
  },
  inWorkspace: (workspace: string, reason: string) =>
    `In ${workspace}: ${reason}`,
} as const;
export const JEV_CARD_KEYS = [
  'TYPESAFE_API_KEY',
  'JEV_MODEL',
  'JEV_MIN_LABEL_CONFIDENCE',
] as const;
export const KEY_SAVE_REASON =
  'Saving key and provider changes needs your password.';
export const CONNECTION_TEST_REASON =
  'Testing a self-hosted address needs your password.';
export const ROUTE_SAVE_REASON =
  'Saving a new address or key needs your password.';
export const ROUTE_TEST_REASON =
  'Testing a new address or key needs your password.';
export const ROUTES_ADD_REASON = 'Adding a destination needs your password.';
export const COST_RAISE_REASON = 'Raising a cap needs your password.';
export const ABANDON_REASON =
  'Disconnecting this destination needs your Openlisten password.';
export const BRIEF_EMAIL_SAVE_REASON =
  'Saving email server or recipient changes needs your password.';
export const SOURCE_KEY_SAVE_REASON =
  'Saving source key changes needs your password.';
export const FEED_UNDO_TOAST = 'feed-undo';
export const FEED_FAILURE_TOAST = 'feed-failure';
export const REMOVED_TOAST = 'Removed.';
export const SOURCE_KEYS_SHARED =
  'Keys are shared by all projects in this workspace.';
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
export const X_POLL_INTERVAL_OPTIONS = [
  { minutes: 30, label: 'Every 30 minutes' },
  { minutes: 60, label: 'Every 60 minutes' },
  { minutes: 5, label: 'Every 5 minutes' },
  { minutes: MINUTES_PER_HOUR * HOURS_PER_DAY, label: 'Daily' },
] as const;
export const PREVIEW_PROBLEMS = {
  'no-x': 'X isn’t connected yet. Add an X bearer token first.',
  budget:
    'The sample doesn’t fit the remaining cap. It could cost more than this month’s remaining X budget, so no request was sent. Raise the cap or continue without a preview.',
  failed: 'The preview didn’t run. Check the X token and try again.',
  invalid: 'Choose at least one keyword before running a preview.',
  busy: 'You’ve run the preview several times in the last hour. Try again later.',
  ...OUTBOUND_REFUSALS,
} as const;
export const OUTSIDE_LIMIT = 'Not saved. A value is outside the allowed limit.';
export const CAP_ABOVE_LIMIT =
  'Not saved. That cap is above the most allowed per project.';
export const COST_PROBLEMS = {
  finished: 'Not saved. This setup has already been finished.',
  password: `Not saved. Raising a cap needs your password. After too many wrong tries, wait ${String(LOGIN_WINDOW_MINUTES)} minutes.`,
  invalid: 'Not saved. Enter amounts of $0 or more.',
  failed: 'Not saved. Try again.',
  limit: OUTSIDE_LIMIT,
  'smtp-password': CONNECTION_PROBLEMS['smtp-password'],
} as const;
export const DRAFT_SPEND_NAMES = { x: 'X spend', llm: 'AI spend' } as const;
export const PREVIEWS_KEY = 'web:x-previews';
export const PREVIEW_MEMORY_KEY = 'web:x-preview-last';
export const PREVIEWS_MAX = 5;
export const PREVIEWS_WINDOW_SECONDS = 3600;
export const SELECT_CLASS =
  'app-select h-[42px] rounded-lg border border-input bg-(--field-surface) px-3 outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background max-sm:h-11 max-sm:text-[length:var(--text-input-mobile)]';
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
export const LINEAR_DISCONNECT_BUSY =
  'Disconnect requested. New sends are paused. A request to Linear is still finishing, so try Disconnect again in a moment.';
export const LINEAR_DISCONNECT_UNRESOLVED =
  'Not disconnected. A request to Linear may not have finished, so this destination can’t be disconnected safely yet. New sends are paused.';
export const ROUTE_PROBLEMS = {
  password: `Not saved. Destination changes need your password. After too many wrong tries, wait ${String(LOGIN_WINDOW_MINUTES)} minutes.`,
  invalid: 'Not saved. Check the destination details.',
  'no-key':
    'Not saved. Set ENCRYPTION_KEY in .env and restart to save destinations.',
  failed: 'Not saved. Try again.',
  finished: 'Not saved. This setup has already been finished.',
  incomplete:
    'This destination isn’t finished. Fill in the rest or discard it.',
  connected:
    'Not saved. Connected destinations can’t be removed during setup. Disconnect them in Settings, Destinations.',
  full: 'Not saved. This project already has the most destinations it can have. Remove one, then add this one.',
} as const;
export const DISCONNECT_HELP = {
  discord:
    'Disconnecting stops new sends and removes this destination. Openlisten will try to delete its Discord webhook. Check Cleanup for the result. A send already in progress may finish.',
  slack:
    'Disconnecting stops new sends and removes this destination. The webhook stays in Slack until you remove it there. A send already in progress may finish.',
  linear:
    'Disconnecting stops new sends and removes this destination once any request in progress has finished. It does not revoke access in Linear. Revoking the app in Linear may affect other destinations.',
} as const;
export const DISCONNECT_UNREADABLE_HELP =
  'Its saved connection can’t be read with the current encryption key. Disconnecting removes it from Openlisten only. Nothing is cleaned up in the app, and Openlisten keeps a locked copy of the unreadable details for 30 days before deleting it.';
export const UNREADABLE_REMOVED_NOTICE =
  'Removed from Openlisten. Its saved connection couldn’t be read, so nothing was cleaned up in the app. Check its access there yourself. The unreadable details are kept locked for 30 days, then deleted.';
export const LINEAR_REMOVED_NOTICE =
  'Removed from Openlisten. Openlisten did not revoke access in Linear. Review the app’s access in Linear before revoking it. Other destinations may depend on it.';
export const ROUTE_EDIT_PROBLEMS = {
  password: ROUTE_PROBLEMS.password,
  invalid: 'Not saved. Check the destination details.',
  'no-key': ROUTE_PROBLEMS['no-key'],
  missing:
    'Not saved. This destination no longer exists. Go back to Destinations.',
  failed: ROUTE_PROBLEMS.failed,
  incomplete: 'Fill in the destination before saving.',
  manual:
    'Removed from Openlisten. Openlisten can’t confirm it created this webhook, so delete it in Discord yourself.',
  'manual-slack':
    'Removed from Openlisten. Remove the webhook in Slack to finish cleanup.',
  unreadable:
    'Not removed. Its webhook can’t be read with the current encryption key. Restore the original ENCRYPTION_KEY, then try again.',
  'manual-linear': LINEAR_REMOVED_NOTICE,
  'manual-unreadable': UNREADABLE_REMOVED_NOTICE,
  busy: LINEAR_DISCONNECT_BUSY,
  'needs-resolution': LINEAR_DISCONNECT_UNRESOLVED,
  full: ROUTE_PROBLEMS.full,
} as const;
export const ROUTE_TEST_HINTS = {
  slack: 'Sends a real message to this channel. Does not save the destination.',
  discord:
    'Sends a real message to this channel. Does not save the destination.',
  webhook:
    'Sends a real test request to this address. Does not save the destination.',
  linear:
    'Checks access to the team. Creates no issue and does not save the destination.',
} as const satisfies Record<RouteDraft['kind'], string>;
export const ROUTE_TEST_INCOMPLETE =
  'Complete the destination details before testing.';
export const ROUTE_SAVED_DESTINATION_HELP =
  'Already saved. Leave this field blank to keep it.';
export const LINEAR_CHECK_RESULTS = {
  pending: 'Checking team…',
  ok: 'Team access confirmed.',
} as const;
export const ROUTE_TEST_RESULTS = {
  pending: 'Sending test message…',
  ok: 'Test message sent.',
  failed: 'The test failed. Check the destination details and try again.',
  invalid: 'Check the destination details first.',
  busy: 'Wait a few seconds between tests.',
  password: 'Enter your password to test this address.',
  unavailable: 'Destinations can’t be tested right now.',
  ...OUTBOUND_REFUSALS,
} as const;
export const ROUTE_ACTIVITY = {
  sent: (age: string) => `Last sent ${age} ago.`,
  waiting: 'Nothing sent yet. Waiting for new mentions.',
  none: (checked: number) =>
    checked === 1
      ? 'Nothing sent yet. The 1 mention found since you added it didn’t match.'
      : `Nothing sent yet. None of the ${String(checked)} mentions found since you added it matched.`,
} as const;
export const CONNECTED_TEST_HINT = 'Sends a real message to this channel.';
export const SAVED_TEAM_CHECK_HINT =
  'Checks that Openlisten can still reach this team. Creates nothing in Linear.';
export const SAVED_TEAM_CHECK_RESULTS = {
  ...ROUTE_TEST_RESULTS,
  ...LINEAR_CHECK_RESULTS,
  failed: 'The check failed. The team may have been removed or access revoked.',
  password: 'Enter your password to check this team.',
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
  'plan-keywords': `Not added. ${PLAN_PROBLEMS['plan-keywords']}`,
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
    title: 'Destinations can’t be added or edited yet',
    body: 'Set ENCRYPTION_KEY in .env and restart. You can still remove a manually added destination with your password. Connected destinations need the original key to be removed.',
  },
  'settings-unreadable': {
    title: 'Destinations can’t be added or edited right now',
    body: 'Settings need attention. Ask whoever runs this server to review the settings.',
  },
  'routes-unreadable': {
    title: 'A saved destination can’t be read',
    body: 'If it was added manually, remove it with your password in the project it belongs to. If it was connected, restore the original ENCRYPTION_KEY first. Adding and editing destinations is paused until then.',
  },
  suspended: {
    title: 'This workspace is suspended',
    body: 'Destinations can’t be changed.',
  },
};

export const ACCOUNT_PATH = '/account';
export const ROLE_NAMES = {
  owner: 'Owner',
  admin: 'Admin',
  member: 'Member',
} as const;
export const SUPER_ADMIN_LABEL = 'Super admin';
export const NO_WORKSPACE_ROLE = 'No workspace';
export const SWITCH_FAILED = 'Couldn’t switch workspace. Try again.';
export const PROJECT_SWITCH_FAILED = 'Couldn’t switch project. Try again.';
export const ACCOUNT_INITIAL_STATE = { error: null, completed: false };
export const SETUP_CODE_PASTE_SPACE = 16;
export const SETUP_COPY = {
  title: 'Set up Openlisten',
  lead: 'Create the first account to get started.',
  codeLabel: 'Setup code',
  codeHelp:
    'Find it in your server log, or use the setup secret from your host.',
  submit: 'Create account',
  pending: 'Creating account…',
  failed:
    'That code didn’t work. If it expired, restart the server for a new one, or ask your host for a new setup secret.',
  signInPrompt: 'First time here?',
  signInLink: 'Set up Openlisten',
} as const;
export const PROJECT_SETTINGS_CAPABILITIES: Capability[] = [
  'manage-project',
  'manage-settings',
];
export const PAID_PROJECT_CAPABILITIES: Capability[] = [
  'manage-project',
  'spend',
];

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
  'already-member': 'This account already belongs to the workspace.',
  failed: 'The change was not saved. Check the connection and try again.',
} as const;
export const CONFIG_READABLE_STATES: readonly WorkspaceState[] = [
  'ready',
  'routes-unreadable',
];
export const ENV_KEYS_UNUSED =
  'Product settings in .env are ignored. Set them in the app instead.';
export const ADMIN_PATH = '/admin';
export const ADMIN_SECTIONS = [
  'workspaces',
  'plans',
  'accounts',
  'system-email',
  'connected-apps',
  'network',
  'packs',
  'prices',
  'limits',
  'advanced',
] as const;
export const ADMIN_SECTION_NAMES = {
  workspaces: 'Workspaces',
  plans: 'Plans and sign-up',
  accounts: 'Accounts',
  'system-email': 'System email',
  'connected-apps': 'Connected apps',
  network: 'Network exceptions',
  packs: 'Region packs',
  prices: 'Prices',
  limits: 'Limits',
  advanced: 'Advanced',
} as const;
export const ADMIN_FORBIDDEN_TITLE = 'Only the super admin can open this';
export const ADMIN_FORBIDDEN_BODY = 'Ask your super admin.';
export const WORKSPACE_CREATE_COPY = {
  open: 'Create workspace',
  name: 'Workspace name',
  nameHelp: 'You become its owner and set up its first product next.',
  owner: 'First owner’s email',
  reason: 'Creating a workspace needs your password.',
  reissueReason: 'Creating a new owner link needs your password.',
  submit: 'Create workspace',
  pending: 'Creating…',
  cancel: 'Cancel',
  linkTitle: 'Link for the first owner',
  linkBody: (days: number) =>
    `Send this link to the first owner. It works once and expires in ${String(days)} days.`,
  problems: {
    invalid: 'Enter a name of up to 80 characters and a valid email.',
    password: 'Check your password and try again.',
    forbidden: 'Only a Super admin can create workspaces.',
    failed: 'The workspace wasn’t created. Try again.',
    missing:
      'This workspace no longer exists or is suspended. Reload the list.',
    initialized:
      'This workspace already has an owner. Its owners manage members now.',
    ineligible:
      'This workspace didn’t start with a first-owner link, so it can’t get a new one.',
  },
  waitingTitle: 'Waiting for a first owner',
  reissueOpen: 'New owner link',
  reissueTitle: (name: string) => `New owner link for ${name}`,
  reissueHelp: 'The old link stops working.',
  reissueSubmit: 'Create link',
} as const;
export const ADMIN_EMAIL_STATUS =
  'Sends password reset and sign-up confirmation emails. Invitations are still copied as links.';
export const ADMIN_ACCOUNTS_LIMIT = 50;
export const ACCOUNTS_COPY = {
  email: 'Email',
  filter: 'Filter by email',
  apply: 'Filter',
  none: 'No accounts match.',
  more: `Showing the first ${String(ADMIN_ACCOUNTS_LIMIT)}. Filter by email to find others.`,
  open: 'Manage',
  back: 'All accounts',
  superAdmin: 'Super admin',
  disabled: 'Disabled',
  you: 'You',
  facts: {
    role: 'Access',
    created: 'Joined',
    limit: 'Sign-in limit',
    lastEmail: 'Last reset email',
  },
  roleMember: 'Standard account',
  limited: (until: string) => `Reached. It clears at ${until}.`,
  clear: 'Not reached.',
  unavailable: 'Can’t check right now.',
  limitHelp:
    'Too many wrong passwords from any address, or too many requests from this network, can still pause sign-in.',
  mail: {
    pending: 'Waiting to send',
    sending: 'Sending',
    sent: 'Sent',
    failed: 'Not confirmed. It may still arrive.',
    skipped: 'Not sent',
  },
  reason:
    'Changing someone else’s sign-in is a server-wide action, so confirm it’s you.',
  sendReset: 'Send reset email',
  sendResetHelp:
    'Emails a link that works for 1 hour. Their current password keeps working until they use it.',
  createLink: 'Create reset link',
  createLinkHelp:
    'System email isn’t set up, so you’ll get a link to pass on yourself. It works once, for 1 hour.',
  selfReset: 'To change your own password, use Account.',
  unlock: 'Clear sign-in limit',
  unlockHelp: 'Lets this person try their password again right away.',
  linkTitle: 'Reset link',
  linkBody:
    'Send this to them privately. It’s shown only once and works for 1 hour. Anyone with it can set a new password.',
  copy: 'Copy link',
  copied: 'Link copied.',
  done: 'Done',
  sent: 'Reset email queued. Its state shows under Last reset email.',
  unlocked: 'Sign-in limit cleared.',
  access: {
    title: 'Super admin access',
    grant: 'Make super admin',
    grantHelp:
      'They can open Admin and manage accounts. Their workspace roles don’t change.',
    revoke: 'Remove super admin',
    confirm: 'I understand they lose Admin. Their workspace roles stay.',
    confirmSelf:
      'I understand I lose Admin right away. My workspace roles stay.',
    last: 'This is the only super admin. Make someone else a super admin first.',
    granted: 'They’re now a super admin.',
    revoked: 'Super admin access removed.',
  },
  problems: {
    password: `Check your password. After too many wrong tries, wait ${String(LOGIN_WINDOW_MINUTES)} minutes.`,
    cooldown:
      'A reset was requested or a link was created in the last 5 minutes. Wait a few minutes, then try again.',
    'email-broken':
      'System email is set up but can’t be used. Fix it in System email first.',
    missing: 'This account no longer exists or is disabled. Reload the list.',
    self: 'To change your own password, use Account.',
    last: 'This is the only super admin. Make someone else a super admin first.',
    invalid: 'Tick the box to confirm, then try again.',
    forbidden: 'Only a super admin can do this.',
    failed: 'That didn’t work. Try again.',
  },
} as const;
export const ADMIN_SAVE_REASON = 'Saving admin settings needs your password.';
export const ADMIN_FIELD_MAX_LENGTH = 2048;
export const JEV_MODELS_SEPARATOR = /[\s,]+/;
export const ADMIN_PRICE_GROUPS = [
  {
    id: 'x-prices',
    title: 'X',
    fields: [
      {
        key: 'X_PRICE_PER_POST_READ',
        label: 'Per post read',
        unit: 'Dollars.',
      },
      {
        key: 'X_PRICE_PER_USER_READ',
        label: 'Per user read',
        unit: 'Dollars.',
      },
    ],
  },
  {
    id: 'ai-prices',
    title: 'AI',
    fields: [
      {
        key: 'LLM_PRICE_INPUT_PER_MTOK',
        label: 'Input per million tokens',
        unit: 'Dollars.',
      },
      {
        key: 'LLM_PRICE_OUTPUT_PER_MTOK',
        label: 'Output per million tokens',
        unit: 'Dollars.',
      },
      {
        key: 'JEV_PRICE_PER_MTOK',
        label: 'Jev per million tokens',
        unit: 'Dollars.',
      },
    ],
  },
] as const;
export const PLAN_KEYWORD_COUNT = (count: number, max: number) =>
  count > max
    ? `${String(count)} of ${String(max)} keywords. Untick ${String(count - max)} to stay within this workspace’s limit.`
    : `${String(count)} of ${String(max)} keywords.`;
export const PLAN_PROJECT_LIMIT = (max: number) =>
  `This workspace can have ${String(max)} ${max === 1 ? 'project' : 'projects'}.`;
export const PLAN_OPTIONS = [
  'unlimited',
  'free',
] as const satisfies readonly PlanId[];
export const PLAN_NAMES = {
  unlimited: 'Unlimited',
  free: 'Free',
} as const satisfies Record<PlanId, string>;
export const WORKSPACE_PLAN_COPY = {
  column: 'Plan',
  label: (name: string) => `Plan for ${name}`,
  reason: 'Changing a workspace’s plan needs your password.',
  saved: 'Plan changed.',
  problems: {
    invalid: 'Choose a plan.',
    password: 'Check your password and try again.',
    missing: 'This workspace no longer exists. Reload the list.',
    forbidden: 'Only a Super admin can change plans.',
    failed: 'The plan wasn’t changed. Try again.',
  },
  overProjects: (plan: string, count: number, max: number) =>
    `This workspace has ${String(count)} listening projects. ${plan} allows ${String(max)}. Stop listening on ${String(count - max)} of them first.`,
  overKeywords: (plan: string, count: number, max: number) =>
    `A listening project has ${String(count)} keywords. ${plan} allows ${String(max)}. Remove ${String(count - max)} first.`,
} as const;
export const PLAN_LIMIT_FIELDS = [
  { key: 'maxProjects', label: 'Projects per workspace', unit: '' },
  { key: 'maxKeywords', label: 'Keywords per project', unit: '' },
  {
    key: 'pollFloorMinutes',
    label: 'Check sources at most every',
    unit: 'Minutes.',
  },
  { key: 'retentionDays', label: 'Keep mentions for', unit: 'Days.' },
  {
    key: 'idlePauseDays',
    label: 'Pause after nobody signs in for',
    unit: 'Days.',
  },
] as const satisfies readonly {
  key: keyof PlanLimits;
  label: string;
  unit: string;
}[];
export const SIGNUP_COPY = {
  title: 'Sign-up',
  open: 'Let people sign up on their own',
  openHelp:
    'New accounts confirm their email, then get their own workspace on the Free plan.',
  emailNeeded: 'Set up System email first. Sign-up sends a confirmation email.',
  maxWorkspaces: 'Most Free workspaces',
  maxWorkspacesHelp: 'Sign-up closes when this many exist.',
  freeCount: (count: number) =>
    `${String(count)} Free ${count === 1 ? 'workspace' : 'workspaces'} so far.`,
} as const;
export const ADMIN_LIMIT_FIELDS = [
  {
    key: 'X_MONTHLY_CAP_MAX_USD',
    label: 'Highest X cap per project',
    unit: 'Dollars a month.',
  },
  {
    key: 'LLM_MONTHLY_BUDGET_MAX_USD',
    label: 'Highest AI budget per project',
    unit: 'Dollars a month.',
  },
  {
    key: 'POLL_INTERVAL_FLOOR_MINUTES',
    label: 'Shortest poll interval',
    unit: 'Minutes.',
  },
  {
    key: 'BRIEF_MAX_MENTIONS_LIMIT',
    label: 'Most mentions per brief',
    unit: 'Mentions.',
  },
  {
    key: 'BRIEF_LOOKBACK_DAYS_LIMIT',
    label: 'Longest brief lookback',
    unit: 'Days.',
  },
  {
    key: 'SUGGEST_MAX_POSTS_LIMIT',
    label: 'Most posts per weekly scan',
    unit: 'Posts.',
  },
  {
    key: 'SUGGEST_POST_CHARS_LIMIT',
    label: 'Most characters kept per post',
    unit: 'Characters.',
  },
  {
    key: 'SUGGEST_MAX_TERMS_LIMIT',
    label: 'Most suggestions per week',
    unit: 'Suggestions.',
  },
  {
    key: 'X_PREVIEW_MAX_RESULTS_LIMIT',
    label: 'Most posts in a cost preview',
    unit: 'Posts.',
  },
  {
    key: 'X_PREVIEW_SAMPLE_MINUTES_LIMIT',
    label: 'Longest cost preview window',
    unit: 'Minutes.',
  },
  {
    key: 'LLM_MAX_OUTPUT_TOKENS_LIMIT',
    label: 'Most AI output tokens per call',
    unit: 'Tokens.',
  },
] as const;
export const ADMIN_ADVANCED_GROUPS = [
  {
    id: 'timeouts',
    title: 'Request timeouts',
    fields: [
      { key: 'LLM_REQUEST_TIMEOUT_MS', label: 'AI', unit: 'Milliseconds.' },
      { key: 'JEV_REQUEST_TIMEOUT_MS', label: 'Jev', unit: 'Milliseconds.' },
      { key: 'X_REQUEST_TIMEOUT_MS', label: 'X', unit: 'Milliseconds.' },
      {
        key: 'HN_REQUEST_TIMEOUT_MS',
        label: 'Hacker News',
        unit: 'Milliseconds.',
      },
      { key: 'RSS_REQUEST_TIMEOUT_MS', label: 'RSS', unit: 'Milliseconds.' },
      {
        key: 'LOBSTERS_REQUEST_TIMEOUT_MS',
        label: 'Lobsters',
        unit: 'Milliseconds.',
      },
      {
        key: 'GITHUB_REQUEST_TIMEOUT_MS',
        label: 'GitHub',
        unit: 'Milliseconds.',
      },
      {
        key: 'BLUESKY_REQUEST_TIMEOUT_MS',
        label: 'Bluesky',
        unit: 'Milliseconds.',
      },
      {
        key: 'REDDIT_REQUEST_TIMEOUT_MS',
        label: 'Reddit',
        unit: 'Milliseconds.',
      },
      {
        key: 'OUTPUT_REQUEST_TIMEOUT_MS',
        label: 'Outputs',
        unit: 'Milliseconds.',
      },
      {
        key: 'OUTPUT_JOB_BUDGET_MS',
        label: 'Outputs per job',
        unit: 'Milliseconds. Destinations not reached wait for the next run.',
      },
    ],
  },
  {
    id: 'pages',
    title: 'Page sizes and first polls',
    fields: [
      { key: 'X_MAX_RESULTS', label: 'X results per request', unit: 'Posts.' },
      {
        key: 'HN_HITS_PER_PAGE',
        label: 'Hacker News results per page',
        unit: 'Posts.',
      },
      {
        key: 'GITHUB_PAGE_SIZE',
        label: 'GitHub results per page',
        unit: 'Items.',
      },
      {
        key: 'BLUESKY_PAGE_SIZE',
        label: 'Bluesky results per page',
        unit: 'Posts.',
      },
      {
        key: 'REDDIT_PAGE_SIZE',
        label: 'Reddit results per page',
        unit: 'Posts.',
      },
      {
        key: 'X_INITIAL_LOOKBACK_HOURS',
        label: 'X first poll looks back',
        unit: 'Hours.',
      },
      {
        key: 'HN_INITIAL_LOOKBACK_HOURS',
        label: 'Hacker News first poll looks back',
        unit: 'Hours.',
      },
      {
        key: 'GITHUB_INITIAL_LOOKBACK_HOURS',
        label: 'GitHub first poll looks back',
        unit: 'Hours.',
      },
      {
        key: 'BLUESKY_INITIAL_LOOKBACK_HOURS',
        label: 'Bluesky first poll looks back',
        unit: 'Hours.',
      },
      {
        key: 'REDDIT_INITIAL_LOOKBACK_HOURS',
        label: 'Reddit first poll looks back',
        unit: 'Hours.',
      },
      {
        key: 'SEARCH_OVERLAP_MINUTES',
        label: 'Search overlap',
        unit: 'Minutes re-read before the last poll.',
      },
    ],
  },
  {
    id: 'retries',
    title: 'Retries and backoff',
    fields: [
      { key: 'POLL_JOB_ATTEMPTS', label: 'Poll attempts', unit: 'Attempts.' },
      {
        key: 'POLL_BACKOFF_MS',
        label: 'First poll retry after',
        unit: 'Milliseconds.',
      },
      {
        key: 'GITHUB_RETRY_ATTEMPTS',
        label: 'GitHub retries',
        unit: 'Retries.',
      },
      {
        key: 'GITHUB_BACKOFF_MS',
        label: 'GitHub shortest wait',
        unit: 'Milliseconds.',
      },
      {
        key: 'GITHUB_MAX_BACKOFF_MS',
        label: 'GitHub longest wait',
        unit: 'Milliseconds.',
      },
      {
        key: 'REDDIT_RETRY_ATTEMPTS',
        label: 'Reddit retries',
        unit: 'Retries.',
      },
      {
        key: 'REDDIT_MAX_WAIT_MS',
        label: 'Reddit longest wait',
        unit: 'Milliseconds.',
      },
    ],
  },
  {
    id: 'parallel',
    title: 'Work in parallel',
    fields: [
      {
        key: 'WORKER_POLL_CONCURRENCY',
        label: 'Sources polled at once',
        unit: 'Polls.',
      },
      {
        key: 'CLASSIFY_CONCURRENCY',
        label: 'AI batches at once',
        unit: 'Batches.',
      },
      {
        key: 'WORKER_WORKSPACE_CONCURRENCY',
        label: 'Jobs per workspace at once',
        unit: 'Jobs.',
      },
      {
        key: 'JEV_CONCURRENCY',
        label: 'Jev requests at once',
        unit: 'Requests.',
      },
      {
        key: 'CLASSIFY_BATCH_SIZE',
        label: 'Mentions per AI batch',
        unit: 'Mentions.',
      },
      {
        key: 'ALERTS_BATCH_SIZE',
        label: 'Mentions per alert batch',
        unit: 'Mentions.',
      },
    ],
  },
  {
    id: 'schedules',
    title: 'Schedules and caches',
    fields: [
      {
        key: 'SCHEDULE_SYNC_SECONDS',
        label: 'Settings and schedule refresh',
        unit: 'Seconds.',
      },
      { key: 'POLL_LOCK_SECONDS', label: 'Poll lock', unit: 'Seconds.' },
      {
        key: 'SPIKE_CHECK_MINUTES',
        label: 'Spike check every',
        unit: 'Minutes.',
      },
      {
        key: 'BRIEF_TICK_MINUTES',
        label: 'Brief check every',
        unit: 'Minutes.',
      },
      {
        key: 'X_PREVIEW_CACHE_TTL_SECONDS',
        label: 'Cost preview cache',
        unit: 'Seconds.',
      },
      {
        key: 'X_PREVIEW_MEMORY_HOURS',
        label: 'Cost preview remembered for',
        unit: 'Hours.',
      },
    ],
  },
  {
    id: 'bluesky',
    title: 'Bluesky service',
    fields: [
      {
        key: 'BLUESKY_SERVICE_URL',
        label: 'Service address',
        unit: 'HTTPS address.',
      },
    ],
  },
] as const;
export const ADMIN_SAVE_TOAST = 'admin-save';
export const ADMIN_PROBLEMS = {
  password: `Not saved. Check your password. After too many wrong tries, wait ${String(LOGIN_WINDOW_MINUTES)} minutes.`,
  conflict:
    'Not saved. These settings changed somewhere else. Reload to see them.',
  'no-key': 'Not saved. Set ENCRYPTION_KEY in .env first.',
  unreadable: 'Not saved. The admin settings can’t be read.',
  forbidden: 'Not saved. Only the super admin can change these.',
  invalid: 'Not saved. Check the highlighted values.',
  failed: 'Not saved. Try again.',
  'smtp-password': CONNECTION_PROBLEMS['smtp-password'],
} as const;
export const DEFAULTS_SAVE_REASON =
  'Raising a cap or budget default needs your password.';
export const DEFAULTS_PROBLEMS = {
  conflict:
    'Not saved. These defaults changed somewhere else. Reload to see them, then make your changes again.',
  invalid: 'Not saved. One of the values isn’t valid.',
  password: 'Not saved. Raising a cap or budget default needs your password.',
  'no-key': 'Not saved. Set ENCRYPTION_KEY in .env first.',
  unreadable: 'Not saved. Saved settings can’t be read right now.',
  failed: 'Not saved. Try again.',
  limit: OUTSIDE_LIMIT,
} as const;
export const ADMIN_SECTION_LEADS = {
  workspaces:
    'All workspaces. Listing one gives you no access to its posts or keys.',
  plans:
    'Limits for workspaces on the Free plan, and whether people can sign up on their own. Workspaces you create stay unlimited.',
  accounts:
    'Everyone who can sign in to this server. Help someone back in when they forget their password or hit the sign-in limit.',
  'system-email':
    'Sends password resets and sign-up confirmations. Invitations are copied as links. Workspace briefs use each workspace’s own email.',
  'connected-apps':
    'Register an app with Slack, Discord or Linear so people in every workspace can connect destinations in one click. Without an app, people can still add destinations manually.',
  network:
    'Workspaces can reach public addresses on standard ports. Add an exception for a private service or a different port.',
  packs: 'Region packs your projects can choose.',
  prices:
    'Defaults for budget estimates. Workspaces can enter what they actually pay, including zero. Clear a field to use the built-in default.',
  limits:
    'The most any workspace or project can set. Lowering a limit keeps their saved values but holds them at the limit.',
  advanced:
    'Limits and timings for every workspace. Most installs never change these.',
} as const;
export const SYSTEM_EMAIL_FIELDS = [
  { name: 'host', label: 'SMTP host', type: 'text' },
  { name: 'port', label: 'Port', type: 'number' },
  { name: 'user', label: 'Username', type: 'text' },
  { name: 'from', label: 'From', type: 'email' },
] as const;
export const NETWORK_RISKS = ['range', 'cleartext'] as const;
export const NETWORK_FORM_KEYS = [
  'workspaceId',
  'label',
  'scheme',
  'host',
  'port',
  'address',
  'cidr',
  'smtpTls',
] as const;
export const NETWORK_COPY = {
  formTitle: 'Approve an address',
  formLead:
    'Approving doesn’t look up or contact the address. Cloud metadata, link-local, multicast and reserved addresses can never be approved.',
  start: 'Approve an address',
  submit: 'Approve address',
  submitting: 'Approving…',
  back: 'Go back',
  cancel: 'Cancel',
  reload: 'Reload',
  range: 'Allow a private range',
  removeTitle: 'Remove an approved address',
  remove: 'Remove address',
  removing: 'Removing…',
  emptyTitle: 'No approved addresses',
  emptyBody:
    'Workspaces can reach public addresses on standard ports only. Approve an address when a workspace runs a local service, like Ollama.',
  footnote:
    'Cloud metadata, link-local, multicast and reserved addresses can never be approved. Approving and removing need your password.',
  unencrypted: 'Not encrypted',
  approveReason: 'Approving an address needs your password.',
  removeReason: 'Removing an approved address needs your password.',
  cleartext:
    'Requests aren’t encrypted, so anyone on that network can read them.',
  closing:
    'Redirects are never followed. After approval, this applies from the next request.',
  removeBody:
    'requests that rely on this approval will be blocked. Requests already running may finish.',
  approved: 'Address approved.',
  removed: 'Address removed.',
  notApproved: 'Not approved',
  notRemoved: 'Not removed',
  noRedirects: 'no redirects',
  removeConflict:
    'This list changed somewhere else. Reload, then remove again.',
  chooseWorkspace: 'Choose a workspace',
  removeRow: 'Remove',
  smtpHintBefore: 'Email on a port other than',
  smtpHintAfter: 'needs its encryption named here.',
} as const;
export const NETWORK_FIELDS = {
  workspaceId: {
    label: 'Workspace',
    help: undefined,
    error: 'Choose a workspace.',
  },
  label: {
    label: 'Service name',
    help: 'Shown in this list.',
  },
  scheme: {
    label: 'Protocol',
    help: undefined,
    error: 'Choose http, https or smtp.',
  },
  host: {
    label: 'Host',
    help: 'A host name or IP address. No path or port.',
    error:
      'Use a host name or IP address only, with no path, port or wildcard.',
  },
  port: {
    label: 'Port',
    help: undefined,
  },
  address: {
    label: 'Address',
    help: 'The IP address the host must resolve to.',
    error:
      'Use a private IP address, or a public one on another port. For an IP host, it must be the same IP. Cloud metadata, link-local, multicast and reserved addresses can never be approved.',
  },
  cidr: {
    label: 'Range',
    help: 'Like 10.0.0.0/24. It must include the address.',
    error: 'Use a private range that includes the address.',
  },
  smtpTls: {
    label: 'Email encryption',
    help: undefined,
    error: 'Choose the encryption this port uses.',
  },
} as const;
export const NETWORK_SMTP_TLS_LABELS = {
  starttls: 'STARTTLS',
  implicit: 'Implicit TLS',
} as const satisfies Record<SmtpTlsMode, string>;
export const NETWORK_PROBLEMS = {
  password: 'Your password didn’t match. Try again.',
  conflict: 'This list changed somewhere else. Reload, then approve again.',
  exists:
    'This workspace already has an approval for this address with different details. Remove that one first.',
  missing:
    'This workspace or approval no longer exists. Reload to see the current list.',
  suspended:
    'This workspace is suspended, so no address can be approved for it.',
  forbidden: 'Only the super admin can change these.',
  invalid: 'Some details couldn’t be checked. Review the form and try again.',
  failed: 'Something went wrong. Try again.',
} as const;
export const OLLAMA_ADDRESS_HELP =
  'A local or private address works only after the super admin approves it. Some addresses, like cloud metadata, can never be approved.';
export const IPV4_BITS = 32;
export const IPV6_BITS = 128;
export const NETWORK_APPROVE_ID = 'network-approve';
export const NETWORK_LIST_ID = 'network-list';
export const NETWORK_REMOVE_PREFIX = 'network-remove-';

export const MCP_TOKEN_ACTION_FAILED_LOG = 'MCP token operation unavailable';
export const MCP_TOKENS_UNAVAILABLE = 'MCP tokens are unavailable';
export const OAUTH_CALLBACK_PATHS = {
  slack: '/api/destinations/oauth/slack/callback',
  discord: '/api/destinations/oauth/discord/callback',
  linear: '/api/destinations/oauth/linear/callback',
} as const satisfies Record<OAuthProvider, string>;
export const OAUTH_PROVIDER_NAMES = {
  slack: 'Slack',
  discord: 'Discord',
  linear: 'Linear',
} as const satisfies Record<OAuthProvider, string>;
export const OAUTH_APPLICATION_STATUS = {
  missing: 'Not set up',
  ready: 'Ready',
  off: 'Turned off',
  locked: 'Can’t be read',
  invalid: 'Needs attention',
} as const;
export const OAUTH_APPLICATION_FAILED_LOG =
  'OAuth application save unavailable';
export const OAUTH_APPLICATION_PROBLEMS = {
  password: ADMIN_PROBLEMS.password,
  conflict: 'Not saved. This app changed somewhere else. Reload to see it.',
  'no-key': ADMIN_PROBLEMS['no-key'],
  incomplete: 'Not saved. Enter both the client ID and the client secret.',
  unreadable:
    'Not saved. The saved app can’t be read. Enter its client ID and secret again.',
  forbidden: ADMIN_PROBLEMS.forbidden,
  invalid: 'Not saved. Check the client ID and secret.',
  failed: ADMIN_PROBLEMS.failed,
} as const;
export const OAUTH_CALLBACK_PARAM_MAX = 2048;
export const CONNECT_FAILED_LOG = 'Destination connect unavailable';
export const CONNECT_FINISH_ATTEMPTS = 3;
export const CONNECT_RESULT_PARAM = 'connect';
export const MILLISECONDS_PER_SECOND = 1000;
export const CONNECT_PROVIDER_NAMES = {
  slack: 'Slack',
  discord: 'Discord',
  linear: 'Linear',
} as const;
export const CONNECT_SAVE_PROBLEMS = {
  invalid: 'Not saved. Check the details.',
  'no-key': 'Not saved. Set ENCRYPTION_KEY in .env and restart.',
  missing:
    'This review has expired or was already used. Nothing was saved. Start again from Destinations.',
  unavailable:
    'Not saved. Connect isn’t available right now. Ask whoever runs this server to check the app.',
  changed:
    'Not saved. Your workspace or this server’s address changed since you connected. Cancel, then start again.',
  failed: 'Not saved. Try again.',
  'stale-teams':
    'Not saved. The team list is out of date. Load teams again, then save.',
  full: ROUTE_PROBLEMS.full,
  team: 'Not saved. Choose a team first.',
  cancel: 'Couldn’t cancel this review. Try again, or return to Destinations.',
  'cancel-missing':
    'This review is no longer available. Go back to Destinations to check its status.',
} as const;
export const CONNECT_REVIEW_PATH = '/settings/connect';
export const CONNECT_CARD_LEADS = {
  slack: 'Post matching mentions to a Slack channel.',
  discord: 'Post matching mentions to a Discord channel.',
  linear: 'Create a Linear issue for each matching mention.',
} as const satisfies Record<OAuthProvider, string>;
export const WEBHOOK_CARD_LEAD =
  'Send each matching mention to your own address, signed so your receiver can verify it.';
export const CONNECT_RESULT_NOTICES = {
  denied:
    'The provider didn’t give access, so nothing changed. Try again, or set the destination up manually.',
  expired:
    'This connection request expired, so nothing changed. Start again when you’re ready.',
  failed:
    'Openlisten couldn’t finish connecting. Nothing was saved here. Try again, or set the destination up manually.',
  uncertain:
    'Openlisten couldn’t confirm whether connecting finished. Nothing was saved here. Check the channel’s integrations and remove any new Openlisten webhook.',
  refused:
    'Connecting was refused. Check you’re signed in to the right workspace, then try again.',
} as const;
export const REMOVAL_NOTICES = {
  disconnected:
    'Disconnected. Discord webhook cleanup is queued. Check Cleanup for the result.',
  'manual-slack':
    'Removed from Openlisten. Remove the webhook in Slack to finish cleanup.',
  manual:
    'Removed from Openlisten. Openlisten can’t confirm it created this webhook, so delete it in Discord yourself.',
  'manual-linear': LINEAR_REMOVED_NOTICE,
  'manual-unreadable': UNREADABLE_REMOVED_NOTICE,
  abandoned:
    'Removed from Openlisten. Linear may still create or update an issue from work that had already started. Check this team in Linear. Openlisten did not revoke access in Linear.',
  'abandoned-check':
    'Removed from Openlisten. Openlisten did not revoke access in Linear.',
  'abandoned-renewal':
    'Removed from Openlisten. Openlisten couldn’t confirm its last Linear sign-in renewal. Openlisten did not revoke access in Linear.',
} as const;
export const ABANDON_COPY = {
  request:
    'A request to Linear was already allowed to go out, and Openlisten can’t tell what happened to it. If you disconnect now, Linear may still create an issue or add to an existing one, and Openlisten may not find out. Check this team in Linear afterwards.',
  check:
    'A check with Linear didn’t finish, and Openlisten can’t tell how it ended. A check only reads from Linear, so it can’t create or change an issue.',
  refresh:
    'Openlisten was renewing its Linear sign-in and can’t tell if that finished. Linear may have issued a new sign-in that Openlisten never stored.',
} as const;
export const ABANDON_NOTICE_PARAM = {
  request: 'abandoned',
  check: 'abandoned-check',
  refresh: 'abandoned-renewal',
} as const;
export const ABANDON_ACKNOWLEDGE = {
  request: 'I understand Linear may still create or update an issue.',
  check: 'I understand Openlisten can’t confirm how the check ended.',
  refresh: 'I understand Openlisten can’t confirm the sign-in renewal.',
} as const;
export const ABANDON_RECORD =
  'This doesn’t revoke access in Linear. Openlisten keeps a locked copy of the Linear sign-in as a record and schedules it for deletion after 30 days.';
export const ABANDON_PROBLEMS = {
  invalid: 'Tick the box to confirm, then try again.',
  password: 'Not disconnected. Check your password.',
  'no-key':
    'Not disconnected. Set ENCRYPTION_KEY in .env and restart, then try again.',
  missing: 'This destination no longer exists. Go back to Destinations.',
  'not-closed':
    'Not disconnected. Use Disconnect on the destination first. This option only applies when a request can’t be confirmed.',
  'not-unresolved':
    'Nothing is waiting on Linear any more. Go back and use Disconnect.',
  unreadable:
    'Not disconnected. The stored Linear sign-in can’t be read with the current encryption key, so Openlisten can’t keep a record of it.',
  failed: 'Not disconnected. Try again.',
} as const;
export const CONNECTION_HEALTH = {
  connected: 'Connected to',
  'needs-reconnect':
    'This connection needs authorization again. This destination is paused. Disconnect it, then connect again.',
  'paused-app':
    'The server’s app needs attention. This destination can’t send right now.',
  unreadable: 'Its details can’t be read with the current encryption key.',
  'disconnect-pending':
    'Disconnect requested. New sends are paused while a request finishes. Try Disconnect again in a moment.',
  'needs-resolution':
    'A request to Linear may not have finished. This destination is paused and can’t be disconnected yet.',
} as const;
export const CONNECT_START_PROBLEMS = {
  'no-key': 'Connect needs ENCRYPTION_KEY set on this server.',
  unavailable:
    'Connect isn’t available right now. You can set this destination up manually.',
  busy: 'You already have several connections open. Finish or cancel one, or wait a few minutes.',
  refused: 'You can’t connect destinations in this project.',
  failed: 'Connect didn’t start. Try again.',
} as const;
export const CONNECT_ACTIVATION_PROVIDERS: readonly OAuthProvider[] = [
  'slack',
  'discord',
  'linear',
];
export const LINEAR_TEAM_ID_MAX = 256;
export const LINEAR_TEAM_PROBLEMS = {
  failed: 'Couldn’t load teams from Linear. Try again.',
  expired:
    'Linear access for this review has expired. Cancel, then connect again.',
  missing:
    'This review has expired or was already used. Start again from Destinations.',
  unavailable:
    'Connect isn’t available right now. Ask whoever runs this server to check the app.',
  changed: 'This review changed while teams were loading. Load teams again.',
  'too-many':
    'This Linear account has more teams than Openlisten can show. Choose one of these.',
} as const;
export const ROUTE_TEST_FAILED_LOG = 'Saved destination test failed';
export const ABANDON_FAILED_LOG = 'Destination abandonment failed';
export const DELETE_WORKSPACE_FAILED_LOG = 'Workspace deletion failed';
export const DELETE_PROJECT_FAILED_LOG = 'Project deletion failed';
export const DELETE_ACCOUNT_FAILED_LOG = 'Account deletion failed';

export const MCP_UI = {
  lead: 'Connect an agent to {workspace}. Each token works only in this workspace.',
  roleHelp:
    'Tokens use their creator’s current workspace role. Super admin is authority over this installation, separate from Workspace owner or Workspace admin. Tokens cannot manage settings, invite members or spend from your budgets.',
  create: 'Create token',
  creating: 'Creating token…',
  setup: 'Connection setup',
  listHelp: 'Name each token for the agent that uses it.',
  noTokens: 'No tokens yet',
  emptyTitle: 'No agents connected yet',
  emptyBody:
    'Create a token with only the access your agent needs. Save it when it is shown.',
  createTitle: 'Create a token',
  createLead:
    'Give your agent only the access it needs. The token is created for your account in {workspace}.',
  name: 'Token name',
  nameHelp: 'For example, Desktop assistant. Up to {max} characters.',
  nameError: 'Enter a name of up to {max} characters.',
  access: 'Access',
  accessHelp: 'Access never exceeds your current workspace role.',
  accessError: 'Choose at least one kind of access.',
  lifetime: 'Expires after',
  days: '{days} days',
  defaultDays: '{days} days (default)',
  lifetimeHelp:
    'You can revoke it earlier. Tokens cannot last longer than {max} days.',
  reason:
    'Creating a token needs your password. It isn’t shared with the agent.',
  cancel: 'Cancel',
  footnote:
    'The next screen shows the token once. Keep it in your agent’s protected credential storage.',
  shownTitle: 'Save your token now',
  shownLead:
    'This is the only time Openlisten will show it. Anyone with this token can use its access in {workspace}.',
  createdFor: 'Created for',
  token: 'Your token',
  tokenHelp:
    'Keep it out of URLs, chat messages and command arguments. Openlisten stores only a digest.',
  copy: 'Copy token',
  copied: 'Copied',
  copySuccess: 'Token copied. Keep it somewhere safe.',
  copyFailure: 'Copy did not work. Select and copy the token above.',
  saved: 'I’ve saved it',
  revokeNew: 'Revoke this token',
  revoke: 'Revoke',
  revokeLabel: 'Revoke {name}',
  revokeTitle: 'Revoke this token?',
  revokeLead:
    'Agents using it will lose access to {workspace} on their next call. Requests already admitted may finish.',
  revokeHelp:
    'You do not need your password to revoke a token. This cannot be undone.',
  revokeSubmit: 'Revoke token',
  revoking: 'Revoking…',
  createdBy: 'Created by',
  created: 'Created',
  expires: 'Expires',
  used: 'Last used',
  revoked: 'Revoked',
  active: 'Active',
  expired: 'Expired',
  never: 'Never',
  unknownCreator: 'Account unavailable',
  inactiveRevoked: 'Cannot be used again.',
  inactiveExpired: 'No longer grants access.',
  revokedTitle: 'Token revoked',
  revokedBody: 'Old access has ended. Requests already admitted may finish.',
  hiddenTitle: 'Token hidden',
  hiddenBody:
    'The token will not be shown again. If you did not save it, revoke it and create another.',
  errorTitle: 'MCP tokens couldn’t be loaded',
  errorBody: 'Check the connection and reload. Nothing has been changed.',
  reload: 'Reload',
  loading: 'Loading MCP tokens…',
  issueError: 'Token not created',
  revokeError: 'Token not revoked',
  setupTitle: 'Connect your agent',
  setupLead:
    'Use a token for {workspace}. The same token works over stdio or HTTP, with the access you chose.',
  connectionType: 'Connection type',
  local: 'Local stdio',
  http: 'HTTP',
  localTitle: 'Run Openlisten on this machine',
  localFile:
    'Save the token in a file only your account can read and write, such as /secure/openlisten.token. Set its permissions to 0600. Keep the token out of command arguments.',
  localConfig:
    'Add this configuration to your MCP client. Replace the paths with the full paths on your machine.',
  localHelp:
    'The local process reads the install’s infrastructure settings. Diagnostics go to stderr; stdout is reserved for MCP. POSIX file ownership and permissions are checked. Windows token-file access is not supported yet.',
  httpTitle: 'Connect over HTTP',
  httpAddress:
    'Ask your super admin for the MCP server’s HTTPS address. The web app and MCP server may use different addresses.',
  httpAddressKnown: 'Add this address to your MCP client as an HTTP server.',
  httpHeader:
    'Add the token as a Bearer authorization header in your MCP client’s protected credential settings. Keep it out of URLs.',
  httpHelp:
    'Each connection stays bound to its token and workspace. Revoking a token ends future access; requests already admitted may finish.',
  back: 'Back to tokens',
} as const;
export const MCP_SCOPE_COPY = {
  read: {
    name: 'Read',
    title: 'Read mentions and briefs',
    body: 'Search mentions, read daily briefs and list leads.',
  },
  triage: {
    name: 'Triage',
    title: 'Triage mentions',
    body: 'Mark mentions and their copies as handled.',
  },
  'linear-write': {
    name: 'Linear issues',
    title: 'Create Linear issues',
    body: 'Use this workspace’s configured Linear destinations.',
  },
} as const;
export const MCP_ISSUE_PROBLEMS = {
  password:
    'Your password didn’t match. Try again. After too many wrong tries, wait {minutes} minutes.',
  invalid: 'Check the name, access and lifetime, then try again.',
  forbidden:
    'Your access changed. No token was created. Reload to check your access, then try again.',
  unavailable:
    'Creating tokens is unavailable right now. Ask your super admin to check the admin settings.',
  limit:
    'This workspace has {limit} active tokens. Revoke one to create another.',
  failed: 'The token could not be created. Try again.',
} as const;
export const MCP_REVOKE_PROBLEMS = {
  forbidden:
    'Your access changed. Reload to check your access, then try again.',
  invalid: 'This token could not be identified. Reload the list and try again.',
  missing:
    'This token is no longer available. Reload to see its current status.',
  failed: 'Your change could not be saved. Try again.',
} as const;
export const MCP_STDIO_CONFIG = JSON.stringify(
  {
    mcpServers: {
      openlisten: {
        command: '/full/path/to/pnpm',
        args: [
          '--silent',
          '--dir',
          '/path/to/openlisten',
          'mcp:stdio',
          '--token-file',
          '/secure/openlisten.token',
        ],
      },
    },
  },
  null,
  2,
);
export const MCP_CLOCK_INTERVAL_MS = 60000;
export const DEV_LOOPBACK_HOSTS = ['localhost', '127.0.0.1', '::1'] as const;
export const SPIKE_ALERT_UNREADABLE = 'A saved spike could not be read';
export const SPIKE_TOP_POSTS = 3;
export const SPIKE_TOP_LABELS = 3;
export const SPIKE_COPY = {
  title: 'Pile-on',
  summary: (mentions: number, authors: number, minutes: number) =>
    `${String(mentions)} mentions from ${String(authors)} people in ${String(minutes)} minutes`,
  founders: (count: number) => `${String(count)} tagging founders`,
  review: 'Review',
  hide: 'Hide',
  labels: 'Most common labels',
  posts: 'Top posts',
  open: 'Open post',
} as const;

export const LEGAL_UPDATED = '7 November 2026';
export const LEGAL_HOST_PLACEHOLDER = '{host}';
export const LEGAL_SERVICE =
  'the hosted Openlisten service at {host}, run by Paul Taiwo';
export const LEGAL_ISSUES_URL = 'github.com/Paul-Taiwo/openlisten/issues';
export const LEGAL_CONTACT = `a privacy request at ${LEGAL_ISSUES_URL}`;
export const SECURITY_REPORT_URL =
  'https://github.com/Paul-Taiwo/openlisten/security/advisories/new';
export const PRIVACY_DOCUMENT: LegalDocument = {
  title: 'Privacy policy',
  updated: LEGAL_UPDATED,
  intro: [
    `This policy covers ${LEGAL_SERVICE}. If you run Openlisten on your own server, your data stays on that server and this policy doesn’t apply.`,
    'We collect only what the service needs to work. We don’t sell your data, and we don’t use it for advertising.',
  ],
  sections: [
    {
      heading: 'What we store',
      paragraphs: [
        'Your account: your email address and a one-way hash of your password. We never store the password itself.',
        'What you set up: your workspaces, projects, keywords, sources, destinations and settings. API keys and destination addresses you save are encrypted.',
        'Posts we collect for you: public posts from the sources you turn on, with the author’s name, the link and the text. We also store the AI’s label, relevance score and one-line summary for each post.',
        'Security records: who signed in, changed a password, created a token or changed a setting, and when. These records don’t include your network address.',
      ],
    },
    {
      heading: 'Sign-in protection',
      paragraphs: [
        'To slow down password guessing, we count sign-in attempts for 15 minutes, by email address and by network address. We keep a one-way digest of the network address, not the address itself, and the count expires on its own.',
      ],
    },
    {
      heading: 'Cookies',
      paragraphs: [
        'We use four cookies, all needed for the app to work: one keeps you signed in for up to 7 days, two remember the workspace and project you picked, and one remembers light or dark mode.',
        'We don’t use analytics, advertising or tracking cookies.',
      ],
    },
    {
      heading: 'Who else handles your data',
      paragraphs: [
        'Railway hosts the servers and the database.',
        'Resend sends account emails, such as the link to confirm your address or reset your password.',
        'The AI provider you choose receives post text so it can label and summarise it. It uses your own API key, under that provider’s terms.',
        'The sources you turn on, such as X, Reddit or GitHub, receive your search keywords. Some use your own API key.',
        'The destinations you connect, such as Slack, Discord, Linear, a webhook or email, receive the alerts and briefs you send there.',
      ],
    },
    {
      heading: 'How long we keep it',
      paragraphs: [
        'On the free plan, collected posts are deleted after 30 days.',
        'A free workspace stops listening after 14 days with no one using it. It starts again when someone opens it.',
        'An account that isn’t confirmed within 7 days is deleted.',
        'When you delete a workspace or your account, we delete its data.',
      ],
    },
    {
      heading: 'Your choices',
      paragraphs: [
        'On your Account page you can download your data as a JSON file or delete your account. A workspace owner can delete the workspace in Settings.',
        `For anything else, such as a correction or a question about your data, open ${LEGAL_CONTACT}. Issues are public, so leave out your password and anything you wouldn’t post openly.`,
      ],
    },
    {
      heading: 'Posts written by other people',
      paragraphs: [
        `The posts Openlisten collects are public posts written by other people. If you wrote one and want it removed, open ${LEGAL_CONTACT} with the link to the post.`,
      ],
    },
    {
      heading: 'Changes',
      paragraphs: [
        'If we change this policy, we’ll update the date at the top. For a change that affects how we use your data, we’ll email account holders first.',
      ],
    },
  ],
};
export const TERMS_DOCUMENT: LegalDocument = {
  title: 'Terms',
  updated: LEGAL_UPDATED,
  intro: [
    `These terms cover ${LEGAL_SERVICE}. By creating an account, you agree to them.`,
    'The Openlisten code is open source under the MIT license. These terms don’t change that license, and they don’t apply when you run Openlisten yourself.',
  ],
  sections: [
    {
      heading: 'The service',
      paragraphs: [
        'Openlisten is free and in pre-alpha. Features may change, break or go away, and the service may pause or end. Download your data from your Account page if you need a copy.',
      ],
    },
    {
      heading: 'Your account',
      paragraphs: [
        'You’re responsible for your password and for what happens in your workspaces, including what agents do with the MCP tokens you create.',
        `If you find a security problem, report it privately at ${SECURITY_REPORT_URL}.`,
      ],
    },
    {
      heading: 'Your keys and costs',
      paragraphs: [
        'You bring your own API keys for X, your AI provider and some other sources. Those providers bill you directly, under their own terms.',
        'Spend caps stop Openlisten’s paid requests before they cross your limits, but a provider may still charge more than an estimate. Check your provider’s billing.',
      ],
    },
    {
      heading: 'Acceptable use',
      paragraphs: [
        'Use Openlisten to follow public conversation about products and topics.',
        'Don’t use it to harass, profile or track individual people. Don’t use it to collect data in a way a source’s terms forbid, to break the law, or to attack or overload the service. Don’t try to reach other people’s workspaces.',
      ],
    },
    {
      heading: 'Free plan limits',
      paragraphs: [
        'The free plan limits projects, keywords and how often sources are checked, and keeps posts for 30 days. We may change these limits.',
      ],
    },
    {
      heading: 'Your content',
      paragraphs: [
        'Your settings and data stay yours. Collected posts belong to the people who wrote them. You use them under each source’s terms.',
      ],
    },
    {
      heading: 'Ending your use',
      paragraphs: [
        'You can delete your account at any time from your Account page.',
        'We may suspend or delete an account that breaks these terms or puts the service or other people at risk.',
      ],
    },
    {
      heading: 'No warranty',
      paragraphs: [
        'The service is provided as it is, without any warranty. As far as the law allows, we aren’t liable for lost data, lost profits or charges from your providers.',
      ],
    },
    {
      heading: 'Changes',
      paragraphs: [
        `If we change these terms, we’ll update the date at the top. For a significant change, we’ll email account holders first. For questions about these terms, open an issue at ${LEGAL_ISSUES_URL}.`,
      ],
    },
  ],
};
export const FRAME_HEADERS = [
  { key: 'Content-Security-Policy', value: "frame-ancestors 'none'" },
  { key: 'X-Frame-Options', value: 'DENY' },
];
