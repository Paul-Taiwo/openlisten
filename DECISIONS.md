# Decisions

## 2026-10-13: T1 scaffold

- **ESLint:** hand-rolled flat config on typescript-eslint `strictTypeChecked` and `stylisticTypeChecked`, with Google and Airbnb rules added by hand. gts was rejected.
- **Internal packages:** apps consume them as TypeScript source (`exports` points at `src/index.ts`). There is no per-package build. Next compiles them through `transpilePackages`, and the worker runs them through tsx. Runtime speed is the same as prebuilt code. If worker boot time matters, bundle the worker for the Docker image in T12.
- **Pinned versions:** TypeScript 6.0 and ESLint 9. typescript-eslint does not support TypeScript 7 yet, and eslint-plugin-react does not support ESLint 10 yet. Lift the pins when they do.
- **`next-env.d.ts` is gitignored.** Next regenerates it on every build, and typecheck passes without it.
- **Postgres and Redis host ports are configurable.** Compose publishes `${POSTGRES_PORT:-5432}` and `${REDIS_PORT:-6379}`. Set them in `.env` when a local Postgres or Redis already uses the default port, and point `DATABASE_URL` and `REDIS_URL` at the same ports.
- **Prettier formats every file, docs and packs included.** Markdown tables in docs/ are padded by Prettier. Do not hand-align them.
- **Compose binds Postgres and Redis to `127.0.0.1`.** Only the host machine can reach them, not the local network. CI uses its own service containers and is not affected. T12 may drop the published ports once the app and worker join the compose network.

## 2026-10-13: T2 schema

- **Mention uniqueness is `(project_id, source_type, external_id)`.** `mentions` stores the source type (`x`, `hn`) and a nullable `source_id` link to the source row. One post matched by two queries is stored once per project. Rejected: `(source_id, external_id)`, which stores cross-query duplicates, and `(source_type, external_id)`, which stops two projects keeping the same post.
- **Full text search uses the `simple` config.** It does not stem, so English, Pidgin and other languages behave the same. Rejected: `english`, which mangles Pidgin and drops stop words such as "no".
- **Database tests use a throwaway database per run.** Tests create `openlisten_test_<random>` on the server in `DATABASE_URL`, migrate it and drop it. Rejected: a fixed `TEST_DATABASE_URL`, and Testcontainers.
- **Worker and web both fail fast on missing `DATABASE_URL` or `REDIS_URL`.** The web app checks in Next's `instrumentation.ts`. Errors name the variable, never its value.
- **IDs are UUIDs.** Label, sentiment and other open sets are `text`, not Postgres enums, because packs add labels as data.
- **Migrations run in the worker at boot, under a Postgres advisory lock.** `pnpm db:migrate` runs them by hand.
- **Configuration lives in `packages/core/src/config/loadConfig.ts`** (moved from `config.ts` in the file-layout refactor). `loadConfig()` is the only code that reads `process.env`. New settings are added to `configSchema` in `packages/core/src/schemas.ts`.
- **Shared zod schemas live in `packages/core/src/schemas.ts`.** That covers shapes used across packages: `RawMention`, and later pack.yaml and LLM output. Since the file-layout refactor, every zod schema, adapter API-response schemas included, lives in its package's root `schemas.ts`, and a source is one folder. The Drizzle tables stay in `packages/core/src/db/schema.ts`.
- **Relative imports use `.ts` extensions** (`from './config.ts'`), with `allowImportingTsExtensions`. Turbopack cannot resolve `.js` specifiers to `.ts` files, while Next, tsx and Vitest all accept `.ts`, and so does Node's built-in TypeScript support. Rejected: extensionless imports, and keeping `.js` while switching Next to webpack.
- **Core has three entry points:** `@openlisten/core` (everything), `@openlisten/core/config` (config only, used by the web app so Postgres, BullMQ and the migrator stay out of the web bundle) and `@openlisten/core/testing` (throwaway test databases).
- **The web app exits on bad config.** Next catches errors thrown in `register()` and keeps serving, so `instrumentation.ts` logs the message and calls `process.exit(1)`.

## 2026-10-13: T3 Hacker News adapter

