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

First polls start at the injected current time minus the lookback. Later polls
start at the cursor, the newest creation timestamp in Unix seconds. Searches use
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
