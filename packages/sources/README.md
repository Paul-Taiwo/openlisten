# Source adapters

A source adapter fetches new posts from one source. `SourceAdapter` accepts
validated config, an opaque cursor, keywords, negative keywords, region packs
and an optional budget. Pack and budget types are generic. Import `RawMention`
and its schema directly from `@openlisten/core`. Adapters return `sourceType`
and a nullable author. The worker adds project and source IDs and content
hashes, filters negative keywords and deduplicates persisted mentions.

## Hacker News

`createHackerNewsAdapter(fetcher?, now?)` uses Algolia `search_by_date` separately
for each nonempty distinct keyword, with `tags=(story,comment)`. Stories and
comments use HN discussion permalinks. Titles are plain text and are only trimmed.
Story and comment HTML tags are removed and entities decoded with htmlparser2.
All content remains untrusted plain text.

Config is supplied from `loadConfig()` and validated once with `hnConfigSchema`:

| Central config              | Adapter field          | Default |
| --------------------------- | ---------------------- | ------- |
| `HN_HITS_PER_PAGE`          | `hitsPerPage`          | 100     |
| `HN_REQUEST_TIMEOUT_MS`     | `timeoutMs`            | 10000   |
| `HN_INITIAL_LOOKBACK_HOURS` | `initialLookbackHours` | 24      |
| `SEARCH_OVERLAP_MINUTES`    | `overlapMinutes`       | 15      |

First polls start at the injected current time minus the lookback. Later polls
start `overlapMinutes` before the cursor, the newest creation timestamp in Unix
seconds. Searches use
an inclusive lower bound and page backwards with an inclusive upper bound at the
oldest hit of the previous response. They stop when fewer than the requested
number of hits are returned. Lifetime hit counts and page offsets are unused, so
windows larger than Algolia's 1000-result cap can be drained.

Boundary seconds are replayed and deduplicated by ID. If a full response cannot
move the timestamp boundary, the request size doubles up to Algolia's maximum.
A second filling even that maximum fails explicitly without advancing the
cursor, because otherwise posts would be silently lost. Persist all returned
mentions before the cursor. Empty results preserve the cursor. HTTP and validation failures return no
partial progress. Late indexing of older posts remains a limitation.

`hn-recorded.json` was captured from the public Algolia API on 2026-10-13 with
query `openlisten`, tags `(story,comment)`, and `hitsPerPage=2`. Other fixtures
are synthetic. Tests inject fetch and the clock and never call the live API.

## RSS and Atom

`createRssAdapter(fetcher?, now?)` reads one feed per source. The feed URL lives
in the source's `url` config. `RSS_REQUEST_TIMEOUT_MS` (default 10000) maps to
`timeoutMs`. RSS 2.0, RSS 1.0 and Atom are read with htmlparser2's DOM helpers.
Descriptions and content are HTML and are converted to plain text. Titles are
kept as they are. Authors come from Atom `author/name`, `dc:creator` or `author`.

Feeds cannot be searched, so the adapter returns only items whose title or
body contains a keyword: case-insensitive and whole words, as `keywordMatcher`
does. Items need a link that parses as a URL. The link is also the external ID,
so the same post in two feeds is stored once. The cursor is the newest item date
as an ISO string. Items at the cursor are replayed and deduplicated on insert.
Items without a date are always returned and dated at fetch time.

## Lobsters

`createLobstersAdapter(fetcher?)` reads stories from `newest.json`, paging back
through `newest/page/N.json` until it passes the stories cursor. The first poll
reads only the first page. Comments come from `comments.rss`, which holds only
the latest 20, so a burst of more than 20 comments between polls loses some.
Lobsters has no JSON search and no JSON comments feed.

Stories match keywords on title, description and link. Comments match on their
own text. External IDs are `s/<id>` for stories and `c/<id>` for comments. The
cursor is JSON with separate `stories` and `comments` ISO timestamps.
`LOBSTERS_REQUEST_TIMEOUT_MS` (default 10000) maps to `timeoutMs`.