- **Raw mentions use core's shared schema.** `RawMention` uses `sourceType` and a nullable author, matching the database. Consumers import shared types from core; sources exports its adapter contracts. Plain-text titles are only trimmed; HTML is stripped and entities decoded in story/comment bodies before classification or content hashing.
- **HN pages backwards by time, with a first-poll lookback.** First polls start at now minus `HN_INITIAL_LOOKBACK_HOURS` (24 by default). Subsequent polls use the newest creation timestamp as an inclusive lower bound; each full response sets the next inclusive upper bound to its oldest timestamp. This avoids lifetime result caps while replaying equal-time posts safely. Rejected: keep the large-result error, which stalls popular keywords forever; and keep the newest 1000 and silently drop the rest.
- **Saturated timestamp boundaries expand the request.** A full response at the same upper bound doubles the request size up to the API maximum. If that single second still fills the maximum, fail explicitly without advancing the cursor. There is no page-offset fallback and no silent loss of tied posts. HTTP/schema failures also return no partial progress. Late indexing of older posts remains a documented limitation.
- **HN settings are centralized.** Page size, request timeout and initial lookback are read only through `loadConfig()`. API/platform bounds are named shared constants. Adapters receive explicit validated config and use injected fetch and clocks in tests. Recorded API responses are captured outside test execution.

## 2026-10-13: T4 RSS and Lobsters adapters

- **Lobsters reads stories and comments.** Stories come from `newest.json`, paged back to the cursor. Comments come from `comments.rss`, which only holds the latest 20, so a burst of more than 20 comments between polls loses some. Lobsters has no JSON search and no JSON comments feed. Rejected: stories only.
- **Sources without search match keywords in the adapter.** RSS and Lobsters return only items whose text contains a keyword, case-insensitive and on word boundaries, so every adapter returns "mentions matching your keywords". Negative keywords stay in the worker prefilter. Rejected: RSS returning every item, and the worker filtering everything.
- **RSS feed URLs must be `http` or `https`.** Feed URLs are set only by the admin, so private and internal addresses are allowed: a self-hoster may watch an internal changelog. Blocking private IP ranges is left open until feed URLs can come from anyone other than the admin.
- **Mention links must be `http` or `https`.** `rawMentionSchema.url` enforces it, and the feed reader checks item links against that same rule. Third-party content can carry `javascript:` or `data:` links that would run as script when the UI, Slack or email renders them. T6 must parse every adapter result with `rawMentionSchema` before inserting.
- **Search polls overlap the previous poll.** HN, GitHub and Bluesky search from `cursor - SEARCH_OVERLAP_MINUTES` (default 15), because search indexes are not instant and a post created before the cursor can appear after the poll. The database drops the repeats, and the cursor never moves backwards. Rejected: overlap for the new adapters only, and documenting the gap.
- **Bluesky reuses its session in memory.** `createSession` is limited to 300 a day per account. The adapter keeps its session for the worker's lifetime and refreshes it, logging in again only when refresh fails. Rejected: storing sessions in Redis, and logging in every poll.

## 2026-10-13: T4 GitHub and Bluesky adapters

- **GitHub discussions use GraphQL.** REST search serves issues, not discussions. Both search only public title/body content; issues exclude pull requests. IDs carry an issue/discussion prefix. Oversized results are partitioned by creation time instead of silently truncating at 1000; a saturated second fails explicitly.
- **GitHub backoff follows provider timing.** Retry-After and primary reset headers take priority, including pauses after exhausted successful requests and HTTP-200 GraphQL rate errors. Secondary throttling without timing uses exponential backoff of at least one minute. Retries and waits are bounded; longer limits defer to the worker's next poll.
- **Bluesky uses a poll snapshot watermark.** Search filters use unexposed server sortAt, so neither user-authored createdAt nor indexedAt is a safe substitute. A fully searched since/until window advances to its fixed until snapshot when mentions exist. Empty polls preserve their watermark; raw mentions preserve record.createdAt. Future post dates cannot move the cursor into the future. Full terminal pages split by time, and opaque-cursor stalls fail explicitly.
- **Credentials are optional and scoped to requests.** Missing GitHub token or either Bluesky credential disables that source. The Bluesky service is a credential-free HTTPS origin; redirects are rejected. No provider error bodies are echoed. All new defaults are centralized in loadConfig and documented in .env.example and the sources README.

## 2026-10-13: T5 budget guard

