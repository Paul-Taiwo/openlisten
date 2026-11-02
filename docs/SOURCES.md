# Data sources

This page lists each source's access method, cost, terms and v1 status. Facts were checked on 13 Oct 2026 unless noted. Where a number wasn't re-verified, the table links to the provider's docs instead. Check quotas again before you build on a source.

Every self-hoster uses their own credentials. Openlisten never resells data.

| Source         | Access                                                                                                                                                                                                           | Cost                                                                                                                                                                                             | Terms / constraints                                                                                                                                                     | v1 status                                 |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- |
| X              | Official API v2 recent search `GET /2/tweets/search/recent`, user's own bearer token ([pricing](https://docs.x.com/x-api/getting-started/pricing), [search](https://docs.x.com/x-api/posts/search/introduction)) | Pay per use: $0.005 per post read, $0.010 per user read. Same post charged once per UTC day (soft guarantee). 500 matching posts a day is about $75 a month                                      | User's key only. Our spend cap plus X console spending limit. Unofficial scrapers violate X ToS and are banned from this repo                                           | **Core, on by default (needs key)**       |
| Hacker News    | Algolia API, no key ([docs](https://hn.algolia.com/api)), `search_by_date?query=...&tags=(story,comment)`                                                                                                        | Free                                                                                                                                                                                             | Public, poll politely                                                                                                                                                   | **Yes, default**                          |
| GitHub         | REST for issues, GraphQL for discussions ([REST](https://docs.github.com/en/rest/search/search), [GraphQL](https://docs.github.com/en/graphql/guides/using-the-graphql-api-for-discussions)), user's token       | Free                                                                                                                                                                                             | Search is rate limited (about 30 requests per minute with a token per GitHub docs). Respect headers, back off                                                           | **Yes**                                   |
| Bluesky        | AT Protocol `app.bsky.feed.searchPosts` ([docs](https://docs.bsky.app/docs/api/app-bsky-feed-search-posts)), app password                                                                                        | Free                                                                                                                                                                                             | Open protocol, respect rate limits                                                                                                                                      | **Yes**                                   |
| RSS/Atom       | Any feed (blogs, changelogs, Substack)                                                                                                                                                                           | Free                                                                                                                                                                                             | None                                                                                                                                                                    | **Yes**                                   |
| Lobsters       | Public JSON (append `.json`)                                                                                                                                                                                     | Free                                                                                                                                                                                             | Small site, poll gently                                                                                                                                                 | **Yes**                                   |
| Reddit         | Official API, user's own OAuth app                                                                                                                                                                               | Free for personal, non-commercial use; commercial use needs a contract ([Reddit help](https://support.reddithelp.com/hc/en-us/articles/14945211791892-Developer-Platform-Accessing-Reddit-Data)) | Third-party reports say new API access may close 31 Oct 2026 ([lurkapi](https://lurkapi.com/blog/reddit-api-pricing), unconfirmed). No scraper. v1 must work without it | **Yes, optional, BYO**                    |
| Dev.to         | Forem API ([docs](https://developers.forem.com/api))                                                                                                                                                             | Free                                                                                                                                                                                             | Tag based, no comment full-text search                                                                                                                                  | v1.1                                      |
| Stack Overflow | Stack Exchange API ([docs](https://api.stackexchange.com/docs)), free app key                                                                                                                                    | Free, daily quota per key                                                                                                                                                                        | CC BY-SA, keep attribution links                                                                                                                                        | v1.1                                      |
| Mastodon       | Per-instance search and hashtag timelines                                                                                                                                                                        | Free                                                                                                                                                                                             | Full-text search varies by instance                                                                                                                                     | v1.1                                      |
| YouTube        | Data API v3 ([quota docs](https://developers.google.com/youtube/v3/determine_quota_cost))                                                                                                                        | Free quota, search is expensive in units                                                                                                                                                         | Few channels only                                                                                                                                                       | Later                                     |
| LinkedIn       | No public post search API                                                                                                                                                                                        | n/a                                                                                                                                                                                              | Scraping breaks its User Agreement                                                                                                                                      | **No** (maybe "paste a URL" import later) |

## X notes

- New accounts may get free credit when they save a card. Promotions change, so check X's current offers.
- Full archive search (`/2/tweets/search/all`) is available on pay per use. v1 uses recent search only. Archive backfill is planned as an optional button that shows a cost estimate first.
- Pidgin posts are often tagged `lang:en` or undetermined, so the Nigeria pack drops the `lang` filter.
- X can change prices at any time, so prices live in config.

## X adapter and previews

The adapter uses only official recent search with the user's bearer token.
Keywords are literal quoted terms or `@handles`, joined with OR. Negative
keywords, retweets and the configured own author are excluded. Quotes, backslashes and
newlines in keywords are rejected instead of being interpreted as operators.
Active packs can add language codes, and any `lang_filter: none` removes all
language restrictions. Queries are limited to 512 characters. Author names come
from `expansions=author_id`, with no user lookup.

Each page reserves `max_results * X_PRICE_PER_POST_READ` before sending a paid
request and settles the returned post count. The first poll uses
`X_INITIAL_LOOKBACK_HOURS` (default 24, clamped within recent search's seven-day
window). All pages retain their original `since_id` or `start_time`. On success,
the maximum returned ID becomes the next cursor. If a later request is refused
or fails, already paid mentions are returned with a JSON gap cursor containing
`sinceId`, `newestId`, `untilId`, and the original `startTime`. The caller must
persist this opaque cursor with the returned mentions. The next poll excludes
already fetched IDs, finishes the gap, then checks for new posts from `newestId`.
A failure before any progress is made propagates. Ambiguously billed requests
may need retrying, but successfully returned pages are retained.
Timeouts, malformed success bodies and ambiguous error bodies conservatively
record the reserved worst case. Readable HTTP errors without posts release the
reservation, and so does a network policy refusal proven to have sent nothing.
Partial success responses with readable posts and unavailable
expanded authors settle the actual post count and retain those mentions with a
null author. Request errors retain their original cause for diagnosis. Spend
uses an optional stable `queryKey`, otherwise the query text itself, so the
budget page can show which query spent what.

`createXAdapter({cache, now})` takes a required clock callback and accepts a
Redis-compatible preview cache. `preview()`
runs one small paid sample, reserves its cost, and caches the estimate with
`X_PREVIEW_CACHE_TTL_SECONDS`. Cache keys include the project, credential hash,
query and settings. Redis NX locks prevent concurrent duplicate paid samples;
another process with the same preview in progress receives a retryable error.
Estimates scale the sample's post cost to the current UTC calendar month's
minutes. A sample with another page is explicitly a lower bound. Each estimate
includes `sampledAt`, the time its sample ran. A cache hit returns the original
time, and a cached value without it is treated as a miss. `xPreviewKey(input)`
is the shared cache key and fingerprint rule. This is an
estimate of matching post volume, not a promise of future X billing or unique
reads. Samples stay within the seven-day recent-search window.

Per-query source config includes `ownHandle`, `surgeMode`, and interval settings;
`xPollIntervalMinutes()` exposes the normal or surge interval to the scheduler.
X defaults and prices come from the layered settings (code defaults, Admin
settings, then workspace settings), not from `.env`. Missing
credentials disable X when selecting sources; the adapter itself requires a
credential and BudgetGuard. Tests use synthetic fixtures and make no live calls.

## Reddit adapter

Reddit is optional and requires the self-hoster's approved OAuth script app,
account credentials and identifying user-agent. Missing any required field
leaves it disabled. The adapter uses official password-grant authentication and
OAuth search, reuses expiring tokens, retries one rejected token, and observes
rate-limit reset and Retry-After headers with configured wait and retry limits.
See [Reddit OAuth](https://github.com/reddit-archive/reddit/wiki/OAuth2) and
[API reference](https://www.reddit.com/dev/api/#GET_search).

Only public submissions are searched; titles and selftext are filtered locally
by keywords and negatives. Discussion URLs stay on `https://www.reddit.com`.
First-poll lookback and subsequent overlap are configurable. At the 1000-result
listing boundary, collected mentions are kept and the cursor advances with a
warning naming the keywords and oldest fetched timestamp. Older matches may be
lost, but this avoids stalling forever on an unrecoverable search window. Late
indexing beyond the overlap remains a limitation. The core app works without
Reddit access. Credential and polling settings are listed in
[packages/sources/README.md](../packages/sources/README.md). Tests use
synthetic fixtures and make no live calls.
