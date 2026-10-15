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
export const SPIKE_POST_TEXT_LIMIT = 280;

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
export const LINEAR_TEAM_QUERY =
  'query Team($id: String!) { team(id: $id) { id } }';
export const ROUTE_NAME_MAX_LENGTH = 80;
