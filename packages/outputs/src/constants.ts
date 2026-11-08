export const SLACK_SECTION_LIMIT = 3000;
export const SLACK_BLOCK_LIMIT = 50;
export const DISCORD_CONTENT_LIMIT = 2000;
export const LINEAR_TITLE_LIMIT = 250;
export const MILLISECONDS_PER_SECOND = 1000;
export const LINEAR_API_URL = 'https://api.linear.app/graphql';
export const LINEAR_ATTACHMENTS_QUERY = `query OpenlistenAttachments($url: String!) {
  attachmentsForURL(url: $url, first: 1, includeArchived: true) {
    nodes { issue { id url } }
  }
}`;
export const LINEAR_RECOVERY_QUERY = `query OpenlistenRecovery($id: ID!) {
  issues(filter: { id: { eq: $id } }, first: 1, includeArchived: true) {
    nodes { id url }
  }
}`;
export const LINEAR_CREATE_MUTATION = `mutation OpenlistenIssue($input: IssueCreateInput!) {
  issueCreate(input: $input) { success issue { id url } }
}`;
export const LINEAR_ATTACH_MUTATION = `mutation OpenlistenAttachment($input: AttachmentCreateInput!) {
  attachmentCreate(input: $input) { success }
}`;
export const LINEAR_REJECTION_CODES = new Map([
  ['UNAUTHENTICATED', 401],
  ['AUTHENTICATION_ERROR', 401],
  ['FORBIDDEN', 403],
  ['AUTHORIZATION_ERROR', 403],
  ['BAD_USER_INPUT', 400],
  ['INPUT_ERROR', 400],
  ['GRAPHQL_VALIDATION_FAILED', 400],
  ['GRAPHQL_PARSE_FAILED', 400],
]);

export const LINEAR_REJECTION_TYPES = new Map([
  ['authentication error', 401],
  ['forbidden', 403],
  ['feature not accessible', 403],
  ['invalid input', 400],
  ['user error', 400],
  ['graphql error', 400],
]);
export const MARKDOWN_URL_CHARACTERS = /[()[\]<>*`|\\]/g;
export const POST_PREVIEW_LIMIT = 280;
export const SOURCE_DISPLAY_NAMES: Record<string, string> = {
  x: 'X',
  hn: 'Hacker News',
  github: 'GitHub',
  bluesky: 'Bluesky',
  lobsters: 'Lobsters',
  reddit: 'Reddit',
  rss: 'RSS',
};

export const AUTHOR_DISPLAY_LIMIT = 80;
export const SPIKE_NUMBER_DECIMALS = 1;
export const CURRENCY_DECIMALS = 2;
export const UNKNOWN_AUTHOR = 'unknown author';

export const SMTP_TRANSIENT_MIN = 400;
export const SMTP_REJECTION_MIN = 500;
export const SMTP_REPLY_MAX = 599;
export const SMTP_AUTH_REJECTION = 535;
export const SMTP_PARTIAL_REJECTION = 550;
export const SMTP_AUTH_CODES = new Set(['EAUTH', 'ENOAUTH', 'EOAUTH2']);
export const SMTP_ERROR_CODES = new Set([
  'ECONNECTION',
  'ETIMEDOUT',
  'EDNS',
  'ESOCKET',
  'ETLS',
  'EREQUIRETLS',
  'EAUTH',
  'ENOAUTH',
  'EOAUTH2',
  'EENVELOPE',
  'EMESSAGE',
  'ESTREAM',
  'EPROTOCOL',
  'ECONFIG',
  'EMAXRECIPIENTS',
]);

export const BRIEF_PROJECT_DISPLAY_LIMIT = 120;
export const AI_SUMMARY_LABEL = 'AI summary:';
export const OPEN_MENTION_LABEL = 'Open mention';
export const OPEN_FEED_LABEL = 'Open in Openlisten';
export const LINEAR_TEAM_QUERY =
  'query Team($id: String!) { team(id: $id) { id } }';
export const ROUTE_NAME_MAX_LENGTH = 80;
export const ROUTES_PER_PROJECT_MAX = 20;
export const OAUTH_RESPONSE_MAX_BYTES = 65_536;
export const LINEAR_RESPONSE_MAX_BYTES = 262_144;
export const OAUTH_NAME_MAX = 200;
export const OAUTH_TOKEN_MAX = 4096;
export const OAUTH_URL_MAX = 2048;
export const SLACK_OAUTH_ACCESS_URL = 'https://slack.com/api/oauth.v2.access';
export const SLACK_OAUTH_SCOPE = 'incoming-webhook';
export const SLACK_WEBHOOK_HOST = 'hooks.slack.com';
export const SLACK_WEBHOOK_PATH = '/services/';
export const SLACK_CLIENT_ERRORS = [
  'invalid_client_id',
  'bad_client_secret',
] as const;
export const SLACK_GRANT_ERRORS = [
  'invalid_code',
  'bad_redirect_uri',
  'oauth_authorization_url_mismatch',
] as const;
export const DISCORD_OAUTH_TOKEN_URL = 'https://discord.com/api/oauth2/token';
export const DISCORD_OAUTH_SCOPE = 'webhook.incoming';
export const DISCORD_WEBHOOK_BASE = 'https://discord.com/api/webhooks/';
export const LINEAR_OAUTH_TOKEN_URL = 'https://api.linear.app/oauth/token';
export const LINEAR_OAUTH_SCOPES = ['read', 'issues:create'] as const;
export const OAUTH_CLIENT_ERRORS = [
  'invalid_client',
  'unauthorized_client',
] as const;
export const OAUTH_GRANT_ERRORS = ['invalid_grant'] as const;
export const DISCORD_WEBHOOK_API = 'https://discord.com/api/v10/webhooks/';
export const DISCORD_UNKNOWN_WEBHOOK = 10015;
export const DISCORD_ERROR_MAX_BYTES = 4096;
export const WEBHOOK_ERROR_MAX_BYTES = 4096;
export const SLACK_WEBHOOK_GONE = [
  'no_service',
  'no_active_hooks',
  'invalid_token',
  'channel_not_found',
  'channel_is_archived',
  'team_disabled',
  'no_team',
] as const;
export const DISCORD_WEBHOOK_GONE = [10003, 10015, 50027] as const;
export const LINEAR_TEAMS_PAGE = 50;
export const LINEAR_TEAMS_QUERY = `query OpenlistenTeams($after: String) {
  organization { id name }
  teams(first: ${String(LINEAR_TEAMS_PAGE)}, after: $after) {
    nodes { id name }
    pageInfo { hasNextPage endCursor }
  }
}`;
export const HTTP_TOO_MANY_REQUESTS = 429;

export const EMAIL_THEME = {
  canvas: '#f7f8fb',
  paper: '#ffffff',
  line: '#e9ebf1',
  ink: '#222639',
  muted: '#5f6478',
  accent: '#4e61f6',
  accentInk: '#ffffff',
  darkCanvas: '#11131c',
  darkPaper: '#191c29',
  darkLine: '#2a2f43',
  darkInk: '#e1e5f3',
  darkMuted: '#a3aac2',
  darkAccent: '#6b7bff',
} as const;
export const EMAIL_FONT =
  "'Hanken Grotesk', -apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif";
export const EMAIL_LOGO_PATH = '/brand/email-logo.png';