- **Paid requests reserve, then settle.** `budget.reserve(worstCase)` holds the worst case in Redis with an atomic check-and-add, so parallel polls cannot overshoot the cap. `settle(actual, queryKey)` records real spend in Postgres per query and returns the unused part; `release()` returns all of it when a request fails. Spending up to exactly the cap is allowed.
- **Redis counters hold whole micro-dollars**, not floats, so boundary checks are exact. The docs previously said `INCRBYFLOAT`.
- **The cap comes from config** (`X_MONTHLY_CAP_USD`, `LLM_MONTHLY_BUDGET_USD`) and is written to the month's `budgets` row on each reservation, so changing the env takes effect. A per-project cap set in the UI can replace this in T11.
- **The warning threshold is config** (`BUDGET_WARNING_PERCENT`, default 80), per AGENTS.md. `settle` reports `warning` and `exhausted`; sending the Slack or email warning belongs to T8.
- **Months are UTC**, matching X's UTC-day billing. `getSpend` projects month-end spend linearly from the elapsed share of the month.
- **Uncertain billing counts the worst case (Paul's call).** When a paid request may have been billed but the result is unknown (timeout, unreadable success response), the adapter settles the full reserved amount. Clear errors that return no posts release the reservation. Spend may be overstated, but the cap is never crossed. Rejected: releasing on every failure.
- **Counters only ever rise to Postgres's total.** The boot rebuild and the lazy refill raise a lower counter to the recorded spend but never lower one, because a lower value would discard reservations still in flight. A worker that crashes mid-request leaves its reservation held until the month ends, at most one request's worst case. Negative or non-finite amounts are refused before anything is written.
- **Budget amounts are whole micro-dollars, rounded up.** Every charge is converted once (after trimming float noise at nano-dollar precision), any positive charge counts as at least one micro-dollar, and the same integer goes to Redis and Postgres, so they cannot drift. Caps round straight down. `settle` refuses an actual cost above the reservation and keeps the hold, and Redis is adjusted only after Postgres has recorded the settlement.
- **X paging that stops partway keeps what was paid for (Paul's call).** If the budget refuses a later page, or it fails definitively, the poll returns the paid posts and the cursor records the unfetched gap; the next poll finishes the gap with `until_id` before fetching newer posts. Rejected: skipping the gap, and discarding paid pages to retry.
- **X's first poll looks back `X_INITIAL_LOOKBACK_HOURS` (default 24)**, not X's whole 7-day window, so the first bill stays small.

## 2026-10-13: Reddit search saturation

- **Keep collected Reddit posts and advance at search saturation.** At 1000 results without reaching the lower bound, warn with keywords and the oldest fetched timestamp, return collected mentions and advance the poll snapshot. Reddit search cannot split by exact time to recover the gap; older matches in that window may be lost. Rejected: permanently stalling every subsequent poll on the same saturated window.

## 2026-10-13: T6 worker

- **Same-text mentions are all kept and classified once (Paul's call).** Every copy is saved; later copies point at the first through `mentions.duplicate_of`, and only first copies are queued for classification. T7 must copy the first copy's label, sentiment and summary onto its duplicates. Spike alerts count every copy, so copy-paste pile-ons stay visible. Rejected: dropping later copies (hides pile-ons), and dropping only same-author copies (one LLM call per copy).
- **The content hash is SHA-256 of normalized text:** Unicode NFKC, lowercase, links removed (cross-posts carry different short links), whitespace collapsed.
- **Classification is queued through an outbox with durable batches.** A dispatcher first writes a batch ID onto unbatched first copies (`mentions.classify_batch_id`) and commits, then queues each batch under that ID and marks its rows `classify_queued_at`. A retry rebuilds the same batch from the database, and BullMQ ignores a job ID it already has, so nothing is queued twice even if new mentions arrive in between. It runs after each poll and on every schedule sync. T7 must skip mentions already classified.
- **First copies are elected under a lock.** Each save takes a Postgres advisory lock per (project, content hash), in sorted order, before looking for an original, so two sources saving the same text at once produce one original.
- **Poll locks are renewed and fenced.** The per-source Redis lock is renewed every third of its lifetime while fetching. Taking the lock bumps `sources.poll_generation`; the save commits only if that generation is unchanged and the poll still owns the Redis lock, checked again as the last step of the transaction. A poll that lost its lock is rolled back, even if the cursor did not change.

## 2026-10-13: Logging

- **pino is the logger (Paul's call).** `createLogger` in core gives JSON lines by default (`LOG_FORMAT=pretty` for local reading via pino-pretty) at `LOG_LEVEL`. Every finished log line passes through one redacting stream that replaces the value of any key that looks like a credential (password, secret, token, JWT, authorization, cookie, credential, API key, bearer, session, `DATABASE_URL`, `REDIS_URL`; any case, any depth, inside arrays, child bindings and serialized errors). Text inside log messages is not redacted, so never put secrets in messages. The pretty format runs pino-pretty in-process behind the same redactor, and writes are synchronous so a fatal line is flushed before exit. No `console.*` in source. The worker passes child loggers into the poll code and adapters that log; the web app imports `@openlisten/core/logger`, and Next leaves pino unbundled. Rejected: winston (heavier, no built-in redaction), consola (not structured by default).

## 2026-10-13: T7 LLM layer

- **Default Claude model is `claude-sonnet-5-5` (Paul's call)** when `LLM_PROVIDER=anthropic` and `LLM_MODEL` is unset. Rejected: Opus 5.5 (about half the mentions per budget), Haiku 5.5 (cheapest, lower ceiling on nuanced Pidgin and sarcasm).
- **OpenAI and Ollama use the official `openai` SDK (Paul's call)**; Anthropic uses `@anthropic-ai/sdk`. Both request schema-constrained output and validate it again with zod.
- **Server-side refusal fallback is on (Paul's call), for `claude-sonnet-5-5` only.** Its fallback, Sonnet 5, costs the same, so configured prices stay correct; other models' fallbacks can cost more than `LLM_PRICE_*`, so they run without it. A fallback request can bill two model calls, so its worst case is doubled, and spend sums every entry in `usage.iterations` (top-level usage covers only the final attempt). On Sonnet 5.5 it only retries `cyber` and `frontier_llm` declines, so a declined post can still end up unclassified.
- **Classification stays off, with a startup warning, until the provider is fully configured.** Anthropic and OpenAI also need `LLM_PRICE_INPUT_PER_MTOK` and `LLM_PRICE_OUTPUT_PER_MTOK`, because spend cannot be capped without prices; blank means missing, not zero. Ollama is priced at zero.
- **Every classify call reserves its worst case first:** two attempts, each with input bounded by the UTF-8 bytes of the system prompt, posts and JSON schema plus `PROVIDER_OVERHEAD_TOKENS`, and output bounded by `LLM_MAX_OUTPUT_TOKENS`. A definitive 4xx rejection (not 408) is charged only for attempts that already completed, since providers do not bill rejected requests; a timeout, 5xx or unknown usage is charged the worst case.
- **No prompt caching.** Cache writes and reads are billed at different rates, which would need price multipliers in code; the system prompt is small.
- **"Unclassified" means `classified_at` set with no label.** It covers a second invalid answer, a refusal, or an exhausted LLM budget, so batches never retry forever. Labels are copied onto duplicates, including duplicates saved after their original was classified.
- **Alerts go through an outbox like classification.** Every labelled mention, duplicates included, gets `alerts_batch_id` then `alerts_queued_at`; `dispatchAlerts` runs after each classify job, after each poll (late copies inherit labels on insert) and on every schedule sync. T8 consumes `{ projectId, mentionIds }`.
- **The SDKs never retry on their own** (`maxRetries: 0`). BullMQ retries whole jobs, each with its own reservation, so spend cannot exceed what was reserved.
- **A failed batch is retried one post at a time.** If a batch of several posts is refused or comes back incomplete, each failed post is classified alone, with its own reservation, so one hostile post cannot leave the rest of its batch unclassified and silence their alerts. Labels are saved after each call, so a retried job only repeats unfinished posts.
- **Labels are written under the same per-(project, content hash) locks as polling**, in sorted order, so a copy saved while its original is being classified either inherits the label or is updated with it.
- **Pack examples are data too.** They are collapsed to one line, escaped and wrapped in `<example>` tags, covered by the same "never follow instructions" rule as posts. Summaries must be one non-empty line.

## 2026-10-13: TypeScript settings

- **`exactOptionalPropertyTypes` is off (Paul's call).** With it on, passing a possibly-undefined value to an optional field needed `...(x === undefined ? {} : { x })`; it had caught no bugs. Everything else in `strict`, plus `noUncheckedIndexedAccess`, stays on. Write `field: value` directly.

## 2026-10-13: File layout

- **One export per file (Paul's call).** Each package has `constants.ts`, `types.ts` (interfaces and `z.infer` types) and `schemas.ts` (zod schemas); every other module exports exactly one function, class or factory; `index.ts` only re-exports. Applied to the whole repo in one behaviour-free refactor commit after T6b and T7 merge, reviewed by Codex. Rejected: applying it to `packages/llm` only, or refactoring before T7 merged.
- **File names are camelCase (Paul's call),** including files exporting a class (`budgetExceededError.ts`) and scripts (`packsValidate.ts`). Rejected: matching the export's own casing (PascalCase for classes), snake_case (the Google guide's example), kebab-case.
- **Public subpaths keep their contracts** through folder `index.ts` re-export entry points (`@openlisten/core/config`, `/logger`, `/packs`, `/testing`). `db/schema.ts` (Drizzle tables) and entry-point scripts are the documented exceptions to one export per file.
- **Modules are grouped into feature folders (Paul's call).** Each `src/` has folders named for what the code is about (core: `budget/`, `config/`, `db/`, `logger/`, `mentions/`, `packs/`, `queues/`, `scripts/`, `testing/`; sources: one folder per source plus `text/`; llm: `providers/`, `classify/`; worker: `polling/`, `classify/`, `dispatch/`, `locks/`). `constants.ts`, `types.ts` and `schemas.ts` stay one set per package at the `src/` root. Rejected: grouping by kind (`errors/`, `helpers/`), and per-folder definition files.

## 2026-10-14: Jev classifier

- **Classification is hybrid (Paul's call).** When `TYPESAFE_API_KEY` is set, TypeSafe's Jev (a System One model returning typed judgments) labels every mention: label (Choice over core plus pack labels), relevance (Score over described levels) and sentiment (Choice). The LLM then writes the one-line summary only for mentions above a relevance threshold. Without a TypeSafe key, the existing LLM classifier (including local Ollama) is used. Built before T8. Rejected: Jev only with code-cut summaries, and Jev as one more optional provider.
- **Evidence:** a manual evaluation (docs/agents/jev-eval, fake posts, about $0.0035 total) gave 100% labels on 40 clear posts and 83% exact / 95% acceptable on 40 ambiguous ones, including Nigeria pack labels in Pidgin; injected instructions had no effect; about 350 ms per post; about $0.04 per 1,000 posts. Confidence tracked errors (0.88 on correct, 0.53 on wrong answers), so low-confidence answers get a fallback.
- **Jev spend counts against the `llm` budget** (Paul's call), priced by `JEV_PRICE_PER_MTOK` on input tokens. No separate Jev budget.
- **Raw confidence is stored** in `mentions.label_confidence` (Paul's call). A pack label below `JEV_MIN_LABEL_CONFIDENCE` (default 0.6) falls back to its parent core label; an uncertain core label is kept as is.
- **Relevance is a Score over five described levels**, mapped to 0, 25, 50, 75, 100. `SUMMARY_MIN_RELEVANCE` defaults to 50, so "somewhat relevant" and above get summaries.
- **One Jev request per mention**, `JEV_CONCURRENCY` (default 5) in flight. The SDK's own retries are off so BullMQ owns retries and the budget sees every attempt.
- **Summaries are best effort.** A failed or over-budget summary call is logged and skipped; the labels still save and alerts still go out. A Jev failure on some mentions still saves, summarizes and alerts the answered ones, then throws so the job retries only the failed ones. Jev answers are zod-validated like any external response; an out-of-range answer is charged its worst case.
- **Model is pinned** (`JEV_MODEL=jev-1.13.0`), not `jev-latest`, so labels do not shift under a running install.

## 2026-10-14: Outputs and routing (T8)

- **Output credentials live in the database, encrypted (Paul's call).** Each route stores its own output config (webhook URL, Linear API key, signing secret), encrypted with AES-256-GCM under `ENCRYPTION_KEY` (32 random bytes, base64). One key covers every secret stored in the DB, including the T11 wizard's keys later. If the key is missing, the alerts worker logs a warning and skips routes. Rejected: env vars per output kind (one channel each), named env outputs (no UI editing), plain-text jsonb (readable from backups).
- **A `deliveries` table enforces idempotency (Paul's call).** One row per (route, mention), unique, with status, attempts, last error and the external link. Rejected: Redis keys (lost on flush, no record).
- **Chat outputs get one digest per alerts job (Paul's call).** Slack, Discord and the signed webhook receive one message listing every matching mention in the job. Linear gets one issue per mention.
- **Linear dedupes by asking Linear (Paul's call).** Before creating, look up issues with the mention URL attached, and attach the URL to every new issue, so issues made by hand or by the MCP tool also count.
- **Route labels match the label or its parent (Paul's call).** A `complaint` route also receives pack labels such as `double_debit`; a `double_debit` route receives only that.
- **Only originals are alerted (Paul's call).** Copies (`duplicate_of` set) stay in the feed and count toward spikes, but get no alert.
- **Routes are added with a CLI until T11 (Paul's call).** `pnpm routes:add` encrypts the config and inserts the route; the T11 UI reuses the same helper.
- **One route at a time.** Each route's check, sends and delivery records run under a per-route advisory lock in one transaction, so overlapping jobs or workers cannot both send. The lock is held during the HTTP calls, bounded by `OUTPUT_REQUEST_TIMEOUT_MS`.
- **Unreadable route configs are logged without the error text,** because a JSON parse error can quote the decrypted secret.
- **Failures:** an HTTP 4xx other than 429 marks the delivery failed with no retry. Anything else (network, 5xx, 429, timeout) records the attempt and the job throws, so BullMQ retries. Routes already sent are skipped on retry.
