# Source adapters

`SourceAdapter` accepts validated config, an opaque cursor, keywords, negative
keywords, region packs, and an optional budget. Pack and budget types are generic.
Import `RawMention` and its schema directly from `@openlisten/core`. Adapters return
`sourceType` and a nullable author; the worker adds project/source IDs and content
hashes, filters negative keywords and deduplicates persisted mentions.

`createHackerNewsAdapter(fetcher?, now?)` uses Algolia `search_by_date` separately
for each nonempty distinct keyword, with `tags=(story,comment)`. Stories and
comments use HN discussion permalinks. Titles are plain text and are only trimmed.
Story/comment HTML tags are removed and entities decoded with htmlparser2; all
content remains untrusted plain text.

Config is supplied from `loadConfig()` and validated once with `hnConfigSchema`:

| Central config              | Adapter field          | Default |
| --------------------------- | ---------------------- | ------- |
| `HN_HITS_PER_PAGE`          | `hitsPerPage`          | 100     |
| `HN_REQUEST_TIMEOUT_MS`     | `timeoutMs`            | 10000   |
| `HN_INITIAL_LOOKBACK_HOURS` | `initialLookbackHours` | 24      |
| `SEARCH_OVERLAP_MINUTES`    | `overlapMinutes`       | 15      |

First polls start at the injected current time minus the lookback. Later polls
start `overlapMinutes` before the cursor, the newest creation timestamp in Unix seconds. Searches use
an inclusive lower bound and page backwards with an inclusive upper bound at the
oldest hit of the previous response. They stop when fewer than the requested
number of hits are returned. Lifetime hit counts and page offsets are unused, so
windows larger than Algolia's 1000-result cap can be drained.

Boundary seconds are replayed and deduplicated by ID. If a full response cannot
move the timestamp boundary, the request size doubles up to Algolia's maximum.
A second filling even that maximum fails explicitly without advancing the cursor;
otherwise posts would be silently lost. Persist all returned mentions before the
cursor. Empty results preserve the cursor. HTTP and validation failures return no
partial progress. Late indexing of older posts remains a limitation.

`hn-recorded.json` was captured from the public Algolia API on 2026-10-13 with
query `openlisten`, tags `(story,comment)`, and `hitsPerPage=2`. Other fixtures
are synthetic. Tests inject fetch and the clock and never call the live API.

## RSS and Atom

`createRssAdapter(fetcher?, now?)` reads one feed per source; the feed URL lives
in the source's `url` config. `RSS_REQUEST_TIMEOUT_MS` (default 10000) maps to
`timeoutMs`. RSS 2.0, RSS 1.0 and Atom are read with htmlparser2's DOM helpers.
Descriptions and content are HTML and are converted to plain text; titles are
kept as-is. Authors come from Atom `author/name`, `dc:creator` or `author`.

Feeds cannot be searched, so the adapter returns only items whose title or
body contains a keyword (case-insensitive, whole words, see `keywordMatcher`).
Items need a link that parses as a URL; the link is also the external ID, so
the same post in two feeds is stored once. The cursor is the newest item date
as an ISO string; items at the cursor are replayed and deduplicated on insert.
Items without a date are always returned and dated at fetch time.

## Lobsters

`createLobstersAdapter(fetcher?)` reads stories from `newest.json`, paging back
through `newest/page/N.json` until it passes the stories cursor. The first poll
reads only the first page. Comments come from `comments.rss`, which holds only
the latest 20; a burst of more than 20 comments between polls loses some.
Lobsters has no JSON search and no JSON comments feed.

Stories match keywords on title, description and link; comments on their own
text. External IDs are `s/<id>` for stories and `c/<id>` for comments. The
cursor is JSON with separate `stories` and `comments` ISO timestamps.
`LOBSTERS_REQUEST_TIMEOUT_MS` (default 10000) maps to `timeoutMs`.

Recorded fixtures: `atom-recorded.xml` (Node.js releases, entry content cut
short), `lobsters-newest-recorded.json` and `lobsters-comments-recorded.rss`,
captured from public endpoints on 2026-10-13 and trimmed. Tests never call
live endpoints.
