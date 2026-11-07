import type {
  BrandIconName,
  FeedMention,
  FilterOption,
  LabelOption,
  UiIconName,
} from '../../web/lib/types.ts';

export const SITE_TITLE = 'Openlisten: A little less noise. A lot more signal.';
export const SITE_DESCRIPTION =
  'Hear what people say about your product. Openlisten brings public conversations, AI triage and daily briefs to your own server.';
export const SITE_THEME_COLOR = '#f7f8fb';
export const SITE_ICON = '/assets/mark.svg';
export const INBOX_TITLE = 'Openlisten inbox · Sample data';
export const REPO_URL = 'https://github.com/Paul-Taiwo/openlisten';
export const DEV_APP_URL = 'http://localhost:3000';
export const SIGN_IN_PATH = '/login';

export const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';
export const MOTION_CLASS_SCRIPT = `if(!matchMedia('${REDUCED_MOTION_QUERY}').matches)document.documentElement.classList.add('js-motion')`;
export const REVEAL_THRESHOLD = 0.08;
export const POINTER_DAMPING = 8;

export const SOURCE_NAMES: readonly (readonly [BrandIconName, string])[] = [
  ['x', 'X'],
  ['reddit', 'Reddit'],
  ['github', 'GitHub'],
  ['bluesky', 'Bluesky'],
  ['ycombinator', 'Hacker News'],
  ['rss', 'RSS'],
  ['lobsters', 'Lobsters'],
];

export const INBOX_SIZE_MESSAGE = 'openlisten:inbox-size';
export const INBOX_FLOW_MAX_WIDTH = 1050;
export const INBOX_MIN_HEIGHT = 240;
export const INBOX_DETAIL_MAX_HEIGHT = 760;
export const INBOX_VIEWPORT_GUTTER = 32;
export const INBOX_FIXED_HEIGHT = 800;
export const INBOX_SCROLL_GUTTER = 16;

export const SAMPLE_LABELS: Record<string, string> = {
  bug: 'Bug',
  question: 'Question',
  lead: 'Lead',
  praise: 'Praise',
};
export const SAMPLE_LABEL_OPTIONS: LabelOption[] = [
  { id: 'bug', parent: 'bug', name: 'Bug' },
  { id: 'question', parent: 'question', name: 'Question' },
  { id: 'lead', parent: 'lead', name: 'Lead' },
  { id: 'praise', parent: 'praise', name: 'Praise' },
];
export const SAMPLE_SOURCE_OPTIONS: FilterOption[] = [
  { value: 'any', name: 'Any source' },
  { value: 'x', name: 'X' },
  { value: 'reddit', name: 'Reddit' },
  { value: 'github', name: 'GitHub' },
  { value: 'bluesky', name: 'Bluesky' },
  { value: 'hn', name: 'Hacker News' },
];
export const SAMPLE_RELEVANCE_OPTIONS: FilterOption[] = [
  { value: '0', name: 'Any relevance' },
  { value: '80', name: '80 and above' },
  { value: '90', name: '90 and above' },
];
export const SAMPLE_STATUSES = ['open', 'handled', 'dismissed', 'all'];
export const SAMPLE_NAV_ITEMS: readonly (readonly [string, UiIconName])[] = [
  ['Mentions', 'list'],
  ['Briefs', 'file-text'],
  ['Budget', 'gauge'],
  ['Suggestions', 'tray'],
  ['Settings', 'gear-six'],
];
export const SAMPLE_MENTIONS: FeedMention[] = [
  {
    id: '1',
    sourceType: 'reddit',
    url: '#sample-original',
    author: 'Ada O.',
    text: 'We’re moving our subscriptions off spreadsheets. Does Zuripay support recurring payments for a small team, or should we build that ourselves?',
    age: '12 min',
    relevance: 96,
    label: 'question',
    parentLabel: 'question',
    sentiment: 'neutral',
    summary: 'A useful question from a potential customer.',
    state: 'open',
    matchedKeywords: ['Zuripay', 'payments'],
    copies: [],
  },
  {
    id: '2',
    sourceType: 'github',
    url: '#sample-original',
    author: 'Tomi B.',
    text: 'I can reproduce this in the sandbox: the first retry arrives, but the next one never does. I’ve included a minimal example in the issue.',
    age: '28 min',
    relevance: 94,
    label: 'bug',
    parentLabel: 'bug',
    sentiment: 'negative',
    summary: 'A reproducible issue needs a closer look.',
    state: 'open',
    matchedKeywords: [],
    copies: [],
  },
  {
    id: '3',
    sourceType: 'x',
    url: '#sample-original',
    author: 'Sam K.',
    text: 'Building a small marketplace and looking for payment tools that work well in Nigeria. Clear docs and a straightforward sandbox would be a huge plus.',
    age: '43 min',
    relevance: 91,
    label: 'lead',
    parentLabel: 'lead',
    sentiment: 'neutral',
    summary: 'A conversation your product may be relevant to.',
    state: 'open',
    matchedKeywords: [],
    copies: [],
  },
  {
    id: '4',
    sourceType: 'bluesky',
    url: '#sample-original',
    author: 'Chidi E.',
    text: 'Being able to see where a payment is in the process is such a relief. The new Zuripay status page saves us a lot of back and forth.',
    age: '1 hour',
    relevance: 88,
    label: 'praise',
    parentLabel: 'praise',
    sentiment: 'positive',
    summary: 'A small product improvement is getting noticed.',
    state: 'open',
    matchedKeywords: ['Zuripay'],
    copies: [],
  },
  {
    id: '5',
    sourceType: 'hn',
    url: '#sample-original',
    author: 'Jess R.',
    text: 'Curious how smaller teams reconcile payments across providers without spending Friday afternoon in a spreadsheet.',
    age: '2 hours',
    relevance: 85,
    label: 'question',
    parentLabel: 'question',
    sentiment: 'neutral',
    summary: 'An adjacent workflow worth understanding.',
    state: 'open',
    matchedKeywords: ['payments'],
    copies: [],
  },
  {
    id: '6',
    sourceType: 'reddit',
    url: '#sample-original',
    author: 'Nneka A.',
    text: 'Trying the sample checkout in the Zuripay sandbox. Payment goes through, but the confirmation screen keeps loading until I refresh.',
    age: '3 hours',
    relevance: 83,
    label: 'bug',
    parentLabel: 'bug',
    sentiment: 'negative',
    summary: 'A test environment issue may slow new users down.',
    state: 'open',
    matchedKeywords: ['Zuripay'],
    copies: [],
  },
];
