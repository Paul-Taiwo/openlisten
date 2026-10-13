export const BLOCK_TAGS = new Set([
  'p',
  'br',
  'div',
  'li',
  'pre',
  'blockquote',
]);
export const REGEX_SPECIALS = /[.*+?^${}()|[\]\\]/g;
export const FEED_ROOTS = new Set(['rss', 'feed', 'rdf:RDF']);
export const FEED_ITEM_TAGS = new Set(['item', 'entry']);
export const LOBSTERS_BASE_URL = 'https://lobste.rs';
export const LOBSTERS_COMMENT_AUTHOR = /\(([^()]+)\)$/;
export const GITHUB_API_VERSION = '2022-11-28';
export const GITHUB_DISCUSSIONS_QUERY = `query Mentions($query: String!, $first: Int!, $after: String) {
  search(query: $query, type: DISCUSSION, first: $first, after: $after) {
    discussionCount
    nodes { ... on Discussion { id url title bodyText createdAt author { login } } }
    pageInfo { hasNextPage endCursor }
  }
}`;
export const BLUESKY_SERVICE_PROXY = 'did:web:api.bsky.app#bsky_appview';
export const REDDIT_MAX_LISTING_RESULTS = 1000;