Recorded fixtures: `atom-recorded.xml` (Node.js releases, entry content cut
short), `lobsters-newest-recorded.json` and `lobsters-comments-recorded.rss`,
captured from public endpoints on 2026-10-13 and trimmed. Tests never call
live endpoints.

## GitHub and Bluesky

`createGitHubAdapter(fetcher?, now?, wait?)` searches public issue and
discussion titles and bodies separately for each distinct keyword. Issues use
REST search, and discussions use GraphQL search. Pull requests and comments are excluded. Native
Markdown is kept for issue bodies, and discussions use GitHub's `bodyText`. Authors
may be null. GitHub web URLs are validated as HTTPS. Bluesky `at://` identifiers are used
only as external IDs, never as mention web URLs. GitHub external IDs have
`issue:` or `discussion:` prefixes to avoid overlap.

GitHub's cursor is the newest returned creation timestamp, inclusive on replay.
The first poll defaults to a 24-hour lookback. A fixed poll-end bound prevents new
posts shifting the current window. Searches over the 1000-result cap are split
into smaller time ranges before paging. A saturated second fails explicitly
without advancing the cursor. Incomplete or failed searches never return partial
progress. Every later poll replays `SEARCH_OVERLAP_MINUTES` (default 15) before
the watermark, returning late-indexed records for database deduplication without
moving its cursor backwards. Indexing later than that overlap remains a limitation.

GitHub requests run sequentially. `Retry-After` (seconds or HTTP date) and primary
rate-limit reset headers take precedence. Secondary limits without headers use
configurable exponential backoff of at least one minute. Success responses with no
rate budget pause the next request too. HTTP-200 GraphQL rate errors are retried.
Retry count and maximum wait are bounded; waits beyond the configured maximum
fail for the worker to reschedule. The injected clock and sleep make tests immediate.

`createBlueskyAdapter(fetcher?, now?)` authenticates with an app password on the
configured HTTPS PDS and proxies search to the Bluesky AppView. Session promises
are cached in memory by service, account and credentials for the adapter's
lifetime. An expired access token triggers one refresh with `refreshJwt`. Login
is repeated only if the refresh fails. Concurrent polls share login and token rotation. Failed recovery
evicts the cached promise and keeps both the refresh and login errors. Search uses latest
order, a fixed `until` snapshot, and opaque per-keyword cursors. Full terminal pages
are subdivided by time to drain detectable truncation. Repeated cursors and
saturated millisecond windows fail explicitly without partial progress. The API's
approximate hit count is not treated as an exact total. Search completeness is
still limited by provider indexing and the search API's visibility.

Bluesky's persisted watermark is the maximum of its prior cursor and successful
poll-end snapshot. Subsequent searches replay the configured overlap. Search
filters use server `sortAt`, which is not exposed as `record.createdAt` or
`indexedAt`. The raw mention keeps `record.createdAt`, so a user-authored future
date cannot poison polling. Stable links and external IDs use the post URI and
author DID. Empty or textless posts are skipped. Empty polls preserve the cursor.

Both sources stay off without their credentials and skip empty keyword lists.
Credentials are sent only in authorization headers or the Bluesky login body;
errors never echo provider error bodies. Credential-bearing service URLs and
redirects are rejected. API and platform bounds are named constants. No tests call
live APIs; fixtures are synthetic API-shaped responses.

Map `loadConfig()` settings to validated adapter config before fetching.
"Not used" means the source has no such setting:

| Adapter field            | GitHub setting                              | Bluesky setting                                      |
| ------------------------ | ------------------------------------------- | ---------------------------------------------------- |
| `token`                  | `GITHUB_TOKEN` (optional)                   | Not used                                             |
| `handle` / `appPassword` | Not used                                    | `BLUESKY_HANDLE` / `BLUESKY_APP_PASSWORD` (optional) |
| `serviceUrl`             | Not used                                    | `BLUESKY_SERVICE_URL` (default https://bsky.social)  |
| `pageSize`               | `GITHUB_PAGE_SIZE` (100)                    | `BLUESKY_PAGE_SIZE` (100)                            |
| `timeoutMs`              | `GITHUB_REQUEST_TIMEOUT_MS` (10000)         | `BLUESKY_REQUEST_TIMEOUT_MS` (10000)                 |
| `initialLookbackHours`   | `GITHUB_INITIAL_LOOKBACK_HOURS` (24)        | `BLUESKY_INITIAL_LOOKBACK_HOURS` (24)                |
| `overlapMinutes`         | `SEARCH_OVERLAP_MINUTES` (15)               | `SEARCH_OVERLAP_MINUTES` (15)                        |
| `retryAttempts`          | `GITHUB_RETRY_ATTEMPTS` (2)                 | Not used                                             |
| `backoffMs`              | `GITHUB_BACKOFF_MS` (60000 minimum/default) | Not used                                             |
| `maxBackoffMs`           | `GITHUB_MAX_BACKOFF_MS` (300000)            | Not used                                             |

## Reddit (optional)

`createRedditAdapter({fetch?, now?, wait?})` searches public posts using the
user's approved OAuth script app. `redditConfigFromEnv(loadConfig())` maps the
central settings; `redditConfigSchema` validates per-source overrides. If the client ID, secret,
username, password or user-agent is missing, the adapter sends no requests and
keeps the cursor. It reads no comments and uses no scraping or third-party data
services.

| Adapter field               | Central setting                             | Default |
| --------------------------- | ------------------------------------------- | ------- |
| `clientId` / `clientSecret` | `REDDIT_CLIENT_ID` / `REDDIT_CLIENT_SECRET` | absent  |
| `username` / `password`     | `REDDIT_USERNAME` / `REDDIT_PASSWORD`       | absent  |
| `userAgent`                 | `REDDIT_USER_AGENT`                         | absent  |
| `pageSize`                  | `REDDIT_PAGE_SIZE`                          | 100     |
| `timeoutMs`                 | `REDDIT_REQUEST_TIMEOUT_MS`                 | 10000   |
| `initialLookbackHours`      | `REDDIT_INITIAL_LOOKBACK_HOURS`             | 24      |
| `overlapMinutes`            | `SEARCH_OVERLAP_MINUTES`                    | 15      |
| `maxWaitMs`                 | `REDDIT_MAX_WAIT_MS`                        | 60000   |
| `retryAttempts`             | `REDDIT_RETRY_ATTEMPTS`                     | 2       |

OAuth password-grant tokens are shared within the adapter closure until their
reported expiry, keyed by a credential hash. A 401 renews once. Requests are
serialized per credential, honor remaining and reset rate headers and 429
Retry-After (seconds or HTTP date), and fail if a wait exceeds `maxWaitMs`.
Redirects are rejected, credentials stay in headers and auth bodies, and errors
omit API bodies.

Search OR-joins quoted literal terms (512 characters maximum), sorts newest
first, and follows `after` fullnames. Titles and Markdown selftext are kept as
plain untrusted text. Local whole-word matching of keywords and negatives
filters results. The worker repeats this filter before saving, so the adapter is also safe to use independently.
Mention URLs use validated HTTPS Reddit discussion permalinks, never external
linked URLs. Deleted authors become null.

The cursor is a Unix-seconds completed-poll snapshot. First polls scan the
configured lookback, and later polls replay the overlap. A fixed end snapshot
excludes posts arriving during pagination. Empty polls advance monotonically.
Persist mentions before the cursor. HTTP and schema failures and repeated pagination
fail without advancing. At 1000 results without reaching the lower time bound,
the adapter returns collected mentions, advances the cursor and warns with the
keywords and oldest timestamp fetched. Older matches in that window may be
lost, because Reddit search can't recover that gap by time. Narrow keywords or poll
more often to reduce saturation. Reddit's search
index may omit content or index it after the overlap expires. Fixtures are
synthetic, and tests never authenticate with or call Reddit.
