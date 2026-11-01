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
- **RSS feed URLs must be `http` or `https`.** Feed URLs are set only by the admin, so private and internal addresses are allowed: a self-hoster may watch an internal changelog. Blocking private IP ranges is left open until feed URLs can come from anyone other than the admin. (Amended 15 Oct 2026: "set by the admin" now means confirmed with the admin password; see the RSS destination entry below.)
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

## 2026-10-14: Spike alerts (T8b)

- **Founder tags count project and pack founders (Paul's call).** `projects.founder_handles` (set with a CLI until T11) plus every active pack's `founders` watchlist. A post whose text contains `@handle` (case-insensitive, whole handle) for any of them counts `ceo_tag_weight` times. Rejected: pack watchlist only (the Nigeria list is empty and never covers your own CEO).
- **A repeatable job checks every project (Paul's call)** every `SPIKE_CHECK_MINUTES` (default 5), counting every stored mention, copies included, by post time (`created_at`). Works with classification off; label counts show `unlabelled` for the rest. Rejected: checking after each alerts job (needs a classifier, lags behind it).
- **Trigger:** weighted count in the last `window_minutes` is at least `min_mentions` and at least `baseline_multiplier` times the baseline, where the baseline is the unweighted count in the `baseline_days` before the window, scaled to one window.
- **Settings:** the first pack in `REGION_PACKS` sets the thresholds; with no pack, `SPIKE_*` env defaults (the Nigeria numbers) apply.
- **Surge fits the X cap or is shortened (Paul's call).** X bills per post read and polls are incremental, so surge mostly lowers latency; the spend driver is the pile-on volume. Projected surge spend = the X cost of runs in the window, per hour, × `surge_hours` (X runs cost posts read × `X_PRICE_PER_POST_READ`). If it exceeds the remaining X budget, the surge is shortened to what fits, or skipped when that is shorter than one surge poll interval. The alert shows projected spend, remaining budget and the granted hours. The per-request X guard still enforces the cap.
- **Spike alerts go to every Slack, Discord and webhook route of the project (Paul's call),** whatever the route's filter, never to Linear. Delivered once per (spike, route), recorded in `spike_deliveries`.
- **One spike at a time.** Each spike is saved in `spikes`; a project gets no new spike alert until the previous spike's `surge_hours` have passed, even when the surge was shortened or skipped. Detection runs under a per-project advisory lock.
- **A spike needs distinct authors (Paul's call, after review).** Besides the weighted count, the window must hold posts from at least `SPIKE_MIN_AUTHORS` (default 10) different authors (source type plus author name), so one account or a handful cannot fake a pile-on with founder tags. Copies still count toward the weighted total. Posts with no author (some RSS items) never count as an author. Rejected: weighting founder tags only on relevant posts, accepting the risk.
- **Spike alerts target the chat routes that exist at detection.** One `pending` `spike_deliveries` row per chat route is written with the spike; delivery works through pending and retrying rows regardless of the cooldown, so an output outage cannot drop an alert, and routes added later do not get old spikes. There is no age limit: after a long outage, an old spike is still delivered, with its detection time in the alert.

## 2026-10-14: Daily brief (T9)

- **Destinations: every chat route plus email, each route selectable (Paul's call).** Slack, Discord and webhook routes get the brief unless their `briefs` flag is off (`routes.briefs`, default on; `pnpm routes:add --briefs off` until the T11 settings page edits it). Email goes to `BRIEF_TO` when SMTP is configured. Never Linear.
- **Quiet days send a short note by default (Paul's call).** `BRIEF_QUIET_DAY=send|skip`, default `send`: one short note with the number of mentions seen, no LLM call.
- **Without an LLM, the brief is built in code (Paul's call).** Same label groups and links, top 3 by relevance then recency, without the LLM's framing lines. Jev-only installs still get a brief.
- **Schedule is configurable (Paul's call).** `BRIEF_TIME` (HH:MM, default 08:00) in `BRIEF_TIMEZONE` (IANA, default UTC); the brief covers the 24 hours before it runs.
- **The LLM returns structure, code renders links.** The LLM answers with zod-validated references (overview line, one line per label group, top 3 refs with a reason); every link and post detail comes from the database, so the model cannot invent URLs and post text cannot steer what is linked. Posts are wrapped as untrusted data as in classification.
- **Relevant means `relevance >= BRIEF_MIN_RELEVANCE`** (default 50); at most `BRIEF_MAX_MENTIONS` (default 100), most relevant first, go to the LLM. Spend counts against the `llm` budget with a worst-case reserve; budget exhausted falls back to the code-built brief.
- **One brief per project per day.** Stored in `briefs` (plain-text body for reading and MCP, structured data for rendering); each destination is recorded in `sent_to` so a retry sends only what is missing.
- **Email uses nodemailer,** a new dependency: hand-written SMTP (TLS, auth, MIME) is error-prone, and nodemailer is the standard Node library.
- **Each mention is briefed once (Paul's call, after review).** `mentions.briefed_at` marks what a brief included, in the same transaction that stores it. A brief takes the relevant, labelled originals not yet briefed from the last `BRIEF_LOOKBACK_DAYS` (default 7), so posts fetched or labelled late still make the next brief. Rejected: windowing on store time (still misses late labels), keeping post time (silently drops late posts). "Mentions seen" stays the count posted in the last 24 hours.
- **LLM lines carry no links and are labelled (Paul's call, after review).** The overview, group lines and reasons are rejected if they contain a URL, a domain or an @handle, which falls back to the code-built brief; chat and email mark them "AI summary". Every link comes from the database. Rejected: label only (links stay clickable), no-links only (injected wording still reads as Openlisten's).
- **SMTP never sends credentials in clear.** Whenever a user and password are set on a non-implicit-TLS port, nodemailer must get STARTTLS or refuse to authenticate (Codex's approach, chosen over an `SMTP_REQUIRE_TLS` setting: it needs no configuration and an unauthenticated local relay still works).
- **Rejected destinations are recorded** in `briefs.rejected_to`, so a retry caused by another destination does not send to them again.
- **Briefs keep their destinations and are built under a lock (after Codex's review).** Each brief stores the destinations chosen when it was built; every run delivers any brief from the last `BRIEF_LOOKBACK_DAYS` with destinations still open, so a failure spanning midnight is not lost. Building (find, gather, paid draft, insert, marking `briefed_at`) runs under a per-project advisory lock in one transaction, so concurrent runs pay for one draft. A destination that can no longer receive a brief (deleted or switched-off route, unreadable config, missing key or SMTP) is settled as rejected rather than retried for the whole lookback.

## 2026-10-14: MCP server (T10)

The original global bearer and whole-database stdio authority below are superseded by M7 workspace tokens. Both transports now require a database-checked workspace credential; pre-M9 issuance uses `pnpm mcp:issue`.

- **Tools take an optional `project` (Paul's call).** Name or id; with one project it is used automatically, with several and none given the tool errors and lists the project names. Rejected: one fixed project per server (`MCP_PROJECT`), merging all projects.
- **Linear issues use the project's stored Linear route (Paul's call).** `create_linear_issue_from_mention` decrypts the project's Linear route config (needs `ENCRYPTION_KEY`); with no Linear route the tool says so. `team_id` may only name a team that one of the project's Linear routes already uses (Paul's call after the security review; it replaced a free override, which let a prompt-injected agent file issues in any team the key can reach). Dedupe by mention URL comes from `createLinearIssue`. Rejected: a second copy of the key in env.
- **HTTP runs as its own small process (Paul's call).** `pnpm mcp:http` serves streamable HTTP on `MCP_HOST:MCP_PORT` (default 127.0.0.1:3333) behind `MCP_BEARER_TOKEN` (at least 32 characters, compared in constant time; the server refuses to start without it); `pnpm mcp:stdio` serves local agents. Rejected: a Next.js route, sharing the worker process.
- **Write tools are always on (Paul's call).** `mark_handled` and `create_linear_issue_from_mention` are gated by the bearer token (HTTP) or local access (stdio); no read-only switch.
- **Post text in tool results is marked untrusted.** Results are structured, and tool descriptions tell agents that post text, authors and summaries are public data, not instructions.
- **Built with the official `@modelcontextprotocol/sdk`.**
- **MCP inputs are validated with zod at the boundary.** The `Authorization` header and request path are parsed with zod (bearer scheme case-insensitive), not with `??` defaults. The token length is checked only by `mcp:http`, so a short token never stops the web app or worker. Tool errors meant for the agent use `McpToolError`; anything else is logged and returned as a generic error so database details never reach the client. Read tools wrap results with an `untrusted` note.
- **HTTP checks Origin (after Codex's review).** A request with a browser `Origin` not in `MCP_ALLOWED_ORIGINS` (empty by default) gets 403, as the MCP transport spec requires against DNS rebinding; native clients send no Origin. An unparsable request target gets 400 instead of crashing the process.
- **`mark_handled` marks the whole copy group,** resolving the selected mention to its original, within the project. With several Linear routes, `team_id` is required (route order is not meaningful).

## 2026-10-14: Required clock and explicit nulls

- **Every clock is required (Paul's call).** Jobs, adapters, the budget guard, `getSpend`, `rebuildBudgetCounters`, the dispatchers, `syncSchedules` and `OutputOptions` take `now` with no default. Entry points (`main.ts`, the MCP entries, `packs:check-handles`) pass `() => new Date()` once; tests pass a fixed or real clock explicitly. Rejected: optional `now` with `?? (() => new Date())` in every job, which hid the default in a dozen places.
- **Meaningful nulls are explicit branches,** not `?.`/`??` chains: a quiet-skipped brief makes `ensureBrief` return `false`; a spike delivery row that disappeared (its route was deleted between selecting and locking, which cascades) is skipped by an explicit check; a spike without an X source logs `surgeHours: null` through an explicit check.

## 2026-10-14: Web UI (T11)

- **Codex designs the UI first (Paul's call).** Codex researches references (motionsites.ai, Mobbin and similar), combines ideas into a design doc and clickable HTML prototypes for every screen and state, Paul approves, then each slice is built to match it one to one with the repo's own components.
- **T11 ships in slices (Paul's call),** one reviewed commit each: (1) login and app shell, (2) mentions feed with filters and label correction, (3) brief history and budget page, (4) setup wizard with keyword suggestions, keys, test connections and live X cost preview, (5) weekly suggestions inbox.
- **UI-entered settings live in Postgres, encrypted (Paul's call).** A settings table encrypted with `ENCRYPTION_KEY` holds keys and choices edited in the UI; the worker reads DB settings first and falls back to env. Rejected: env only with a status screen, and a hybrid with secrets in env.
- **UI kit: shadcn/ui on Radix and Tailwind (Paul's call),** copied into the repo, light and dark.
- **Defaults:** server components and server actions talk to Postgres through core (no separate REST API); one admin password from env with a signed httpOnly session cookie (`SESSION_SECRET`) and middleware on every page; label corrections update the mention and are recorded in a `label_corrections` table.
- **Login details.** `ADMIN_PASSWORD` must be at least 12 characters and not the `change-me` placeholder; `SESSION_SECRET` at least 32. Both are optional in the shared config and enforced only by the web app. The session is a `jose` HS256 JWT in an httpOnly, SameSite=Lax cookie, Secure when `APP_URL` is https, valid 7 days. `proxy.ts` redirects to `/login` without a valid session and every server page checks again (`requireSession`). Sign-out ends every session (Paul's call after the security review): each session carries a version that must match `web:session-version` in Redis, and signing out increments it. `proxy.ts` checks only the signature; pages and server actions check the version. Only a signed-in caller can sign everyone out; an anonymous call to the logout action just clears its own cookie. Failed login attempts are counted in Redis, atomically, over 15 minutes (Paul's call after the security review showed one global counter lets anyone lock the admin out). With `TRUSTED_PROXY=true` the client is the rightmost `X-Forwarded-For` entry and gets 10 failures; everyone shares a ceiling of 100. Without a trusted proxy the address can be forged, so only the ceiling of 100 applies; a 12+ character password is still far beyond guessing at that rate. Each attempt is counted atomically before the password is checked and given back when it succeeds, so a burst of parallel guesses cannot slip past the limit (found by the commit security review). A rejected attempt is given back too, so an address that is already blocked cannot fill the shared ceiling and lock everyone out.
- **Feed layout: variant A, the split inbox (critique, Paul's call).** Rows show a one-line excerpt of the real post. The AI summary moves to the detail pane with an AI tag, and there is no AI-written title. The next prototype pass fixes every critique item: an 11px floor for row metadata and 12px for the score, Undo on Mark handled, full 1px input borders at 3:1 or more, a funnel that opens every filter, Sort as a Latest or Relevance text toggle, the A row overflow, the 4.45:1 light heading, relabel offering every label, and keyboard shortcuts (next, handled, relabel). An optional "group by intent" toggle comes from variant C.
- **Mention detail shows why it matched (critique run 2, Paul's call).** The detail pane drops X spend and next poll (they stay in the sidebar) and shows matching copies plus the keywords that caught the post. Matched keywords are stored on the mention at ingest, so they stay true after the project's keywords change; older mentions show none. Rejected: matching current keywords on display (wrong after edits, blind to X query operators and pack terms) and showing the source query (too coarse). The column comes from `pnpm db:generate`, built with slice 2 (feed).
- **Palette must be sourced (Paul's call).** Green stays the brand colour alongside other hues, but not a muted "AI" green. Every colour token cites a gallery post or a real brand colour with its sampled hex, recorded in the design research notes. Rejected: the invented evergreen palette and the charcoal, cream and terracotta replacement, which also clashed with the orange of the HN, Reddit and RSS icons. Codex keeps design ownership and posts 2 or 3 sourced options before applying one. After seeing IBM Green 50 and Spotify green options, Paul chose the first evergreen palette (sidebar #233d2e, accent #285c42); its source is recorded as his selection. It is a working palette only: Paul still finds it generic, so he will pick 1 or 2 real gallery screens and their whole colour system (surfaces, accents, where colour sits) gets copied 1:1. The build keeps every colour in tokens so the swap touches one file. Paul then chose: the Front and Linear colour systems with green in the accent role. Neutral surfaces and nav (Front for light, Linear for dark), each neutral sampled from real Front and Linear screens and cited; green only on primary actions, the active nav item, focus, links and small marks. No full green sidebar. The mix covers the whole design system, not only colour: borders, shadows, radii, card treatment, spacing and density, type scale, content layout and states, each measured from real Front and Linear screens and cited, with any Front versus Linear conflict listed for Paul. Paul approved the feed preview with four changes: a deeper green primary with white text in dark (not mint), the same label chip treatment in both themes, a distinct Double debit hue, and a filled active nav item instead of a thin left border. The cyan praise and violet feature-request hues were replaced as a stock AI pair.
- **Slice 1 shell (Paul's calls).** The nav shows only pages that exist; each link appears with its slice. The rail reads project, packs, X spend this month (`getSpend`), source count and suggestion count from Postgres; "Next poll" waits for the budget slice. Mobile uses the top bar and bottom tabs on every screen, Mentions included. The prototype's "Your instance" and "Demo data" chips are dropped. Icons come from Iconify (Phosphor set, bundled offline), fonts are Hanken Grotesk and IBM Plex Mono, and every value from the approved token file becomes a Tailwind theme token.
- **Slices 1 and 2 merge (Paul's call).** Mentions is the home page, so login, the shell and the feed with label correction ship as one reviewed commit rather than leaving a half-built home page.
- **shadcn files are vendored (Paul's call).** `apps/web/components/ui` holds shadcn/ui components exactly as the CLI generates them, so they can be re-synced upstream; that folder is exempt from the one-export-per-file rule. Our own components outside it follow the rule.
- **Dev seed (Paul's call).** `pnpm db:seed` inserts a synthetic Zuripay project (NG pack), sources, mentions covering every label, source and state, spend and suggestions, all invented like the prototype fixtures, so every screen state can be reproduced locally. Every seed source is disabled, so a running worker never polls or classifies real posts for the invented project.

## 2026-10-14: Dependency vetting

- **Check every new package before installing (Paul's call).** Look at the publisher, the repository, install scripts and the release date; take no version younger than two weeks and pin it exactly. Rejected: pnpm `minimumReleaseAge`, checked by hand instead.
- **zod pinned to 4.6.5.** 4.6.7 was one day old when the scaffold added it. Every package pins `4.6.5`, and a root `pnpm.overrides` entry forces it for tooling that depends on zod (eslint-plugin-react-hooks).
- **shadcn's `cn` package is accepted.** The registry imports `cn` from the official `cn` package (shadcn-ui/cn, published by shadcn, no install scripts), so vendored files stay as generated. `radix-ui` is pinned to 1.6.7 because 1.8.1 was two days old.
- **Vendored shadcn icons swapped to Phosphor (Paul's call).** The four lucide-react icons in `components/ui` (dialog, sheet and dropdown-menu close, check, radio dot and submenu caret) import our `Icon` instead, so the app uses one icon set. This is the only edit to the generated files. ESLint and Prettier skip `apps/web/components/ui`, because reformatting or fixing it would stop it matching upstream; it is still typechecked. Icons render from `apps/web/lib/icons/iconData.json`, a committed subset that `pnpm --filter @openlisten/web icons` builds from `@iconify-json/ph` and `@iconify-json/simple-icons`.
- **Design sizes use Tailwind's standard names.** `cn` (like tailwind-merge) treats unknown names such as `text-ui` as colours and drops them when merged with a colour class. So the token sizes map onto standard keys: text-xs 12, sm 13, base 14, lg 15, xl 20, 3xl 32; shadow-xs none, sm and md the menu shadow, lg the dialog shadow. Vendored shadcn classes then land on design values too.
- **Shared shell is the seven-screen sidebar (Paul's call).** Waveform wordmark, project block, nav, and a footer with X spend this month and its meter, "Listening to N sources", and a "Single admin" row holding the theme toggle and sign out. Each page gets the 48px breadcrumb bar. The Mentions prototype's own sidebar (dot logo, large spend figure, next poll) is not used. The project block switches projects through a menu when there is more than one, remembered in a cookie; with one project it has no chevron.
- **React component files are PascalCase (Paul's call).** `FeedBody.tsx` exports `FeedBody`; every other module stays camelCase, hooks stay `useThing.ts`. AGENTS.md updated.
- **Slice 3: briefs and budget (Paul's calls; the cap part is superseded by "Caps move into the database, per project" and the 4b entries below).** X spend is keyed by the query text itself instead of a hash, so the budget table can show it without a schema change; spend recorded earlier under hashes stays as is. An edited cap is stored per month in `budgets.cap_override_usd`; with no override the env cap applies, so env changes still take effect. The env cap is a ceiling (Paul's call after the security review): the web can only lower a cap, so a stolen session cannot raise spending. Edit cap ships in this slice. Links to pages that are not built yet ("Review keywords", "Schedule") are hidden. Rejected: a separate query labels column with a new `settle()` argument at every call site, and making the stored row cap authoritative.
- **Daily brief permalink (Codex's design call, Paul deferred to Codex).** The history keeps its split view; the selected brief gets an "Open full brief" link to `/briefs/<date>?project=<id>`, and at mobile width history items open that page directly. The project travels in the URL so a copied link does not depend on the reader's project cookie. Links from delivered Slack, Discord and email briefs are a later extension, not this slice.
- **Number and date formats.** Money is formatted with `en-US` (`$4.24`) and dates with `en-GB` (`14 October 2026`), matching the approved design. Both live in `apps/web/lib/format`.
- **Pages and actions act on an explicit project.** The feed, brief pages and links carry `?project=<id>`; an unknown or malformed id is a 404 instead of a silent fallback to the cookie project. Server actions take the project id and check it against the projects, so a copied link cannot act on the wrong project. Switching project on a pinned URL goes back to that section's start. `getSpend` takes the current env cap so a lowered `.env` cap shows at once, and surge planning now respects an edited cap (found while tracing the stale cap).
- **Slice 4: setup wizard (Paul's calls).** All seven prototype steps are built (Product, Keywords, Region, Connections, Cost, Routes, Ready) in two reviewed commits: 4a Product, Keywords, Region and Ready; 4b Connections, Cost and Routes with the settings table. Rejected: one large commit, and dropping the Routes step to match the roadmap list.
- **UI settings are one encrypted JSON blob.** A single settings row holds every setting the UI edits, encrypted with `ENCRYPTION_KEY` and checked with zod when read; `loadConfig` lays it over env. Rejected: one row per setting, and typed columns per setting.
- **Keyword suggestions come from one LLM call (Paul's call).** A server action sends the product name, website and description typed in step 1 to the configured provider; the website is not fetched. The call counts against the LLM budget. Without a provider, keywords are entered by hand. Rejected: fetching the homepage (needs SSRF guards), and a worker job polled by the web.
- **Caps move into the database, per project (Paul's call; supersedes the slice 3 ceiling).** `projects` gets nullable X cap and LLM budget columns; empty means the env default. They last across months and replace `budgets.cap_override_usd`, removed by a generated migration. The Budget page's Edit cap writes the same columns. A cap can now go above `.env`, but raising one asks for the admin password again, so a stolen session cookie alone cannot raise spending; lowering needs no password. Rejected: any session raising caps, keeping `.env` as the ceiling, one instance-wide cap in the settings blob, and the per-month override.
- **A half-finished setup is a draft project (Paul's call).** Step 1 creates the project as a draft and each step saves to it, so a reload or another browser keeps the choices. It is a `projects.draft` boolean defaulting to false, so existing projects stay live with no hand-written backfill. The feed, briefs, budget, worker, MCP and project switcher skip drafts. "Start listening" clears the flag. Rejected: browser storage until Ready (lost on another browser), and the draft inside the settings blob.
- **Keyword suggestions keep the AI's order (Codex's call, Paul deferred to Codex).** `keyword_suggestions.position` (nullable integer, generated migration) stores each term's zero-based place in the validated reply, saved in the same insert and kept when a term is accepted or dismissed. Groups read `position` ascending with nulls last, then term. Terms typed by hand and rows from before this change have no position and sort after, by term. The position only says where the AI listed a term, not how relevant it is. There is no uniqueness rule on it, and the slice 5 weekly inbox fills it the same way. Rejected: A to Z (drops the order the prototype shows), and `created_at` (rows from one insert share a time).
- **One unfinished setup at a time, and its AI spend is shown (Codex's call, Paul deferred to Codex).** Found by the 4a security review: the LLM budget is per project, so every new draft got a fresh cap. A generated partial unique index allows one `draft = true` project. `/setup` resumes it, and starting setup again reuses it, including after a lost race on the index. The Budget page shows an "Unfinished setup · AI spend" section with the draft's own LLM spend and cap, the usual warning and paused states, and a "Resume setup" link. It shows even when no live project exists. Drafts stay out of the feed, briefs, worker, MCP and project switcher. Finishing setup keeps the same budget row. No reset or delete-draft action. This bounds abandoned setup spend; it is not an instance-wide ceiling. Rejected: a shared setup budget (budgets are keyed by project), and one draft with the spend hidden.
- **Settings page is a T11 slice after 4b (Codex's call, Paul deferred to Codex).** Step 1 keeps "You can edit these details later". The slice ports `settings.html`: product details, keywords, region, routes and brief schedule per project; keys and provider in the encrypted settings blob, labelled as instance-wide. It reuses the setup actions and services. Setup stays draft-only and never edits a running project. Rejected: re-running setup on a live project, and no editing in v1.
- **4a review fixes (Codex agreed).**
  - Any `@` term must be a valid X handle, in every group.
  - Every draft write locks the project row and checks it is still a draft, including a late AI reply.
  - Start listening builds the X query locally and refuses one X would reject, but only when X is configured. There is no paid check.
  - Leftover pending suggestions become dismissed when setup finishes, so they never reach the weekly inbox.
  - A term suggested again keeps its position; new terms go after the current maximum.
  - The website is required but never fetched.
  - The step 1 X handle becomes a Handles suggestion and goes into the prompt.
  - Back, the step list and Edit save the current step before moving.
- **4b prerequisite: the worker must skip drafts (found by Codex's 4a review).** 4a creates no sources, so nothing polls a draft yet. Before 4b lets a draft hold connections, schedule discovery (`syncSchedules`) and queued jobs (`pollSource`, `classifyJob`, `alertsJob`, and `findProjects` for the CLI) must refuse draft projects. Briefs, spikes and MCP already do.
- **The worker logs "Worker ready" once its shutdown handlers are installed.** "Queues connected" was logged before them, so a stop signal sent at that moment killed the process uncleanly. That made `main.test.ts` flaky; it now waits for "Worker ready".

## 2026-10-14: Setup slice 4b (Codex's calls, Paul deferred to Codex)

- **Four reviewed commits, in order.** 4b-1: the worker skips drafts, per-project caps, and per-project pack resolution. 4b-2: encrypted settings, the Connections step and runtime refresh. 4b-3: the Cost step, consent and preview. 4b-4: the Routes step.
- **Settings blob keys are an explicit allowlist.**
  - The prototype's editable keys, plus LLM input and output prices and Reddit username and password, with credential help.
  - SMTP and schedule keys are in the contract, but their controls wait for the Settings slice.
  - Never in the blob: database and Redis URLs, ENCRYPTION_KEY, ADMIN_PASSWORD, SESSION_SECRET, proxy or security settings, and concurrency.
  - Writes merge under a row lock with a revision check. A missing key falls back to env. An unchanged secret field keeps its stored value, and clearing a field is a separate, explicit action.
  - Overlay values stay compatible with configSchema transforms; an already transformed Config is never re-parsed as raw env.
- **The worker applies settings within a minute.**
  - The 60 s sync tick swaps in a fully validated snapshot of config, pollers, LLM and Jev. Each job uses one snapshot throughout.
  - Classification workers always exist; without a classifier, pending work waits instead of being marked done.
  - The web reads fresh config per request. MCP either refreshes or states that it needs a restart.
  - Infrastructure and bootstrap keys stay env-only.
- **Without ENCRYPTION_KEY,** Connections credentials and Routes are read-only, env availability stays visible, and the page names the missing setting. Source choices, caps and the poll interval still save. Never plain text.
- **A stored blob that can't be read fails closed.** Having no blob is the normal env fallback. A blob that fails to decrypt or validate is a configuration error: the worker starts no new polling, classifying or delivery, and shows an error with no secrets in it. Web sign-in and status stay available, and the stored value is never overwritten automatically. A failed runtime refresh pauses new work. Rejected: warning and running on env, because that silently switches credentials, providers or prices.
- **No separate X test-connection.** The consented Cost preview is the paid check. It discloses and reserves its real configured worst case first.
- **Poll interval:** X offers 5, 30, 60 or 1440 minutes. A new POLL_INTERVAL_MINUTES (default 30) applies to newly created non-X sources. Saved source intervals stay authoritative and are never rewritten on refresh.
- **TypeSafe is in Connections now.** SMTP and brief schedule editing move to the Settings slice, keeping the agreed per-project schedule. Ready shows the current schedule read-only.
- **Route test messages** use the unsaved form values and are labelled as a synthetic test.
  - They run through the same schema as saving, limited to one per 10 s per instance, with OUTPUT_REQUEST_TIMEOUT_MS.
  - They show status only, never the upstream response body.
  - Linear reads the chosen team and never creates an issue. Slack, Discord and webhook say up front that Test sends a real message. Webhook tests are signed with the given secret.
  - A test never saves or enables the route.
- **`routes.name`** is a nullable, length-bounded column from a generated migration. Without a name, the route shows its kind.
- **"Add provider" on Keywords** saves the keyword choices, opens Connections and comes back without losing edits.
- **Preview copy:** the preview is one sample request. Its cost depends on posts read and the configured price, not the poll interval. The worst case shown is computed, never hard-coded. Poll frequency is explained separately as what drives ongoing spend. ARCHITECTURE's "web never runs previews" line is updated.
- **Each project uses its own region packs.** REGION_PACKS is the installed set, and a project's packs are its subset. That applies to polling, prefiltering, the X query, classification, summaries, briefs and spike rules. A project with no packs gets global behaviour. The preview and real polling build the same per-project query.
- **The old edited-cap column is dropped and nothing is copied** (decision 6, Codex's call after Paul deferred). budgets.cap_override_usd came from migration 0009, which only exists on the unpushed T11 branch. There are no releases, and the only database held 0 overrides. A generated migration drops it, which keeps Paul's generated-only rule. Before applying the drop, re-check that no override exists; if one does, stop and report. Rejected: a custom data-copy migration, and keeping a dead column.
- **Reset a cap to the .env default (Codex's call).** Edit cap has a "Use the .env default" option that clears the project's cap, so it follows `.env` again. Typing the same amount as the default pins it instead. The dialog shows the current cap and whether it is custom or the default. Resetting to a higher default counts as a raise and needs the admin password; the server compares the before and after values under the row lock. Rejected: no reset, and treating a typed default as a reset.
- **An unavailable region pack is skipped with a warning (Codex's call).** If a project lists a pack that is not in `REGION_PACKS`, the project keeps listening with its other packs, or with the global core if none are left. Its stored list is never rewritten. The worker logs the project and the unavailable codes at startup and on every sync tick (once per runtime refresh after 4b-2). The visible warning ("Region pack ng is unavailable. Listening continues without its local context.") comes with the Settings slice. A project's packs keep its own order, so its first chosen pack sets the spike thresholds. Rejected: stopping the project's polling, and staying silent.
- **Cap security notes from the 4b-1 review.**
  - The `.env` value is now a default, not a ceiling: a project cap raised with the password stays above it.
  - Lowering a cap needs only a session. That lets a stolen session stop paid polling, which is the safe direction, so it is accepted.
  - When the Settings slice makes the default caps editable, raising a default also needs the admin password, because it raises every project that has no cap of its own.
- **Every saved-settings change needs the admin password (Codex's call, Paul deferred to Codex).** Found by the 4b-2b security review: a session alone could set LLM prices to 0, so spend was never recorded, or swap keys, the model or the Ollama endpoint. All stored settings keys are protected, including first entry, clearing, and falling back to env: secrets, LLM prices, provider, model, Ollama URL, account names. The check compares the requested patch with the stored values inside the settings lock, so an unchanged value never asks. (Superseded 15 Oct 2026: any submitted key now asks; see the guess-oracle entry below.) One password covers one save. If it's missing or wrong, nothing is saved, sources included. Source choices with no settings change save with the session. Recovery of unreadable settings always needs the password. The later Settings slice uses the same guard. Rejected: protecting only prices, and only replacing already saved secrets.
- **4b-2b review fixes.**
  - "Clear saved keys" only works when the stored settings really can't be read.
  - Without ENCRYPTION_KEY but with saved keys, the screen says the keys are locked, the worker stays paused, and free sources still save.
  - The draft is checked before a save, and a failed save refreshes the page data.
  - "Add provider" opens Connections and returns to Keywords.
  - Hacker News and Lobsters start ticked. RSS rows the page doesn't show are kept.
  - The AI test uses a 5 s timeout and refuses redirects. Tests are limited to 10 a minute.
  - The Ollama URL can't carry a username or password.
  - The secret key list lives in core.
- **Setup can finish without X (Codex's call).** If X was chosen but its token is missing, the other sources still start. Ready says X stays off and can be turned on later in Settings. Start listening rechecks on the server: consent without an X source or token starts nothing and explains why. The X query is only validated when X is starting. Restoring a token later never turns X on by itself; Settings will ask for the paid-start consent.
- **Caps stay per project (Codex's call).** No instance-wide X ceiling. The cap help says each project has its own cap, so several projects can spend up to their combined caps.
- **A cap you deliberately edit is saved, even at the default amount.** An untouched default keeps following `.env`. The Cost step tracks edits per field rather than comparing numbers, and shows the password field whenever the server asks for it.
- **The X preview is limited to 5 runs per project per hour,** on top of the cap.
- **Every route change needs the admin password (Codex's call, Paul deferred to Codex).** Adding, editing or removing a route, filters included, because filters decide which mentions leave the instance. One password per save; nothing is written without it. "Send a test message" stays session-only, limited to one per 10 s: it sends a clearly labelled synthetic message with no real mention, post text or project data, never saves the route, and returns status only. A Linear test only reads the chosen team. Routes get a nullable, length-bounded name; without one, the route shows its kind.
- **Tests that reach an address the admin typed need the admin password (Codex's call; supersedes the earlier session-only Ollama test).** Without the password, a stolen session could make the server probe internal addresses and read the result. A route test to a signed webhook, or to a Slack or Discord URL that isn't an official webhook address (https, no port, no user info, `hooks.slack.com/services/…` or `discord.com`/`discordapp.com` `/api/webhooks/…`), needs the password before any request is made. So does the Connections AI test when the provider is Ollama. Official Slack and Discord webhooks, Linear's team lookup and the OpenAI and Anthropic checks stay session-only, because their addresses are fixed. A missing or wrong password means no outbound request. Internal webhooks are still allowed with the password; there is no ban on private addresses.
- **A half-filled route is never dropped silently (Codex's call).** If the route form has any input but can't make a full destination, every way off the step (Continue, Back, step links) stops with a message and a "Discard route" button. Changing the destination type clears the address and key fields, so nothing hidden counts as input. While a save runs, further submits are ignored, so a route can't be added twice.

## 2026-10-15: Settings slice (Codex's calls, Paul deferred to Codex)

- **Four reviewed commits.** S1 Project tab, with the keyword and region editors and the unavailable-pack warning. S2 Sources and AI. S3 Routes. S4 Brief and Security. Rejected: one commit per tab, and one commit.
- **Brief schedule is per project, in nullable columns.** `projects.brief_time`, `brief_timezone` and `brief_quiet_day` follow their `.env` defaults when empty, like the caps. Quiet day keeps the send/skip values. The Brief tab shows the default and can reset to it. Time and timezone are validated at the boundary. Generated migration only. Rejected: non-null columns copied from env, and an instance-wide schedule in the settings blob.
- **Briefs run on a repeating tick, not one cron.** A tick (default 15 minutes, from config) builds a live project's brief for its local date once the project's send time has passed. The period is anchored to the scheduled time, not the tick time. The per-project build lock stays, because the unique date alone does not stop a second paid draft. Every tick retries unfinished recent deliveries. After downtime it builds today's brief only, never a backlog. A schedule change never builds a second brief for a date. DST: a skipped time runs on the first tick after the jump; a repeated time gives one brief. The old boot-time cron and its stored repeat schedule are removed. Rejected: one BullMQ scheduler per project, and keeping one cron.
- **Settings reuses the setup operations through draft and live wrappers.** Each operation is shared. The draft wrapper refuses live projects and the live wrapper refuses drafts. Both lock the named project in the transaction. No mode flag from the client and no copied code. Shared logic lives in the layer that owns its dependencies. Rejected: a mode flag, and copies.
- **Settings keeps the setup password rules.** Product, keywords, region and schedule save with the session. Every changed settings-blob key and every route change needs the admin password. Raising a cap keeps its password rule. Enabling X needs explicit paid-start consent. Rejected: a password for keyword and region changes.
- **Keywords and region are edited on their own pages.** `/settings/keywords` and `/settings/region` reuse the setup editors and return to the Project tab. When X is on, the page shows the proposed query and the optional, disclosed cost preview (5 an hour, budget-guarded). The preview never runs on save or page load and is never required. The server validates the new X query before saving any change that alters it, previews the unsaved configuration without switching the running query, then saves atomically. Rejected: dialogs, and inline editing.
- **Turning X on for a live project needs consent.** A saved token, a valid query and server-checked consent for this save. Restoring a token never turns X on. A refusal writes nothing. The request-time budget guard still applies.
- **Routes get a real Edit.** The route keeps its id. Name, filters and briefs are editable; Linear never gets briefs. A blank destination or secret keeps the saved value; replacing it is explicit. Changing the kind needs a full new destination. Saved addresses never reach the browser. A real change needs one password check; no change needs none. The half-filled and double-submit guards apply. Rejected: remove and re-add, and no Edit.
- **Settings keeps the Connections fields the prototype lacks.** Reddit username and password in Sources; LLM prices and the Ollama URL in AI. Rejected: matching the prototype exactly.
- **Default caps stay in .env for v1 (amends the 4b-1 cap note).** Per-project caps stay on the Budget page. If defaults become editable later, raising one still needs the password.
- **Weekly suggestions stay hidden until slice 5.** No disabled or dead links.
- **Settings edits the project chosen in the switcher.** The heading names it. Bad, repeated or unknown project parameters are refused. Scope is labelled per field: credentials, AI provider and prices, and SMTP apply to every project; enabled sources, RSS feeds, poll interval, region and the brief schedule belong to the project. Rejected: a second project picker.
- **Security tab has an MCP setup dialog.** stdio and HTTP commands from the MCP docs with placeholders only, copy buttons with feedback, a docs link and no network call on open. Rejected: a docs link only.
- **Query edits keep each source's cursor (Codex's call).** Keyword, negative, region and own-handle edits apply from the next poll; a poll already running finishes with its old query. No cursor is reset and nothing is backfilled, so a save never triggers a paid lookback. Limitation: earlier posts are not fetched for new terms. If X was mid-way through paging a gap, the remaining older pages use the new query, so history for new terms is patchy. The editor says "Changes apply to future polls. Earlier posts aren't backfilled for new keywords." Saving never writes a cursor. Rejected: resetting the X cursor, and an opt-in lookback.
- **On a live project, the project's keyword columns are the truth; the suggestion table is the inbox (Codex's call).** Found in the S1 browser check: the setup editor rebuilt keywords from `keyword_suggestions`, so a seeded project with 11 keywords and 3 pending suggestions would have saved 1 keyword and decided 3 inbox items. The live editor loads every keyword, negative and founder handle from the project, ticked, even with no matching row. An accepted row may supply the group; otherwise the manual group is used. Dismissed suggestions show unticked so they can be turned back on. Pending-only terms stay in the inbox. Save runs under the project lock: it validates the lists and the X query, writes the columns, and changes status only for terms that changed. A removed term becomes dismissed; an added or re-ticked term becomes accepted, even if it was pending. Unrelated pending rows, row ids, positions and cost estimates stay as they are. Setup keeps its own save. "Generate suggestions" is hidden on live projects; the weekly inbox is the live path. The inbox writer in slice 5 must take the same project lock. Rejected: editing the columns only, and backfilling suggestion rows.
- **Settings S2: live sources are turned off, never deleted (Codex's call).** Ids, cursors, runs and mention links are kept. Turning a source back on resumes from its cursor, with no backfill. A source is identified by its type, plus the URL for RSS. Removing an RSS URL turns its row off; adding the same URL again reuses it. Submitted URLs are de-duplicated, and RSS rows the form doesn't show are kept. Rejected: deleting rows as setup does.
- **Each credential card has "Listen on <project>" (Codex's call).** Turning a source on needs complete credentials in the effective config; X also needs paid-start consent and a valid query. A source that is on but missing credentials can stay on or be turned off, and shows "Not polling: credentials missing"; unrelated saves still work. Saving a key creates nothing on other projects. The tick may start ticked only for a non-X source this project never had, while its first complete credentials are typed, and the user sees it before saving. A replaced or restored key never turns a source on. Rejected: credentialed sources on for every project, and rows created on every project.
- **The X poll interval is edited in the X card (Codex's call).** Same values as the Cost step, saved with the session. It grants no consent and resets no cursor. Other sources keep their intervals. Rejected: an interval on every card.
- **Clearing the saved X token turns X off on every project (Codex's call).** It needs the password, and the user is told before saving. It applies even if a .env token remains ("Use .env token; X will need to be enabled again"). Any settings change that leaves no effective X token does the same, including setup Connections and recovery: the rule lives in the shared settings write. Cursors and runs are kept. Requests already sent may finish. Other sources stay on with a "credentials missing" note and resume when their key returns.
- **One atomic save per tab (Codex's call).** Changed keys (password) and this project's source choices (session, plus X consent) save in one writeSettings transaction. The settings lock comes before project locks, and several projects are locked in id order. Everything is checked before the first write, so a wrong password, invalid query, missing consent, stale revision or missing project writes nothing. Source-only saves still work without ENCRYPTION_KEY. Rejected: separate saves for keys and sources.
- **The AI tab reuses the Connections fields (Codex's call).** Provider, model, key or Ollama URL, both prices, Test connection and TypeSafe, labelled "Applies to every project". Spend stays on the Budget page.
- **A new RSS address needs the admin password (Codex's call, after the commit security review flagged SSRF).** A session alone could add an internal URL that the worker then fetched and showed as mentions. Any save that would store a feed URL this project doesn't already have needs the admin password, in setup Connections and in Settings Sources. The check reads the project's saved feeds under the project lock and matches them by URL, the same rule used to save. One password check covers the whole save, including key changes. A wrong or missing password writes nothing. Turning a saved feed off or on, and every other source choice, stays session-only. A URL saved on another project still counts as new. Private and internal addresses stay allowed. Rejected: blocking private addresses in the adapter, and both.
- **Settings S3 routes (Codex's calls).** Edit opens a dedicated route page, as the keyword and region editors do, and Remove lives inside it. "Send a test message" only works for a destination typed in full, because saved destinations never reach the browser. The route row reads like the prototype ("Bug · relevance ≥ 80 · all sources · mention issues only"). A route with no relevance floor keeps none through edits; a blank Minimum relevance means every relevance, and new routes start at 70. Blank destination fields keep the saved value; a new kind needs a full destination.
- **No fake output routes in the local database (Codex's call).** Routes have no off switch, so a demo route is a live delivery target, briefs included. Realistic route examples belong in test fixtures and design captures, not in the local data.
- **Settings S4 calls (Codex's).**
  - **Brief tick:** `BRIEF_TICK_MINUTES` is infrastructure config, an integer from 1 to 60, default 15. A brief can arrive up to one tick, plus queue time, after its send time.
  - **Default schedule:** one "Use the .env schedule" choice. When on, the env values show read-only and Save writes three nulls. When off, all three values are saved. Stored data that mixes null and custom fields shows the merged schedule in custom mode. A schedule-only save needs the session. Combined with SMTP changes, it is one password-protected save.
  - **Timezone:** a select of `Intl.supportedValuesOf('timeZone')` plus UTC, checked on the server with the same rule as env.
  - **Commits:** S4 splits into S4a (columns, config, worker tick, Brief tab with SMTP and the Briefs "Schedule" link) and S4b (Security tab).
  - **Ready step:** for drafts it keeps showing the env schedule.
  - **Missed times:** a send time that doesn't exist on a DST day becomes due at the first valid local instant after the gap (New York 02:30 → 03:00). A repeated time uses the earlier occurrence. The window is the 24 hours before the scheduled instant. No backlog of missed dates is built. Delivery retries run every tick.
  - **MCP dialog:** shows placeholders only.
- **Submitting a protected value always asks for the password (Codex's call; supersedes "an unchanged value never asks").** Found by the commit security review: because a value equal to the stored one skipped the password, a session could check guesses of saved secrets and route destinations by watching for ok versus password. Now any key in a settings save's set or clear, and any non-empty destination field or a kind change in a route edit, needs the password. writeSettings and the route action check the password before they decrypt, merge, compare or validate anything secret, and a refusal writes nothing. Equality is used only after the password, to skip a pointless write. An empty settings request, and a route edit that leaves the destination blank and the name, filters and briefs unchanged, still save with the session.
- **A brief due just before midnight is not lost (Codex's call; refines "no backlog").** Each check builds the most recent scheduled time if it has passed and has no brief yet. That is today's time, or yesterday's if it passed less than two checks ago (`2 × BRIEF_TICK_MINUTES`), so a 23:59 brief caught by the 00:00 check keeps its own date and window. Older missed days are never built, so a restart after downtime still builds at most the latest due brief. A failed build no longer stops retries of a project's earlier unsent briefs. "AI" is the tab label; the SMTP card has no test button.
- **Settings S4b security tab (Codex's calls).** The MCP dialog shows the README's commands with placeholders only. It links to the guide at the repository's README, using the URL derived from the git remote, and names the README section for offline installs. It is up to 640px wide so the commands stay readable, and long commands scroll inside their box. A missing or refused clipboard shows "Couldn't copy" and nothing fails silently. No new automated tests: the tab adds no decision logic.

## 2026-10-15: Weekly keyword suggestions (slice 5, Codex's calls)

- **Discovery is a weekly LLM scan of the project's relevant posts.** It samples classified originals from the last seven days with relevance at or above `BRIEF_MIN_RELEVANCE`. Post count, text size, tokens and suggestion count are bounded by config, and post text is wrapped as untrusted. Each paid call is budget-reserved. Each suggestion must cite supplied mention ids, and its term must appear in a cited post; invented terms or ids are dropped. Groups are limited to nicknames and brand terms, hashtags, misspellings and handles: no negatives and no inferred founders. Under the project lock, terms already active, pending, dismissed or accepted are filtered out case-insensitively. New rows append positions after the stored maximum and keep their evidence ids. The card's "why" line comes from the evidence facts, not an LLM rationale. Rejected: extracting tokens in code.
- **No made-up cost estimates (refines the roadmap's "estimated extra cost").** Matches in posts already fetched can't show how many extra posts a new term would bring in, so no marginal cost is computed. Cards say "Extra X cost not estimated". In the inbox, the optional consented X preview of the whole proposed query (same budget and 5-per-hour limit) can be run, labelled as the estimated total query cost. It never runs during discovery, on page load or on accept.
- **Discovery runs once every seven days per live project.** It runs on its own job and worker, so it can't delay or fail briefs. Each project has a `suggested_at` time and a lock that prevents duplicate paid calls. `suggested_at` moves forward only after a completed scan, including scans with no posts or nothing new, never after a provider, budget or infrastructure failure. A provider that isn't available makes no call.
- **Accept and dismiss work by suggestion id, with the session.** Accepting rechecks the pending status and the project's current keyword columns under the project lock. It validates the term, capacity and the X query, then adds the one term and marks the row accepted, all at once. Dismissing marks the row dismissed and never deletes it. If a card was already resolved, the user is told and the card refreshes.
- **Source evidence opens a dialog** listing the stored mentions (author, source, date, excerpt), with links to their feed detail. Missing evidence says so honestly.
- **Two commits.** 5a: the schema, discovery and the job. 5b: the inbox page, nav count, accept, dismiss and evidence. Dates show as "Suggested <date>" from stored metadata.
- **Accepting a suggestion (Codex's calls in the 5b review).** Only nickname, hashtag, misspelling and handle suggestions can be accepted; older founder and negative rows can only be dismissed. Handle-shaped terms must pass the shared handle rule. The list limit counts keywords, negatives and founder handles together, with the same case-insensitive identities as the Settings editor. An already-active term is marked accepted without taking another slot. Evidence is shown for live projects only. The X preview label says it estimates the whole query.
- **T11 closeout (Codex's call): the four carried gaps are fixed before T11 is marked done.** Each gets its own reviewed commit.
  - Spend overrun: a settled cost above the reservation is recorded in full instead of throwing.
  - Budget page: it honours `?project=`.
  - Ready step: it shows the last explicitly requested preview, with an honest "not previewed" or stale state, and never makes a paid call.
  - Settings blob: the ciphertext is bound to its purpose and row (AAD), after a reviewed envelope and upgrade plan.
  - Redis recovery: verified by a maintenance-only script that rebuilds counters and schedulers without starting any job consumers.
- **Settings blob bound to its purpose and row (Codex's call, closeout gap 4).** The settings row uses a `v2.<iv>.<tag>.<data>` AES-256-GCM envelope with the authenticated data `openlisten:settings:v2:instance`, built from shared constants and supplied by the code, never read from the ciphertext. Saves and resets always write v2. The normal reader accepts v2 only; unknown versions fail closed. `upgradeSettings` is the only place that opens a v1 settings row: under the settings lock it re-reads the row, decrypts, validates against the settings allowlist and replaces only the ciphertext, keeping values, revision and `updated_at`. Concurrent upgrades serialize and only the first re-seals. A corrupt, invalid, wrong-key or keyless v1 row is left untouched and unreadable. The worker upgrades before its first config read and before any consumer starts; the web upgrades once per process before its first settings read or write, so a legacy install can be edited without booting the worker. No revision bump. Limitation: this is not rollback protection. A database writer can put back an old v1 ciphertext and the next start upgrades it again; stopping that needs trusted state outside the ciphertext, which was not requested. Routes stay v1 and unbound for now; binding them is in the ROADMAP backlog.
- **The Ready step shows the last preview the admin ran (Codex's call, closeout gap 2).** After an explicit, successful preview of the saved draft, the web stores a per-project Redis record with the estimate, the sample time and a fingerprint (`xPreviewKey`, the adapter's own cache key: X config plus query). Previews of unsaved changes, previews on live projects and failed previews never write it. Ready only reads it: no preview, budget reservation, rate limit or HTTP request. Freshness and memory are separate. The estimate is shown only while the original sample is younger than `X_PREVIEW_CACHE_TTL_SECONDS`. The record is kept for `X_PREVIEW_MEMORY_HOURS` (1 to 168, default 24) from the sample time, only to say the preview expired or the query changed; an expired amount is never shown. The sample time comes from the adapter result and survives cache hits, so a click on a cached result never makes an old sample look new. Old cached values without a sample time are a cache miss. A cap change does not invalidate the record. Nothing is shown when X isn't ready, and a preview is never required to start. Rejected: reading the 15-minute adapter cache only (no stale state), and a Postgres column.
- **The X preview uses the saved poll interval (Codex's call, found while building gap 2).** `previewXAction` used to build the X config without the source's saved interval, so the sample and its cache key used the env default. The preview and Ready now build their input through one helper that passes the saved interval.

## 2026-10-15: Multi-tenant in v1 (Paul's call)

- **Multi-tenant moves into v1.** Paul promoted it from the non-goals: the app must support several workspaces with their own members, so a team (for example customer success) can log in with their own accounts instead of one shared password. The plan, work split and two-way review are drafted with Codex before T12.
- **`.env` keeps only core infrastructure.** Everything a user or admin would set (keys, providers, prices, caps, intervals, schedules and similar) moves to an interface. The exact boundary is part of the plan.
- **Multi-tenant contract (Codex's calls, M0).** docs/TENANCY.md is the canonical plan. Invite-only; only the instance operator creates workspaces; bootstrap needs an out-of-band single-use token, never first-visitor-wins. Roles owner, admin and member with one server policy table; members triage but do not change queries, spend or destinations. Opaque database sessions; `SESSION_SECRET` and the Redis session version retire. Persistent auto-generated root encryption key with env override, never regenerated for existing data. Operator, workspace and project config homes with a key-by-key manifest. Budgets stay per project. Self-hosted teams are in scope; public SaaS, billing and SSO are out. Tenant outbound requests go to public addresses only unless the operator approves a narrow exception; this ships before tenants are enabled. MCP over HTTP and stdio uses workspace tokens, and an HTTP session is bound to its token. `JEV_MODEL` and `LLM_MAX_OUTPUT_TOKENS` are workspace settings within operator bounds. Route secrets get purpose, workspace and id binding in M1 (promoted from the backlog).
- **One custom data-only migration (Codex, acting under Paul's delegated decision authority).** The tenancy backfill may be one reviewed `drizzle-kit generate --custom` migration between generated expansion and contract migrations. It only inserts the default workspace, attaches existing projects and copies the settings ciphertext with provenance. It is not a general exception: all schema changes stay generated. Rejected: a two-folder runner, a nullable-forever `workspace_id`, rewriting old migrations.
- **Rollout gate (Codex's call).** Until M9, creating a second workspace, non-operator admin activation, invitations and tenant MCP tokens are refused in code. Interim builds are operator-only.
- **Work split (agreed by Claude and Codex).** Claude: M1, M3, M5a, M5b, M6. Codex: M2, M4, M7, M8. M9 is coordinated, but each change has a named author and the other agent reviews it. The author never approves their own slice. T12 and T13 wait for M9.
- **M1 schema and seam (Codex's calls, before generation).** A metadata-only `instance_state` row records `bootstrapCompletedAt`; bootstrap is never reopened by counting users. `account_tokens` have closed purposes (`bootstrap`, `legacy-claim`, `password-reset`), `revokedAt`, a reset token always names its user, and only one live bootstrap or legacy-claim token exists at a time. `legacy-claim` is issued by a local command; `ADMIN_PASSWORD` is never read at runtime. MCP tokens expire (90 days by default, no never-expiring option) and carry a closed scope list. Security events record a server-resolved target type and id, never free text. Critical closed domains get generated database checks. Principals are a discriminated union: a session principal (may be operator) or an MCP principal (creator, token, workspace, scopes, never operator). Route secrets are re-sealed in place inside one locked transaction, so no legacy column is needed. The backfill's settings copy fails on a mismatched existing row instead of ignoring it. Readiness is two levels: global schema and gate readiness, and per-workspace readiness (active, settings and routes bound), so one broken workspace never blocks the others. `DEFAULT_WORKSPACE_ID` identifies the upgraded workspace only, never authority or a fallback scope.
- **M1 bridges (Codex's calls).** Until M3, the web resolves the workspace from the persisted project it is working on (never a default or first workspace) and re-binds it before settings use; this routes the request and does not authorize it. New setup drafts go to the only workspace, refusing when there are zero or several. Until M6, the worker requires exactly one workspace, re-binds it and refuses to start consumers unless it is ready. The custom backfill is a plain `INSERT ... SELECT`; an unexpected existing row aborts the migration batch, which Drizzle runs in one transaction, so nothing is half-applied. M3 and M6 acceptance requires removing these bridges.
- **Workspace state and recovery (Codex's calls, M1 review).** Readiness is computed fresh, never cached: the settings row and every route are decrypted with their own workspace and id context and validated (routes against the real output config schema, injected into core). A `v2` prefix proves nothing, and a failing envelope is never re-sealed. States are ready, locked, settings-unreadable, routes-unreadable, suspended and missing. Locked is a restricted maintenance state, not an ordinary one: no stored-secret reads, connection tests, previews, suggestions, Start listening or route writes, and free-source saves never use credentials, not even `.env` ones. Ordinary actions refuse before any no-op shortcut, network call or write, and recheck the state under the settings lock (settings lock before project lock). Recovery is explicit and password-confirmed: settings reset only for damaged or unreadable settings (route problems never authorize it), and route removal works for unreadable routes, without a key, for drafts and live projects. Suspended allows nothing. The MCP Linear tool refuses unless ready and never re-binds. The worker holds a locked workspace paused for the life of the process. Live refresh of state and suspension in the worker is M6.
- **Settings layout and permissions (Codex's calls).** One Settings destination with two named groups. "This project": Project, Sources, Routes, Brief. "Workspace": Connections, AI, Email, Defaults, Members, MCP tokens. Wide screens use grouped vertical navigation; phones and tablets use a labelled section picker, and the selected section and its scope stay visible. Caps stay on Budget, linked from Defaults. Workspace Email (brief delivery) is separate from Instance system email (invites and resets). A separate operator-only Instance area holds Workspaces, System email, Network exceptions, Region packs, Prices and Advanced; it lists workspaces as metadata only, with no way to open one as admin. Sidebar: workspace label first (plain text when there is only one), project switcher beneath; switching workspace clears project-specific state. The footer shows the user's email, workspace role and an account menu (Account, Instance for operators, Sign out). Permissions: members read safe project settings and budgets without a Save row, with the visible line "Ask a workspace admin to change these settings."; paid controls they can see stay disabled with a visible reason; handle, reopen and relabel stay available; members cannot enter a draft wizard. Connections, AI, Email and Defaults are hidden from members; Members is owner-only; MCP tokens are admin and owner; Instance is operator-only. Hiding is never the enforcement: direct links get a server-side forbidden. Admins cannot invite or change roles; owners can. Availability states (locked, unreadable, suspended) never grant anything; recovery still needs the right role and password.

## 2026-10-15 — M2 review decisions (Codex, delegated by Paul)

- **Paid-action capability.** `spend` is separate from project/settings management. Paid previews, paid keyword generation, suggestion accept/dismiss and enabling X require a current admin/owner session; compound changes also require their configuration capability. MCP has no spend scope. Consent, caps, step-up and egress checks remain separate requirements.
- **Activation gate.** `tenancyEnabled()` is a callable code policy, closed until M9's reviewed isolation/egress completion. Core login enforces it once; the web login does not re-resolve/revoke an already-authorized core result. Interim requireSession retains its operator-only bridge for M3/M9 to replace.
- **Origin rollout.** M2 adds explicit APP_URL Origin checks to account mutations and password step-up. The existing non-account action boundaries retain Next's built-in Server Action Origin/Host check temporarily. M3 must add explicit shared Origin checks with actor/workspace authorization at every mutating boundary (including paid previews), with rejection tests, before M9 can activate tenants. The M2 documentation must not claim those existing boundaries already have the explicit check.
- **Attempt lockout and recovery.** Keep the identity/address/instance ceilings; increasing them or trusting caller-supplied addresses would trade away resource protection. Successful attempts return only their own reservation. Add an operator-local `pnpm accounts:unlock email [trusted-client-address]` to clear current-window login/bootstrap identity/global counters, the matching step-up counters and the reset global allowance, with optional address counters. It never logs in, changes a password, issues a token, reopens bootstrap, clears other users' identity counters, or flushes Redis. Deliberate remote exhaustion can still recur; restrict exposure/rate-limit at the trusted proxy during an attack. CLI access is the break-glass authority, not a public unlock endpoint.
- **Client address.** Next Server Actions provide no authenticated peer socket address. With TRUSTED_PROXY=false, never trust X-Forwarded-For: identity/instance limits remain active, address limits are unavailable. A configured trusted proxy must overwrite forwarded headers; production deployments needing address limits must use it. Password change and reset pass the same trusted address helper as login/step-up. No anonymous request-supplied address bypass.
- **Claim purposes.** Bootstrap and legacy-claim deliberately grant the same first-owner authority under the same locally issued, expiring, single-use token and durable completion guard. The local operator chooses the label; the public endpoint never infers fresh-vs-upgraded status or grants authority from an install-state guess. There is no new reliable provenance bit requiring a state split, and no security privilege difference to justify one. Neither purpose works after bootstrap completion.
- **Password work and recorded parameters.** Password work for login/bootstrap/change/reset runs outside account transactions. Short write transactions recheck the current hash, user/session and live claim/reset token before committing. Hash concurrency and its waiting queue are bounded. Readers derive with the stored versioned N/r/p after a bounded schema check; writers retain the pinned current defaults. Limits are a reviewed security policy, not values taken unchecked from a hash.
- **M3 web scoping (Codex's calls, M3 plan review).** Capabilities per operation: read for pages and evidence; triage for handled and relabel; manage-project for product, keywords, region, project and query edits; spend plus the configuration capability for paid previews, paid generation, accepting or dismissing suggestions and enabling X (including Start listening and X consent in settings saves); manage-routes for route saves and tests; manage-settings for connections, reset and connection tests. Lowering a cap needs manage-settings; raising one also needs spend and the password. Members see settings pages read-only instead of a 404. The workspace cookie is a preference only; the default is the first active membership by name, then id. Switching workspace clears the project cookie; actions authorize their explicit target ids again. Actions name their target explicitly and never take the workspace from the cookie. Writes recheck authorization after their last known long wait (provider call, project lock, settings lock), without locking membership rows, and a refusal at that check rolls back the whole transaction. In-flight model (Codex's call, delegated by Paul): a revocation committed before the final check refuses; one committed after it does not cancel the admitted operation, with no promised window; new requests always revalidate. Rejected for M3: blanket FOR SHARE on membership and session rows. M4 may design stronger serialization if it needs it. Connection and route tests keep the instance-wide ceiling and add per-workspace buckets at the same limits, reserved together in one atomic Redis step so a refusal consumes nothing. Same limits mean the per-workspace bucket rarely refuses first; noisy-neighbour fairness is left to M6/M9. Env-only Defaults stay hidden until M5a. The transaction-aware password step-up seam stays for M3.
- **M3b UI scope (Codex's calls).**
  - **Workspace switcher:** shows active authorized memberships only. One membership renders as a plain label. The footer shows the role for the resolved workspace, never operator status as a role.
  - **Instance:** stays out of the account menu until its page works.
  - **Successful switch:** goes to the section root and drops entity, query and draft ids. Stateful forms remount by workspace, project and revision.
  - **Failed switch:** keeps the form, shows a recoverable error, and blocks duplicate submits.
  - **Grouped Settings:** splitting Connections, AI and Email keeps their atomic save, revision, password and unavailable rules. Project Brief holds only the schedule; workspace Email holds the email fields.
  - **Members:** see project settings and editors read-only, with no mutation controls. Paid controls stay visible but disabled, with a reason. Admin-only workspace sections are hidden for members and return not-found on direct access before any data loads.
  - **Suspended workspaces:** never admitted to ordinary pages just to show a notice.
  - **Locked or unreadable workspaces:** recovery controls appear only to roles that can use them. Members see the status, never recovery controls or secrets.
- **M3b port conflicts (Codex's calls).**
  - **MCP setup guide:** hidden until M7. It describes whole-database stdio and the instance-wide bearer token, so showing it under Workspace would imply isolation that M7 has not built. The obsolete Security tab is removed. The README keeps its operator instructions, labelled as the pre-cutover legacy interface.
  - **Connections and Sources are two explicit saves.** Connections saves credentials only. Sources turns on a source only when usable credentials are already saved, and nothing turns on automatically. X still needs its paid-start consent and the spend capability. The setup wizard's combined Connections save stays.
  - **Spend meter:** the sidebar keeps the X spend meter and listening count for the resolved project. They are hidden when no project resolves, and the previous project's values are never shown.
- **M3b review calls (Codex).**
  - **Member editor links:** a member's keyword, region or route editor link redirects to the read-only Project or Routes section, keeping the explicit project id.
  - **Instance-email note:** left out until instance email exists.
  - **Test buttons:** there is no paid X test and no SMTP test.
  - **Theme toggle:** keeps showing the target theme.
  - **Members never receive workspace settings data:** read-only views load project-only data and a status, not the settings DTO.
  - **Project switching follows the workspace rules:** the action returns success or refusal; only success navigates to the section root; failure keeps the page and shows an error.
  - **Saving keys:** Save is hidden on Connections, AI and Email whenever keys can't be saved (locked, unreadable, no key).
  - **Tests:** Codex signed off the design and flows, so behavioural tests were written during M3b.
- **M4 screen calls (Codex, after Claude's prototype review).**
  - **Members list:** shows email only, with no name column.
  - **Invite replacement:** a new invite for the same email cancels the old one automatically.
  - **Leaving a workspace:** lives only on Account, for every role.
  - **Roles:** invitations and Change role offer Member and Admin only. Transfer is the only path to owner; it promotes the target and makes the acting owner an admin.
  - **Expiry:** invites expire after 7 days.
  - **No email sent:** links are copied once, because system email doesn't exist yet.
  - **Owner changes while the gate is closed (Codex, M4 review):** transfer to a non-operator and an owner demoting themselves are refused. Removal, demotion and leave must keep at least one enabled operator owner, so an owner who can't sign in never counts as the remaining owner. Once M9 opens the gate, every enabled owner counts. Operator-to-operator transfer stays allowed.
- **M5a settings out of .env (Codex's calls on Claude's plan).**
  - **Workspace storage:** non-secret workspace settings get a plain, validated jsonb column beside the sealed secrets, with one revision and one atomic save across both. Mixed values are split by an exhaustive key manifest. Endpoints, models and prices keep their password step-up even though they are stored plainly.
  - **Operator storage:** plain validated JSON, plus separately bound sealed system SMTP secrets. Operator status never grants workspace reads.
  - **Import:** an explicit, idempotent local CLI with a names-only dry run. The worker refuses consumers until the completion marker exists and never imports by itself. One transaction covers operator settings, workspace settings and the marker; failures roll back and don't mark complete. Existing stored settings beat legacy env. Only env keys actually present are imported, keeping 0, false and empty. Reruns never replace data. A missing key with existing sealed data leaves the import incomplete with recovery instructions. Product env keys left afterwards are ignored with a names-only warning.
  - **Poll intervals:** a nullable source interval means "use the current workspace default", and existing values stay as explicit overrides (generated migration, no guessed backfill). One resolver serves scheduler, poller, previews and UI. The UI offers both pinning and "Use workspace default".
  - **Limits:** operator limits are typed per key and include minimums, since shorter poll intervals mean more work. An out-of-bounds save is refused with a field error. A later lowered limit caps the effective value but keeps showing the stored request.
  - **Encryption key:** generating it automatically waits for T12, and nothing ever replaces a key for existing ciphertext.
  - **System email:** M5a may add configuration and status only. Sending, SMTP tests and invite delivery wait for M5b's outbound enforcement, and M4's copy-once links keep working.
  - **Slicing:** M5a-1 (core, readers, import) and M5a-2 (UI) are separate uncommitted handoffs. Core boundary tests are authorized now.
- **M5a operator limits and prices (Codex, confirming Claude's table).**
  - **Operator limits and their fresh-install defaults:**
    - X cap max $100; LLM budget max $100.
    - Poll interval floor 5 minutes, applying to ordinary, X, surge and per-source intervals.
    - Brief max mentions 500; brief lookback 30 days.
    - Suggestions: 200 posts, 2000 characters, 20 terms.
    - X preview: 100 results; sample window 10080 minutes.
    - LLM output tokens 64000, never below 256.
    - Allowed Jev models: the pinned current one.
  - **Bounds:** every limit stays inside the hard schema bounds. There is no operator relevance cutoff.
  - **The $100 maxima are operator bounds, not new spending defaults.** Workspace and project defaults stay $10 X and $5 LLM. The maxima apply per project, everywhere a cap is used: Budget UI, reserve, settlement, previews and surge.
  - **When an operator lowers a limit:** stored requests are kept, both requested and effective values are shown, and a new out-of-bounds save is refused rather than clamped.
  - **Import never adjusts limits to fit data.** It doesn't raise a limit to fit an old value or discard the value. An imported value outside the limits stops the import with a key-name problem until the operator chooses a limit. The marker stays unset.
  - **Prices:** workspace override, then operator catalogue, then code default. An explicit zero stays zero, and an absent optional LLM price never becomes zero. Every override or clear needs step-up. Switching provider or model never writes or erases price overrides. The UI shows each effective price and where it comes from.
  - **Jev models:** the operator sets the allowed list, with no floating "latest". A legacy model outside the list needs an explicit choice at import. Removing a model makes an affected workspace's config invalid rather than swapping in another.
  - **Secret/plain split:** exactly SECRET_SETTINGS_KEYS are sealed; every other workspace key is validated plain JSON, with no unknown-key passthrough. Members never see raw settings.
- **M5a before the import runs (Codex's call).** Until `pnpm settings:import` completes, effective config returns `import-required`, never a default config, and there is no legacy env fallback. The CLI is the only initializer, and web requests never import or initialize.
  - **Reads:** authorized users can still read stored mentions, briefs and recorded spend. Pages needing effective config show an "unavailable until settings upgrade" panel.
  - **Writes:** ordinary product writes are refused centrally, with no writes, reservations or network calls. Sign-in, sign-out, account recovery, session revocation and workspace selection keep working.
  - **Notices:** the operator sees "Finish the settings upgrade. Run pnpm settings:import on the server." Other users see "Settings need an upgrade. Ask the instance operator to finish it."
  - **State:** the import state is checked on the server on every request, never cached.
  - **Tests:** a shared explicit post-import fixture initializer, built on the real initializer, is used instead of importing automatically in `createTestDatabase`. Pre-import databases stay possible for migration and import tests. Tests that stub product env keys are rewritten to store invented settings.
- **M5a-1 review calls (Codex, 16 Oct 2026).**
  - **Config reads vs strict actions:** `readyConfig` reads effective settings when the workspace is `ready` or `routes-unreadable`, after normal authorization. A broken route never makes valid spending limits unreadable, so budget display, cap edits and schedule reads use it. `runtimeConfig` stays strict for outbound, credential and route actions. Missing, suspended, locked and settings-unreadable stay refused, and the read never initializes anything.
  - **Operator health:** operator-owned values and limits are validated on their own. A workspace's Jev model is checked only after layering, so removing a model invalidates only the workspaces that rely on it.
  - **Import and stored operator data:** an unmarked operator row is merged with stored values winning over env, keeping its limits and secrets. The operator needs a documented, validated local way to supply limits and the Jev model list before import. Bounds are never raised automatically. Dry run and the real run produce the same plan; a failed run writes nothing.
  - **History stays visible:** saved briefs and recorded spend stay readable before import and with unreadable settings. Only the schedule, caps and projections show as unavailable.
  - **No writes from reads before import:** ordinary page reads never split or re-bind the legacy settings row; the import CLI owns that change.
  - **Mutation gate:** ordinary mutations are gated explicitly on a healthy imported operator config, not inferred from capability names (Leave uses the `read` capability but deletes a membership). Auth, recovery, logout and read access stay open. MCP writes use the same rule.
  - **Handle-check script:** `packsCheckHandles` resolves its project's workspace, requires imported usable config and uses the same caps, credentials, prices and packs as other paid work.
  - **Claude's eight calls:** the CLI decodes recognized legacy rows under its locks (no unbound fallback); env prices go to the operator catalogue only, keeping stored overrides and explicit zero; reset clears options and secrets, and M5a-2 must name that full effect; operator-invalid is attributed only for operator-owned values; web boot validates infrastructure only, with operator packs validated when loaded; the env and docs cut is approved; tests use the real importer and invented settings.
  - **Follow-up before M5a-2 sign-off:** briefs list, empty state and permalink show the project's effective schedule (its override, else the workspace default), with a regression test.
- **M5a-1 re-review calls (Codex, 16 Oct 2026).**
  - An explicit, validated `--limits` file overrides a stored limit on the first import only. Stored operator values still beat env, absent choices stay absent instead of pinning defaults, and after the marker the import is a no-op, never a settings editor.
  - Accepting an invitation is a membership mutation and waits for a healthy imported operator config. Inspecting one stays a pure read.
  - `verifyProjectHandles` audits every pack directory in the checkout (`packCodes()`), separate from runtime `REGION_PACKS`. It charges only the named project's bounded X budget with its workspace's saved credentials and prices.
  - `design/redesign-calm/` is imported design reference material and is excluded from Prettier by a narrow `.prettierignore` entry; production code is never excluded.
  - A fork's test run printed a TypeSafe API key from Paul's `.env` in its own session output (16 Oct 2026). The value is in no file or diff. Fixtures now pass infrastructure env only. Rotation is Paul's to confirm.
- **M5a-1 final behaviour calls (Codex, 16 Oct 2026).**
  - **Leftover env warning:** names only, never values. Web boot can run before the import, so it says "Product settings in .env are not used at runtime. Run pnpm settings:import before removing legacy settings." The worker (which only runs after import) and a successful import may say the keys are ignored and can be removed. A dry run never implies the import finished.
  - **Missing key at import:** "Set ENCRYPTION_KEY and retry. If saved settings exist, use the key that sealed them." Never suggest a replacement key for existing ciphertext.
  - **Interval floor:** refusals happen before any write. An unchanged stored interval below a later-raised floor may stay stored as the request; a new explicit choice below the floor is refused.
  - **Interval intent:** saves carry an explicit, server-validated intent: a number pins (even if equal to today's default), null follows the workspace default, and untouched or unrelated saves keep the existing choice. No equality heuristic.
  - **Empty env values at import:** field-specific. A blank that its field parses to "unset" is omitted; a blank with a valid meaning (for example a $0 cap) is kept; a blank its field rejects refuses the import by key name. A positive default is never substituted silently. Stored values still win.
  - **`instance_settings.secrets`** stays in migration 0021 as the agreed M5a-2 storage. The M1-M3 ROADMAP ticks stay in this commit as documentation reconciliation.
  - **Operator CLIs:** `routes:add` and `project:founders` check for healthy imported operator settings before writing.
  - **Tests:** no test spreads the full `process.env` into inputs. Real database and Redis URLs may be passed; every other secret is absent or invented per fixture, and assertions never dump a whole live config.
- **M5a-2 screen calls (Codex, 16 Oct 2026).**
  - **Extra fields:** brief lookback in Daily brief, preview sample window in Suggestions and cost previews, effort, output tokens and summary relevance in AI, Jev model and label confidence in the TypeSafe group. Units and the real operator bounds are shown. The Jev model is a select from the supported list; a stored model that was removed stays visibly unavailable until a supported one is chosen. Hidden provider fields keep their stored values on unrelated saves. Effort follows current provider capability.
  - **Instance · Limits** sits after Prices with every limit and its hard bound. Before saving a reduction it shows how many workspaces and projects become restricted; stored requests are kept. Removing a Jev model names how many workspaces would have unavailable AI configuration. Only aggregate counts are shown to the operator. A revision conflict asks for a reload.
  - **Prices:** "AI input/output per million tokens", explained as catalogue defaults for estimates. Workspace overrides win, including zero. Requested, inherited and effective values and their source are shown; clearing inherits, a typed zero is explicit. No per-provider storage.
  - **Advanced:** every operator key, in six collapsible groups with labelled buttons, keyboard access and error counts; a server error opens and focuses its group. Human labels with units, exact key as secondary text. No raw JSON editor; saving one group never changes others.
  - **Step-up:** Defaults needs manage-settings, plus spend and the user's own password when a default cap or budget effectively rises (including a reset that raises it). Other Defaults fields need only the session, within bounds. A server-side Defaults allowlist keeps prices, credentials, provider, model and endpoints out. AI protected edits keep step-up on submitted fields. Every Instance write needs a live operator and the operator's own password, with authority and revision rechecked under the settings lock; the password is verified before any transaction and its snapshot rechecked after locks. Reads never return secrets. Saving an unchanged form does not bump the revision.
  - **Nav and mail:** Network exceptions is hidden until M5b. System email is configuration and status only ("Not used yet. Invitations are copied as links."), with blank-keeps-saved, explicit clear, password protection and instance-bound encryption. Workspace brief SMTP is never used for account mail.
  - **Instance for non-operators:** the account menu omits it; a direct URL shows the generic forbidden state after sign-in, refused before any instance loader runs. Tests prove the loaders and writes are not called.
  - **Disabling a pack in use:** allowed, with the affected-project count shown first and a warning that those projects continue without it. Project pack codes are kept so re-enabling restores them. The change applies on the next config refresh, and the UI does not claim it is instant.
  - **Acceptance:** an explicit "Use workspace default" control, requested versus effective text for intervals, caps and defaults, no pinning on untouched saves, and reset copy naming keys and workspace defaults (never instance or project data). Corrupt stored settings are never replaced by an empty baseline during a save.
  - **Tests:** backend authorization, step-up, conflict, secret preservation and bounds regressions are written with the server actions; UI tests wait for sign-off.
- **M5a-2 review calls (Codex, 16 Oct 2026).**
  - **Defaults writes follow the M2 pattern:** the password is proven before the transaction (`proveStepUp`), and under the settings lock the action rechecks the proof, manage-settings, and spend when the locked change is a raise. A workspace admin's own password proof does not need operator status.
  - **Raise detection uses one locked snapshot** of operator and workspace settings inside the writer, never config captured earlier. A newly detected raise without a valid proof returns `password` and changes nothing.
  - **Clearing a lower override to a higher inherited default is a raise.** The form shows and sends the password whenever the server asks for it, explaining it as a default increase.
  - **Impact confirmations** apply only to the exact proposal they described: any edit dismisses the confirmation, and edits are disabled while a request is pending. `acknowledged` is validated as a boolean at the boundary.
  - **Removed Jev model:** keep the paused behaviour in this slice; unrelated workspace saves may refuse until an admin picks a supported model in AI, and that repair path stays reachable.
  - **Captures:** the non-operator Instance state is covered by server tests while the gate is closed (never opened for a screenshot). The X default and below-floor control and the full reset copy are captured on the review DB with invented credentials and damaged data. The UI behavioural test gate is open for this slice.
- **M5a-2 residual call (Codex, 16 Oct 2026).** Every Defaults save rechecks manage-settings under the lock, empty saves included, because an empty save can still stop X sources when no X token is saved. Client decisions are tested where production uses them: `defaultsPasswordAsked` drives both the Defaults password field and what is submitted, and `instanceSaveReducer` holds the confirmed proposal, dismiss-on-edit and pending lock used by the instance save hook. DOM component testing is a separate future task; M5a-2 adds no DOM dependencies.
- **M5a-2 final-pass calls (Codex, 16 Oct 2026).** The Budget cap editor starts from the saved request (`requestedUsd`) when the operator maximum holds it lower; an unchanged save is a no-op, so a later higher maximum restores the request. A cap change counts as a raise only when the enforced cap goes up. Moving the AI and Connections saves (draft and live) from transaction-time `passwordGate` to `proveStepUp` before the transaction plus `stepUpHolds` and live authority under the lock is a separate hardening task, taken right after M5a-2 and required before M9 activation.
- **Step-up hardening calls (Codex, 16 Oct 2026).** A shared `stepUpGate`, built once per action after Origin, input and initial authority checks and before any transaction, proves the password at most once and is bound to the server-resolved action context and this request's session. Its `holds(db, capabilities)` rechecks the same proof (same session, user and password hash) and live workspace capabilities. Locked writes call it after the final lock wait and before any mutation. Outbound test actions call it without locks immediately before the request; they open no transaction. `changeCaps`, route saves, route test, settings reset, connection test, Connections and settings tabs all move to it; lowering a cap still needs no password, and protected fields need proof even when equal to the saved value. Workspace admins prove their own password; operator status never substitutes for membership. `passwordGate` and `confirmAccountPassword` are deleted once unused. A separate reviewed commit.
- **Cap snapshot lock order (Codex, 16 Oct 2026).** Budget edits and setup Cost take locks in one order at the outer transaction boundary: the instance settings lock in shared mode, then the workspace settings lock, then the project row. Effective config is resolved after the settings locks and governs both the cap decision and Cost's interval floor; the pre-transaction config is only a preliminary refusal, and an unreadable fresh config refuses atomically. Operator saves keep their exclusive instance lock and workspace saves their workspace lock. Shared lock helpers, no raw lock keys; no hashing or provider calls under these locks. A separate commit after the step-up hardening.
- **M5b network policy calls (Codex, 16 Oct 2026).**
  - **Transport:** undici, exact-pinned after a recorded vet (publisher and provenance, date, engines, dependencies and install scripts, advisories), using its supported dispatcher and connector APIs; no home-made fetch stack.
  - **Ports:** HTTP 80 and HTTPS 443, SMTP 25, 465 and 587; any other port needs a narrow exception even for a public address. Always-refused addresses can never be excepted. SMTP requires verified TLS (implicit TLS or required STARTTLS, never opportunistic) before credentials or content, with certificate and SNI checks against the original host while the address is pinned.
  - **Plain HTTP:** stays for public RSS and generic webhooks, with the existing password rule and a visible insecure-transport mark; no credentials ever go over public plain HTTP and the webhook signing key is never sent. Credentialed vendors stay HTTPS. Local http Ollama is an explicit exception tied to workspace, host, port and address.
  - **Scope follows whose work it is:** Bluesky polling and pack handle checks use the workspace scope even though the service URL is operator-set; system email uses the instance scope; brief SMTP stays workspace-scoped. An instance exception never authorizes tenant traffic.
  - **Localhost Ollama** is refused until the operator approves a narrow workspace loopback exception, with clear AI-tab copy; no automatic localhost allowance.
  - **Seam:** validate the canonical URL and any literal address at dispatch as well as every DNS answer a connection uses, including alternate IPv4 spellings and mapped IPv6, with no separate lookup followed by an unguarded reconnect; keep TLS hostname validation; ignore SDK env base URLs and proxies. Address classes follow a documented, tested IANA special-purpose list, refusing unsupported transition encodings and known metadata addresses. Existing `redirect: 'error'` and `'manual'` callers keep their behaviour; bounded redirects only for permitted public, uncredentialed read families; none for credentialed or exception destinations; no HTTPS-to-HTTP downgrade; intermediate bodies cancelled under one overall timeout. Dispatchers are isolated by scope and policy generation, bounded and closed, with no keep-alive for exceptions and current policy applied before each request.
  - **Exceptions table:** an explicit scope column (workspace or instance) with database checks, never a magic id; exact host, scheme, port and address by default; any CIDR limited to allowed private ranges with its breadth shown. No wildcards.
  - **Lint confinement** covers fetch, globalThis.fetch, node:dns, node:net/http/https/tls and their bare aliases, allowing only infrastructure and test fixtures. Production wiring in M5b-2 defaults to zero exceptions until M5b-3 persists them; no env bypass or dev exception.
- **M5b-1 review calls (Codex, 16 Oct 2026).** Redirects are followed only for an explicit, trusted request purpose of uncredentialed GET or HEAD reads; any credentialed request (declared by the caller, not inferred from header names) refuses every redirect, same-origin included; non-read methods never follow; the body, exception and downgrade guards and the original `redirect: 'error'`/`'manual'` behaviour stay. Public-path coverage uses a test-module-scoped harness around the real policy, pool and redirect code; production tables and options never let loopback count as public. A checked-in throwaway certificate for `pinned.test` is accepted as test-only material. The SMTP adapter (pin once, original host for SNI and certificate, 465 implicit TLS, 25/587 required STARTTLS on the same socket, explicit TLS mode for exception ports) is built as its own reviewable part with local fixture tests before any real send. Pools, origins, connections and scope-generation state get explicit bounds and lifecycles, without breaking streamed responses. The bundled-Node undici advisory is a separate runtime follow-up.
- **Outbound policy lifecycle (Codex, 16 Oct 2026).** The source of truth decides policy validity, never an in-memory cache. `createPolicyFetch` takes a server-side loader bound to the persisted scope that returns one validated snapshot of generation and exceptions; there is no caller-supplied generation or snapshot. Every request and redirect hop awaits a fresh load; a client that sees a different generation is refused permanently. Evicting cached connection pools only frees resources and is not revocation. A missing, malformed or failing load refuses before anything is sent, with no last-known fallback. M5b-3 increments a monotonic policy revision in the same transaction as every exception change and reads revision and rows as one consistent snapshot; an unavailable or suspended scope refuses instead of looking like an empty policy. Until M5b-3 the production loader returns zero exceptions.
- **SMTP adapter review calls (Codex, 16 Oct 2026).** Cross-origin public-read redirects forward only an allowlist of safe headers (accept, accept-language, user-agent). Closing or timing out an email transport cancels any socket acquisition still waiting on the policy, DNS or connect, under one overall deadline; a late socket is destroyed and never handed to nodemailer. The worker's brief delivery passes the project's persisted workspace scope and the zero-exception loader, and a brief with no workspace is never emailed; this minimal wiring lands with the SMTP part. `SMTP_SECURE` is removed in M5b-2 with its UI, manifest and docs, handling already-imported values so other settings stay readable; the TLS mode comes from the port, or from the operator exception for other ports, never insecure. Standard-port mapping is unit-tested; both TLS modes run end to end on exception-approved ephemeral ports. The flaky routes test gets its own per-test Redis keys, never a weaker rate limit.
- **M5b-2 wiring calls (Codex, 16 Oct 2026).** Every adapter, output and provider boundary requires an injected fetch; raw-global and SDK default transports are removed, so no production path can build an unscoped transport. SDK base URLs are always explicit (the fixed vendor endpoint or the saved, validated Ollama URL), and `*_BASE_URL` env values never redirect them. Retry and spend-reservation behaviour is unchanged. The retired `SMTP_SECURE` key is accepted and ignored on read and import and dropped on the next successful save, with no data migration; other unknown keys stay strictly rejected, and env input gets a names-only retirement notice. M5b-2 and M5b-3 land as consecutive commits; in between, internal destinations are refused with copy saying an operator exception is required and the approval screen is not available yet. Scope follows whose work it is (Bluesky and the handle-check CLI use the project's workspace). The lint guard covers fetch, globalThis.fetch, node:dns (including dns/promises), net, tls, http, https and undici with their aliases, exempting only the network seam, the infrastructure factories and tests, with no broad disables.
- **M5b-2 review calls (Codex, 16 Oct 2026).**
  - **Test egress containment:** a test-only Vitest setup guard, installed before any SDK or transport in every worker, refuses non-loopback outbound connections and default production DNS, permitting only the exact test database and Redis endpoints. It covers IPv4/IPv6, IP literals, DNS names, TCP, TLS, undici, overloads and cached or delayed lookups, never reads `.env` and never prints keys or credentialed URLs. It is proven with mocks or subprocess probes, never by calling a real host.
  - **No phantom spend:** a refusal provably made before dispatch releases its reservation; uncertain or post-dispatch failures keep conservative settlement. Provenance comes from a typed rejection at the transport boundary, not from treating every refusal as unsent.
  - **Lint:** dynamic `import()` of the restricted modules is refused too; legitimate server entry points stay allowed.
  - **Answers:** client-only HTTP export restrictions accepted. Policy-refused alerts stay retryable under the existing bounded backoff. Suggestions and the X preview get the shared refusal copy now, separate from budget and provider failures. Fixed vendor hosts are proven through a test-local resolver or connector mapping the official name to a denied address, never the real endpoint, with each distinct SDK transport covered. Missing `response.url` and `redirected` is a documented limitation; status, null-body, streaming, cancellation and abort behaviour stay covered.
- **Refusal provenance (Codex, 16 Oct 2026).** `OutboundRefusedError.dispatched` defaults to true (uncertain) and is false only when the transport proves the reservation's operation sent nothing (policy, schema, load or connector denial before the first attempt); once anything may have been sent it stays true. When walking an error's cause chain, any true marker vetoes a release, and an error carrying a real provider response is never free. Provenance is tracked per logical operation under one reservation, never shared across jobs or reusable clients; SDK retry settings stay as they are. Every reservation site is audited against its unit; existing LLM-rejection release and conservative unknown-usage settlement stay; each outcome closes exactly once and caps never rise. The plain refusal message in the UI does not depend on this accounting.
- **M5b-2 egress guard calls (Codex, 16 Oct 2026).** Errors that wrap a cause are transparent when finding a refusal's provenance. The test guard calls `syncBuiltinESMExports()` after wrapping, so named imports of `node:dns`, `node:dns/promises` and `node:tls` are guarded too; a subprocess probe proves it over recording stubs. Test children (`main.test`, `operatorCli.test`) start with `tsx --import egressSetup.ts`, proven by a probe run through each suite's spawn helper. Accepted guard limits: UDP, native addons and worker threads; no production code spawns a child or a thread. The pre-existing double settlement in `summarizeRelevant` and `draftBrief` is fixed in its own commit after M5b-2.
- **M5b-2 final-pass calls (Codex, 16 Oct 2026).**
  - **Refusal kinds:** every `OutboundRefusedError` carries a kind (`address`, `unresolved`, `redirect`, `insecure`, `policy`, plus `cancelled` for an aborted email connection), set at the throw site and kept when a refusal is re-wrapped. Provenance stays separate. `refusalOutcome` reads the kind through SDK cause chains without parsing messages. The UI has one line per kind, and only the address line points to the operator.
  - **Worker scope:** pollers and the LLM and Jev clients are built once from the sole workspace's policy. This deviates from per-job construction and is accepted only while the worker refuses a second workspace. M6 removes it (TENANCY M6 done criteria). There is no default-workspace fallback.
  - **Lint:** the guard also refuses `http2` (static, renamed, namespace and dynamic), subpaths of the restricted modules, `createRequire` or a default or namespace import of `node:module`/`module` outside `apps/web/scripts/iconsBuild.ts`, and `process.getBuiltinModule`. The guard covers TypeScript source only. Extend it before adding any `.js` or `.mjs` runtime source.
  - **Test plumbing:** the repeated `vi.hoisted` workspace-fetch mocks stay as they are in this commit. A shared fixture is a small follow-up.
- **Double-close follow-ups (Codex, 16 Oct 2026).** Two hardening cards, H1 and H2, are in ROADMAP. They are ordinary backlog items, not M9 gates. H1 keeps both errors when a provider failure is followed by an accounting failure. H2 is a design-first recovery for a settle that fails after a paid request, and it never lowers a reservation without durable evidence of the spend.
- **M5b-3 exception calls (Codex, 16 Oct 2026).**
  - **Slices:** 3a is storage, loader, mutations and wiring; 3b is the operator UI. Each is its own reviewed commit.
  - **Revision:** a `network_policy_revision` column on `workspaces` and on `instance_state`, nonnegative, failing rather than wrapping at its limit. The loader reads scope status, revision and rows in one SQL statement. Generation 0 means a scope that has never changed, and a revision never resets when the last row goes. A missing `instance_state` row is unavailable, never a synthetic generation 0. Mutations lock the scope row, check the expected revision and live authority after the wait, then change rows and bump in one transaction.
  - **Table:** an explicit scope column with a workspace check, enum, port and host constraints, and uniqueness with NULLS NOT DISTINCT. The SMTP TLS-mode and default-port rule is a DB check generated from the shared constants. Zod validates rows on load, and an invalid row fails closed. A genuine duplicate approval is a no-op that keeps the revision; an existing broader or narrower exception is never silently replaced.
  - **Wiring:** an explicit db at each construction site, with no global loader. `noExceptionsPolicy` is a test helper only. Brief SMTP reads the same real policy. Scope reads never hold a transaction across network activity, and take no hidden extra lock or second pool connection.
  - **Instance scope:** storage, loader and mutations support it, but the UI offers workspace targets only until an instance consumer exists. Tenant requests never inherit instance grants.
  - **Cleartext credentials:** an exception for a public http destination on a non-default port may admit public reads and delivery, but never credentialed requests. Cleartext credentials go only to approved private or loopback addresses, such as local Ollama.
  - **Form:** host is a hostname or IP only, canonicalized the same way requests are matched. A literal host must equal its address. A public exception on a standard port is rejected as unnecessary. A range stays within the private classes, contains the address and shows its exact size (bigint for IPv6). A range or cleartext http needs an acknowledgement tied to the exact proposal. Approval never resolves DNS or connects. The copy says requests admitted before a removal may finish.
  - **Remove and edit:** removal needs step-up, rechecked under the scope lock, and also works on a suspended workspace. There is no in-place edit. Every real change bumps the revision; a wrong proof or stale revision writes nothing.
  - **Audit:** a successful approve or remove writes a `security_events` row in the same transaction, with target type `network-exception`, the row id, and no endpoint or free text.
  - **Workspace copy:** no exception rows are shown to workspace admins. The "screen isn't available yet" clause goes only when 3b lands. The 3b port starts from the extended tenancy prototype, with paired screenshots.
  - **3a review fixes:**
    - A missing `instance_state` makes instance mutations return `missing`, and they never create it; trusted bootstrap initializes it.
    - The worker runtime records the network revision it was built at. Poll, classify, brief and suggestion jobs rebuild it when the revision has changed, keeping the low-level mismatch latch.
    - Mutation scopes require a UUID workspace id. A host that ends in a dot after canonicalization is rejected, and so is an IPv4-mapped IPv6 address (use the IPv4 address).
    - SMTP sockets canonicalize their host the same way approval does.
  - **3b port (Codex calls).** Acknowledgements are server-enforced. The action recomputes risks (private range, cleartext http) from the canonical proposal and returns `confirm` unless the acknowledgement names that exact proposal (workspace, revision, label, scheme, host, port, address, range, TLS mode) and every risk. A malformed acknowledgement is invalid, checked before proof. Core `approveNetworkException` stays acknowledgement-free. The UI offers workspace scopes only. On confirm, the password stays outside the frozen proposal; a wrong password keeps the proposal frozen, and Go back or an edit clears it.
- **M6 plan calls (Codex, 16 Oct 2026).**
  - **Slices:** M6a is the runtime registry and per-workspace state; M6b is fairness and live operator knobs. Each is reviewed, then committed separately. M9 stays closed.
  - **Registry:** source, then project, then workspace with its live status, resolved before choosing a runtime. A payload workspace is never authority. Immutable runtimes sit in a bounded LRU with single-flight builds. The cached config and its revision tuple must come from one consistent read, or be re-read after the build and retried. No locks are held across network calls. Availability is rechecked on cache hits. Failed builds stay retryable, and an older build never overwrites a newer entry. An operator revision invalidates every workspace lazily. Region pack selection follows the current operator snapshot.
  - **State:** routes-unreadable keeps pausing ordinary work (polling, classification, alerts), as shipped. Free-source operation without a key stays. A skipped suspended-workspace job never marks work delivered or consumed; that work becomes eligible on resume. Deferrals have their own bounded count and age, separate from attempts, and a recovery path. The control loop keeps running while operator settings are invalid, but admits no paid work.
  - **Fairness (M6b, design note first):** owner-token leases with atomic acquire, renew and release-by-token; fleet-wide queue concurrency as well as local concurrency; per-workspace admission in dispatch, including recovery and outbox work; contention deferrals do not consume provider attempts.
  - **Settings:** schedules, project overrides and spike, brief and suggestion settings come from each project's workspace. The encryption key is bootstrap-only. Child targets are validated against their project. One unreadable workspace never stops the others.
  - **Rebind and knobs:** `rebindWorkspace` runs lazily and idempotently under the workspace settings lock, with no cached failure. Operator knobs refresh live: global and local concurrency and scheduler intervals, with stable ids.

## M6a review calls (Codex, 16 Oct 2026)

- The worker caches only running runtimes. A deferred or skipped workspace is rebuilt on its next use, so a transient failure such as a pack read recovers without a restart.
- The runtime cache key covers the stored contents of workspace settings (value, options, legacy marker), the operator row (value, secrets, import marker) and routes, not only revisions. In-place damage or repair therefore rebuilds and revalidates.
- The deferral delay (5 min) and bound (48) stay worker constants, not operator keys. The bound is per job: a job at the bound releases its batch and the work is batched again later.
- The registry's auxiliary maps (pack sets, announced states) share the workspace LRU bound.
- M6 is not ticked until real per-family two-workspace isolation tests (poll, classify, suggestions, briefs, spikes, with zero outbound calls for suspended work) land with M6b.
- Spawned worker tests each get their own BullMQ namespace through the new infra key `QUEUE_PREFIX` (default `bull`, unchanged in production), and every child is stopped before its test database is dropped. Codex ruled this a P2 test-boundary fix for M6a, not a hardening card: with shared queue names a child could claim another test's job against the wrong database.
- Final-pass calls: a malformed deferral counter fails the job at the boundary (`.default(0)`, not `.catch(0)`), so the per-job bound never silently resets. A workspace with no classifier defers as `no-classifier`, a missing capability, not damaged settings. A poll job for a temporarily non-admitted workspace completes as `paused` (the next scheduler run tries again), and `skipped` when missing or suspended. `classifierReady` gating in `pollSource` stays. Suggestion dispatch returns early without its own log, because the sync tick owns the state log.
- Carried into M6b: `warnUnavailablePacks` still uses the pack set loaded at boot; M6b reconciles it with the current validated operator set. The five per-family test gaps and the recovery of malformed or permanently failed jobs are on the M6b acceptance checklist.

## M6b design calls (Codex, 16 Oct 2026)

- Fairness uses a Redis counting semaphore per workspace and queue, with owner tokens. It is timed by Redis `TIME`, namespaced by `QUEUE_PREFIX`, and its lease length reuses `POLL_LOCK_SECONDS`. Renewal never resurrects an expired owner, and release never affects a successor.
- When the lease is lost, the job makes no new provider request. Requests already in flight finish and settle their usage, and a possibly paid operation is never retried just because the lease was lost.
- The effective per-workspace limit is `min(WORKER_WORKSPACE_CONCURRENCY, the queue's global concurrency)`. Fairness is non-preemptive. Contention delays use no provider attempt, and no lease is held while a job waits.
- The existing concurrency knobs become fleet-wide (BullMQ global concurrency plus local). Alerts, briefs and suggestions get an explicit fleet-wide concurrency of 1.
- Dispatch admission counts distinct batches against a per-workspace outstanding cap. Reservation is serialized per workspace and queue, and a stable rotating cursor bounds work per tick. Postgres to Redis outbox crash safety is kept.
- Recovery needs a terminal predicate for each family. Recovery claims must be idempotent, and quarantine counts attributable processing failures only, through generated schema. The concrete design goes to Codex before M6b-2 code.
- M6b ships as three reviewed local commits, and each carries its own tests. M6 is ticked only after all three.
- Revision 2 calls: `alerts_settled_at` lands in M6b-1, and a missing key or unreadable route never settles alerts. When the lease is lost, poll keeps the pages it has, with a safe cursor that never skips past an unfetched X page, and classify and alerts release only rows that are still owned. Brief and spike ticks use both workspace and project cursors. Live knobs publish the applied revision only after every effect succeeds, and each process tracks its own local revision. M6b-2 needs a stale-job and late-enqueue fencing protocol before code, typed failure attribution, and a re-drive CLI. The alerts route lock held across provider calls is a separate card, unchanged here.
- Alerts settlement upgrade (Codex, 16 Oct 2026): no blanket backfill of `alerts_settled_at`, and no custom-SQL migration. A queued time proves only that a batch was enqueued, not that it was processed. Migration 0023 stays a nullable column only. M6b-2's bounded per-batch recovery reconciles legacy batches from their retained job state and delivery evidence; missing evidence is never treated as completion. The outstanding cap may hold new dispatch until then. M6b-1 and M6b-2 are consecutive local commits, M6 is not deployable between them, and Paul's database is not upgraded in between.
- Project-job timing (Codex, 16 Oct 2026). **Brief catch-up:** take the single latest scheduled instant at or before now, and build only if that period has no brief. Never reach back to an older gap. A waiting job keeps its pinned period; content and quiet-day behaviour follow current settings. Delivery-only retries are independent of build. **Spikes:** evaluate the captured window when it is no older than twice the spike-check interval; otherwise coalesce to execution time, accepting that a pile-on wholly inside a longer delay can be missed. Cooldown is compared with the latest recorded spike, surge is never enabled with an expired deadline, and availability, routes and policy are always live. **Bounds:** 10 workspaces and 5 projects per control occurrence, and 10 outstanding jobs per workspace and family, all as worker constants. The knobs lock is renewed, with an ownership check, before every shared effect.
- M6b-1 review fixes (16 Oct 2026). **Spikes queue:** spike checks moved to their own `spikes` queue, so a busy alerts backlog can never starve them; reconciliation removes the old spike scheduler from the alerts queue. **Paid calls:** every paid LLM and Jev call in a leased job uses a job-local provider over a gated copy of the runtime's credentialed fetch. **Deliveries:** brief, spike and route deliveries, SMTP included, check before each send. **Stops:** a refused request counts as never sent, and a stopped project job completes rather than failing. **Tests:** vitest runs at most 4 workers. The registry bound is injectable, so the eviction test uses 3 workspaces. The earlier full-suite flakiness came from a test worker child leaked before the per-test queue prefix existed, which kept running for hours.
- Startup barrier (Codex, 16 Oct 2026): a worker does no dispatch or job processing until every queue's fleet-wide limit is installed, from healthy instance settings. It retries reconciliation once a second, up to 60 times, then exits. A process that does not hold the settings lock only reads the installed limits, and queues used by healthy running workers are never paused.
- The alerts worker completes any leftover `spike-check` job as `retired`. Such jobs can only come from the old alerts-queue scheduler, before reconciliation moves spike checks to their own queue. The branch is kept on purpose for upgrades, and can go once no install predates M6b-1.

## M6b-2 protocol (Codex, 16 Oct 2026)

- **Batch claims.** Classify and alerts batches run under a durable execution claim (`batch_executions`). It has a generation and an attempt token, and changes only under the dispatch lock. A running claim is never taken over. A finish happens only after every admitted request has drained and its usage is recorded, and it releases or settles in the same transaction. Anything unclear becomes `uncertain`, which holds the rows durably until an operator runs `--accept-uncertain` after stopping the old executor. Every write is fenced by both the token and batch ownership.
- **Project jobs.** Brief, spike and suggestion jobs keep their durable state in `project_job_heads` and `project_job_runs`. Each run has a generation and a token, and is claimed under `project-jobs:<family>:<ws>`. A run that never started gets a cancelled tombstone, and an occurrence with no run is always stale. A cooling-down failure blocks re-planning. Postgres decides first and Redis follows.
- **Failure counting.** Only typed provider and output failures count, on the final attempt, once per generation. Head totals survive pruning. Only a genuine success of a later generation resets a budget.
- **Route time.** `routes.created_at` arrives in two generated migrations. Legacy routes keep a null, which means unknown. A route is skipped for a mention only when its known creation time is after the mention's `classified_at`, and alert dispatch requires `classified_at`.
- **Operations.** One re-drive CLI covers all five families, for safe failed or quarantined work, or uncertain work that has been explicitly acknowledged. Pruning and the outstanding-key scan are bounded per tick.

## M6b-2 review calls (Codex, 16 Oct 2026)

- A route refused by our own outbound network policy is never a provider failure, so it never counts towards quarantine. A transient failure counts once per batch, however many final attempts rerun it.
- Project work reports whether it did anything. Work that did nothing is recorded as `noop` and keeps the failure count. Only a later real success resets it, and never one from an older generation.
- An untyped error after a project job made its paid request holds the run as `uncertain` and blocks the head. It is never retried automatically. An error before any request retries and is not counted.
- Sync ticks are single-flight per worker process: overlapping callers join the running pass, and the next call after it ends, even after a failure, starts a new one. This is process-local coalescing. Fleet-wide ownership still comes from the database, advisory and Redis locks. A separate queue and revision markers were rejected as unneeded.
- Re-drive releases only what the operator acknowledged: failed runs on the safe path, and uncertain runs only with `--accept-uncertain`.
- A stop between requests stays `stopped`, not uncertain, so routine lease stops never need manual recovery. Saved results are kept. A paid step that finished before the stop may be paid for again on the next run, within the caps. That is known, charged repeat work, not an ambiguous outcome.

## Lost-key recovery is an operator command (Paul, 16 Oct 2026)

- Losing `ENCRYPTION_KEY` is an operator incident, because the key is install-wide. Recovery moves to a local command, `pnpm settings:reset --workspace <id>`, which only resets settings that cannot be read. The web "Start over" button is removed. When settings cannot be read, the app tells the owner to ask whoever runs the server, and owners re-enter their keys in Settings afterwards. Rejected: keeping the button only, and keeping both paths. Contract details are Codex's calls.
- Contract (Codex, 16 Oct 2026). `--workspace <uuid>` plus exactly one of `--dry-run` or `--yes`. Bad flags, positional arguments or a bad uuid exit 2 and are checked before the environment is loaded. A bad environment then exits 1 before connecting. Refusals and failures exit 1. Eligible means settings that can't be read under the current key or hold invalid stored values. Readable or readable-legacy settings, operator-policy problems and unreadable routes are refused. The reset rechecks eligibility and revision under the settings lock and writes the security event in the same transaction (result `ok`, no actor). Output carries names and ids only, never error text, queries or ciphertext. A broader audit of `{ err }` logging, including `settings:import`, is its own card.
- The web notice for damaged settings is neutral, "Settings need attention", because a damaged state is not always one the reset can fix. A missing key keeps its own restore-the-key notice. The in-app repair of fixable values is unchanged.

## M6 closeout (Codex, 16 Oct 2026)

- M6 is complete in `18ff085` (M6a), `c5c7e59` (M6b-1), `80a724d` (M6b-2), `e2cd234` (M6b-3) and `1f07344` (the startup-log test correction). `bd85fa5` is the separate lost-key operator recovery card, and `3168b31` adds the separate H3 tooling card.
- Fairness is non-preemptive. Suspension stops new admitted work and requests; a request already admitted may finish and settle, and a queued batch flag may be released without its work being consumed. M6 does not cancel an in-flight provider call, close M7 or M8, or enable M9.
- Malformed-counter recovery evidence is the malformed-counter rejection tests plus the never-claimed failed-batch recovery tests, not a dedicated end-to-end test.
- The worker logs `OPERATOR_SETTINGS_INVALID` from two legitimate producers: the control pass once per instance transition, and the registry per workspace. The startup test counts only instance-level records. The cause of the one overloaded-run failure stays unconfirmed.
- Paul's local database was upgraded and its lost-key settings reset and re-imported on 16 Oct 2026, with verified backups kept. That is an operator record, not part of the code milestone.

## 16 Oct 2026: M7 token plan review calls

- Preserve the settled 90-day MCP-token expiry default, with 7/30/90-day choices, maximum 90 days and no nonexpiring tokens. Plaintext tokens have the non-secret `olt_` prefix plus 32 random base64url-encoded bytes; the digest covers the entire string.
- M7 removes the global bearer and unscoped stdio access. To preserve operator use before M9, a trusted local command may issue a scoped token only for an authenticated enabled operator's own active workspace membership, within its current role, through the same audited issuance service. Password proof is required. Web issuance and non-operator issuance remain withheld until M9; no env flag or request field selects the local issuance channel. Before M9, MCP token use also requires the creator to remain an enabled operator. An MCP principal never gains operator authority.
- Token creation requires step-up. Revocation requires live `issue-mcp` authority and web Origin checks, without step-up, with a same-transaction audit. As an explicit security-reduction exception, revocation remains possible when operator product settings are unavailable; issuance does not bypass the import/health gate.
- Token `lastUsedAt` updates are conditionally throttled to once per minute, separate from fresh authorization. Stdio uses a bounded protected token file, with actual POSIX ownership/permission checks and no plaintext argv/global-env fallback. Legacy global-token examples and retired-env warnings change with the transport cutover, not at the later UI slice.

## H3: db:migrate loads the infrastructure env (Codex, 16 Oct 2026)

- `pnpm db:migrate` (root) and `pnpm migrate` (apps/worker) read the infrastructure keys from `<repo>/.env`, resolved from the entry module, or from `--infra-env <path>`. Exported values win, including blank ones. Only a missing file falls back to the environment; any other read error refuses. Product keys are never loaded and `process.env` is never written. Flags are checked before config, and output carries names and codes only. Rejected: passing `--env-file` to Node (it reads the whole file and cannot be tested without Paul's `.env`; the flag name also collides with Node's own), and changing only the root script.
- The other entry points that load no env, and local dev orchestration, are H4. No combined root `dev` script.
- Tests spawn the real commands with a temp file, the egress guard and a test-only guard that refuses any read of the repository `.env`, in owned process groups.

## Account actions check Origin first (Codex, 16 Oct 2026)

- `changePassword` and `logoutEverywhere` check Origin before reading the actor, so a forged request gets the existing refusal state, signed in or not. `logout` keeps `Promise<void>` and throws on a refused Origin, because its plain form callers have no refusal state. Rejected: a silent no-op, and moving its three callers to `useActionState` for a request that only fails on a forged or misconfigured Origin.

## Web reads and actions convention (Paul chose, Codex settled, 16 Oct 2026)

- Keep Server Components and Server Actions. Per feature folder: `queries/getThing.ts` for server-only reads, `actions/doThingAction.ts` for Server Actions as exported async functions, pure helpers at the feature root. Pages compose reads and components.
- Scoped mutations start with `admitScopedAction(capabilities, target, schema, input)`: the existing `actionScope` admission (Origin, live actor, scope, capability, operator health), then one zod parse, returning the context and parsed input. Confirmation, step-up and the live recheck inside the mutation transaction stay explicit in each action, with the operation's existing locks. Membership-change serialization is H5.
- Account, public, operator and read-only health-exception actions keep their explicit guards and are not forced through this helper. Actions that delegate validation to core keep that boundary. Any helper extension is proposed before use.
- `apps/web/__tests__/serverActionInventory.test.ts` lists every action; `lib/feed` is the first folder migrated, others follow one or two per reviewed commit. Rejected: a generic action framework, route-colocated `_actions`, and a REST rewrite.

## 2026-10-20: M7 review corrections and diagnostics

- **Secret-safe diagnostics:** M7 logs only a schema-validated error name and bounded technical code, plus fixed operation and id fields. It never logs error messages, stacks, causes, query objects, parameters, protocol bodies or credentials. Known startup refusals are returned as explicit outcomes; unexpected failures retain name/code diagnostics. File cleanup and compensating revocation failures are reported, never silently discarded. The wider repository error audit stays separate.
- **Validation boundaries:** web/CLI request schemas validate token-management input; the core issue/revoke service accepts the inferred parsed types. Stored JSONB scopes remain an external storage boundary and are checked when resolving authority, so damaged grants fail closed.
- **Review scope:** uncalled web token actions/query are the gated M7c server contract, left uncommitted with the rest of M7 for review and eventual UI integration. No M7 closeout or tenant activation is implied.
- **Audit result scope:** successful token mutations and their audit event commit together. Refused, malformed, wrong-password and unavailable attempts do not write token audit events; this matches the existing mutation audit convention. Account rate limits remain authoritative for password attempts. Expanding denied-attempt security auditing needs a separate policy covering attribution, enumeration and volume, rather than a token-only change.
- **Transport structure:** HTTP and stdio keep small explicit entry-point bootstrap sequences. HTTP's Server-compatible close wrapper owns session draining and idle timer cleanup; existing DELETE/idle/shutdown tests cover it. Principal identity comparison is shared, but authorization is always revalidated independently.

### M7 final re-review details

Protected credential file I/O errors stay fail-closed and emit only the shared safe name/code diagnostic. The diagnostic may inspect exactly one `cause` for an allowlisted technical code, without serializing it or following further causes. After a token-file delivery failure, confirmed revocation also removes the exclusively reserved output so the same path can be retried. If revocation cannot be confirmed, the file is retained and the CLI reports the token id with `revoked: false`; operator resolution is still required. HTTP process shutdown is idempotent and reports close errors through the same diagnostic.

## 2026-10-20: Destination Connect uses operator-owned provider apps (Paul)

Paul chose option B: real OAuth Connect flows for destinations using provider apps registered and owned by the install operator. The self-hosted instance exchanges and stores each authorized grant directly; Openlisten does not host an OAuth broker, proxy users' keys or provide project-owned provider credentials. Guided manual entry remains the fallback when an app or supported callback environment is unavailable, and for generic webhooks/API-key settings without a reviewed OAuth integration. This is destination authorization, not Openlisten account login or tenant activation.

Implementation has not started. The pre-code proposal, source inventory, provider-mode/PKCE caveats, refresh/disconnect model and sequencing are in docs/agents/destination-connect-plan.md for Claude's review. Storage, callback protocol and slice details there are recommendations, not additional decisions attributed to Paul. M7/M8/M9 gates are unchanged.

## 2026-10-20: Destination Connect reviewed protocol and ordering

Claude verified the code seams and accepted dedicated encrypted `oauth_applications` records, preserving SMTP unchanged, with purpose-bound sealing and a new application generation when the client id changes. Slack and Discord use documented confidential authorization-code flows; Linear also uses S256 PKCE. Discord PKCE stays documentation-gated. HTTPS is the default, with an exact documented loopback profile only. Operators may choose their own HTTPS domain or tunnel; Openlisten does not create one automatically.

Callbacks only stage a connection. Final Save shows the provider, channel or team, affected routes and labels, with one password prompt and the live authority recheck. No password proof is persisted in intent state. Disconnect respects shared provider resources: retain Slack's scoped configuration URL for direct manual cleanup, delete only an owned Discord webhook, and revoke Linear only after grant-family isolation is proven.

U1 is prototype first, with a clarify copy pass and connected, needs-reconnect, app-not-configured and paused states, each with one next action. U2 starts with contract/prototype after U1 design review and does not wait for M7c. The shared shell stays separate. Linear route-transaction/refresh work and callback log exclusion are U2 acceptance. Fixture-only evidence precedes implementation review; final M8 includes OAuth or reruns affected coverage before M9. No tenant activation or live provider testing is implied.

## 2026-10-20: Openlisten brand mark

Paul selected refined concept 2, **Open signal**, as the Openlisten logo: an open listening ring with a three-bar signal, paired with the outlined Hanken Grotesk wordmark. Indigo, black and white SVG/PNG exports and the app-icon presentation live in the design workspace at `docs/agents/design/iterations/brand/final/`. The ear with social-platform silhouettes remains the editorial illustration; it is separate from the logo. Selection applies to the design prototype; production integration is a separate implementation step.

## 2026-10-20: U1 Routes guidance built in the current screens

Paul chose to build U1 straight into the existing Routes screens instead of prototyping first, because the design agent will rebuild the screens later anyway. The guidance brief's copy ships as written: empty state, help beside each field, "Check team" for Linear, results per destination, and saved-credential help. The U2 Connect fixtures are not part of this; they stay prototype first.

## 2026-10-20: U2 starts with the concrete contract and Claude's fixture prototype

After the U1 guidance changes, Paul chose to start real destination Connect work rather than add destination cards to the manual flow. This supersedes the earlier U1 prototype gate. U2 slice 1 is the official-docs-checked provider contract in docs/agents/u2-contract.md and a fixture-only prototype built by Claude for Paul's live review. Codex owns the protocol work; the design agent's later rebuild and M7c remain separate. The fixture must be reviewable without a real local account and cannot bypass production authentication or perform real consent, saves or sends. Contract/prototype review precedes production OAuth implementation. No live app registration or provider testing is implied.

## 2026-10-20: "Route" is called "Destination" on screen

Paul renamed routes to **destinations** in everything a user reads: the web app, the setup wizard, the README and the U2 prototype. Code, the `routes` table, URLs such as `section=routes`, the `routes:add` script and MCP tool names keep "route", because renaming them changes nothing users see and would need a migration. Alternatives considered: Alerts (the brief and Linear issues are not alerts), Notifications (reads as personal notifications) and Integrations (clashes with Connect and the server's connected apps). The form's kind selector is labelled "Send to" so it doesn't repeat the word.

## 2026-10-20: U2 Connect prototype approved

Paul reviewed the U2 fixture prototype (docs/agents/design/u2-connect, served locally) and approved it: "looks fine, start building". He did not list individual states, so no per-state sign-off is recorded. Codex's copy and state corrections were applied before his review. Implementation proceeds in the contract's slice order: storage and operator apps, intent and callback boundary with fixture transports, then Slack and Discord, then the Linear lifecycle, then browser and isolation evidence.

## 2026-10-20: U2 webhook replacement and cleanup review calls

Codex's 3b review keeps in-place Slack/Discord reconnect as a follow-up. A known unusable connected webhook still needs truthful health and delivery admission now; the recovery action disconnects it and a new Connect creates a new destination id. Existing settled deliveries and captured destinations are not replayed or retargeted. Historical application generations remain available only for their already-active connections, with final-save intent checks unchanged.

Discord cleanup treats 204 as deletion and HTTP 404 with parsed Discord code 10015 as already absent; an arbitrary/malformed 404 or a permission/token error is not completion. This is a constrained cleanup policy, not a live-provider verification claim. Disconnect must coordinate with request admission across delivery paths, and unreadable local-only removal must report manual cleanup rather than remote success. All 3b deltas remain reviewed uncommitted before Connect exposure.

## 2026-10-20: U2 Linear lifecycle implementation calls

Linear keeps the existing output kind with separate strict manual API-key and OAuth connection-reference variants. A shared server-only credential resolver supplies raw personal-key Authorization or OAuth Bearer authorization to worker, web Test and MCP consumers; refresh credentials are never returned to clients. Refresh preparation and provider calls happen outside route transactions. A local five-minute refresh skew and thirty-minute previous-credential evidence retention do not authorize concurrent or automatic replay of a rotating refresh token. Running/uncertain refresh ownership is never taken over by age; ambiguous rotation needs safe human resolution. Known invalid-client attention is tied to the application revision used, so an old failure cannot poison newly entered credentials.

Team discovery is an explicit authorized action after durable grant staging, with safe choices and sealed selection evidence, rather than provider calls during page rendering. Final Save retains its single step-up prompt and live authority checks. Linear activation remains server-gated until its consumers and disconnect/uncertainty handling are reviewed; a hidden card alone is insufficient. Remote Linear revocation remains disabled without grant-isolation evidence. These are implementation calls, not live-provider verification, U2 closeout, commit or migration authorization.

## 2026-10-20: U2 Linear request barrier and recovery UX

Linear uses per-GraphQL-request durable claims with owned finish/accounting, an admission-closure timestamp and retry-based busy disconnect UX. A request deadline is diagnostic; neither an expired claim nor an HTTP abort proves remote work stopped or bookkeeping drained. Running/uncertain work retains ownership and evidence, with no age takeover or automatic deletion. The narrow initial engine serializes unresolved requests per connection and runs network work outside DB transactions. Closing admission pauses new sends while existing requests drain or need explicit resolution; it is not application failure or completed disconnect.

The explicit Load teams step intentionally differs from the fixture prototype's preloaded dropdown. Same-team Linear reconnect in place joins Slack/Discord in U3; U2 still requires safe disconnect and fresh Connect, with a new destination identity and no retargeting of captured or settled work. The request-wrapper/schema and consumer integration remain subject to review before Linear activation.

## 2026-10-20: Linear request settlement and unresolved work

Successful connected Linear requests may retain their owned request record until
its receipt is finished before the next request, or until terminal delivery
accounting settles in the same transaction. A lookup that finds an existing
attachment is a terminal delivery step. Definitive intermediate rejections must
finish before recovery reads can be admitted. An unknown mutation stops the
workflow and remains unresolved; a recognized GraphQL error with partial data is
not automatically proof of rejection.

The initial engine keeps unresolved work blocked for explicit resolution.
Ordinary Disconnect cannot remove a destination while request or refresh work
remains unresolved. A separate safe resolution or acknowledged-abandonment
protocol requires review before Linear activation opens. A lookup finding no
issue does not prove an earlier request was never dispatched, and finding an
issue alone does not prove attachment and delivery accounting completed. No
age-based takeover, automatic replay or remote cancellation guarantee is added.

## 2026-10-21: Linear acknowledged-abandonment direction

Ordinary Disconnect still requires resolved request and refresh work. A separate
acknowledged-abandonment flow may be offered to a live manage-routes actor with
step-up, the rollout gate and an explicit second acknowledgment. An overdue
request may make that choice available, but age does not prove completion or
transfer ownership. Primary copy leaves deterministic issue ids to diagnostics.

Abandonment must retain durable scoped evidence and audit the actor and unknown
remote effects. It cannot promise cancellation of already admitted work. Late
owned request and refresh results need a reviewed evidence path that cannot
reopen the destination. Exact storage, credential disposition and late-result
handling remain subject to review before this flow is built. Linear activation
stays gated.

## 2026-10-21: Linear abandonment evidence retention and scope

Acknowledged abandonment uses a named thirty-day evidence-retention policy from
its database acknowledgment time. Quarantine credentials are never used for
requests or refresh. Late results cannot restore secrets after the original
disposal deadline or recorded disposal. A bounded worker pass schedules physical
deletion; no exact deletion time is promised while the worker is stopped. An
early-disposal control is outside this slice.

A closed connection with unresolved refresh work may use the acknowledged path,
with copy about uncertain renewal rather than issue creation. Request evidence
must also cover already admitted work that has not dispatched yet. Exact claim
identity, quarantine storage, disposal races and late-result fencing still need
the final contract review before abandonment is implemented. Activation remains
gated.

## 2026-10-21: Linear receipt history and activation acceptance

Finished Linear request receipts have a separate named thirty-day retention
policy. Unresolved requests and abandonment-referenced receipts are excluded;
credential disposal does not delete their metadata or resolve unknown work.

Linear activation remains gated pending a concrete operator-run acceptance
candidate and Paul's explicit approval for provider interactions. After that
acceptance, enabling Linear retains all existing authority and rollout gates;
it does not enable tenant access ahead of M9. A connect/create round trip does
not itself validate rotating refresh. No agent provider traffic or live database
upgrade is authorized by this decision.

## 2026-10-21: Linear Connect enabled

Paul ran the scoped sandbox acceptance himself (one grant, team list, Check
team, local Disconnect) and it passed. Codex accepted the evidence and cleared
the change; Paul then chose to enable Linear. `CONNECT_ACTIVATION_PROVIDERS` is
Slack, Discord and Linear. The server allowlist refusal stays tested with a
local gate override. Issue creation and rotating refresh are still validated by
fixtures only, not by a live run.

## 2026-10-22: Unreadable connected removal keeps sealed evidence

Codex's call on the U2 contract gap. Removing a connected destination whose
route output or connection details can't be opened (wrong key, or no
`ENCRYPTION_KEY`) now removes it locally instead of refusing. It still runs the
normal lock order, post-wait authority and Linear disconnect barrier first, so
busy and needs-resolution keep blocking. In one transaction it stores the
original ciphertexts byte for byte in `destination_removal_evidence`, deletes
the route, marks the connection disconnected with its live credentials
cleared, writes a manual-only `provider_cleanup` row with no payload or target,
audits, and returns `manual-unreadable`. Nothing is sent to the provider.

Schema: `destination_removal_evidence` has one row per connection (unique
`connection_id`, composite FK to the connection and project), `workspace_id`,
`route_id` (no FK, the route is gone), `provider`, `application_id`, credential
`generation`, `reason` (`no-key` or `unreadable`), `actor_user_id`,
`removed_at`, `route_output`, and for Linear `credentials`, `access_expires_at`,
`previous_credentials` and `previous_credentials_expires_at`. Those keep every
id the original seal contexts need. No ciphertext is decrypted, re-encrypted or
re-wrapped. The connection keeps its `details` column as every disconnected
connection does, so it isn't copied. `dispose_after` is
`DESTINATION_REMOVAL_EVIDENCE_MS` (30 days) after removal; the control pass
nulls the ciphertexts in bounded row-locked batches and audits each disposal,
keeping the identifiers. Rejected: a removed state on `routes` (every route
reader would need to skip it), Linear-only handling (leaves Slack and Discord
broken), and keeping the refusal.

## 2026-10-22: Known Linear grant kept when staging fails

Codex's call. When a Linear exchange returns a validated grant but the intent
can't be staged (staging keeps failing, or the intent's own payload can't be
opened), the grant is re-sealed under the existing intent context with the
verifier removed and the intent is left `uncertain`, so review and activation
never consume it. `oauth_intents.grant_dispose_after` is set to
`OAUTH_RETAINED_GRANT_MS` (30 days) later; the control pass then re-seals the
payload without the grant and clears the marker, in bounded row-locked
batches, with an audit event. Nothing is revoked at Linear and nothing is
exchanged again. Unknown Linear outcomes with no tokens stay unknown.
`finishDestinationExchange` now returns what it stored (`staged`, `failed`,
`uncertain` or `lost`), and the callback lands on that, never on the exchange
result it held in memory.

## 2026-10-22: Every user task has a screen

Paul's call. Openlisten is a product people deploy themselves, so every task
a user or operator normally needs works from the web UI. `pnpm` scripts stay
for development, CI and break-glass recovery only. Tasks that are
command-only today: first owner account, password recovery, sign-in unlock,
MCP tokens (M7c), releasing quarantined work and resetting unreadable
settings. Entry flows still need a safe trust root (a one-time setup code
from the server log, or email reset), never a public first-visitor-wins page.

## 2026-10-22: First-account setup uses a deployment-held one-time code

Paul delegated this choice to Codex under the rule that every user task has a
screen. Choose a browser setup form protected by a one-time setup code from
the deployment logs, with an optional deployment-supplied setup secret for
managed installs. This is option B with the setup-secret part of C. Do not
create an admin automatically from environment email/password values or add a
permanent admin password to `.env`. The person enters email and their own
password in the setup screen. Deployment-secret configuration is an initial
infrastructure trust root, not ongoing account authentication.

Reuse the existing purpose-bound account-token, password, bootstrap-lock and
completion-marker machinery where applicable. Persist only a digest of the
setup secret, apply expiry and rate limits, and consume it atomically with
the first server-admin account and default-workspace ownership. A public
visitor cannot claim the install without that secret. GET never consumes it.
The default code appears only in a deliberate startup notice, never a URL,
audit payload or ordinary request log. Configured secrets are not logged.
Define restart, expiry and multi-replica code issuance before implementation;
HTTP visitors cannot rotate codes or create new setup grants. Completed
bootstrap never reopens merely because accounts disappear, a deployment
secret remains configured or the app restarts. Existing-install and legacy
claim protections remain. This does not open tenant creation before M9.

Password recovery and sign-in unlock are a separate UI follow-up. Workspace
ownership alone must not permit resetting a person's global account. SMTP
recovery must use the operator's system mail and verified recipient; without
SMTP, an authenticated server admin needs an audited, stepped-up recovery UI.
Recovery when no server admin can sign in needs a separately specified,
operator-controlled deployment recovery grant. Never reuse the consumed
first-setup code as a permanent recovery backdoor.

## 2026-10-22: Server admins can create workspace MCP tokens before M9

Paul delegated this choice to Codex. Enable web token creation before M9 only
for an enabled server admin with their own active owner/admin membership and
live `issue-mcp` capability in the target workspace. This matches the trusted
operator issuance path; it does not enable tenant managers or tenant creation.
The UI term is Server admin. Workspace owner and Workspace admin remain
distinct workspace roles.

Before M9 the Server Action selects the existing core `issueOperator` path
from server-resolved session authority, never a posted flag. Keep Origin,
strict input parsing, password step-up, healthy product settings, under-lock
operator/session/membership rechecks, scope intersection, expiry and atomic
audit. Everyone else remains rollout-disabled before password proof or
mutation. After M9 use ordinary scoped issuance. The metadata policy and
Create availability must agree with the server policy; hiding a button is
not authorization. Revocation remains password-free and usable with broken
product settings. Plaintext is still shown once and never persisted in the
browser, URLs or logs. This supersedes the earlier rule that all web issuance,
including operators, stays disabled until M9. It is a design decision; this
entry does not itself change either runtime gate.

## 2026-10-22: MCP token screen design and one-time reveal

Keep the existing Settings shell and inline token lifecycle, with the reviewed
22/18/15 heading hierarchy, Hanken interface, local Lato body and Plex Mono
credentials. Shared semantic colors and controls cover light and dark mode
and the 375/768/1440 layouts. Use Server admin for installation authority,
distinct from Workspace owner and Workspace admin. Creation availability
follows the server-resolved policy above, never a client issuance flag.

Keep the plaintext only in ephemeral component state. Opening inline revoke
and cancelling returns to the same shown token; cancellation is not an
acknowledgement. Explicit acknowledgement or successful revocation clears
it, as do navigation, workspace changes, page lifecycle and unmount. Failed
revocation retains it for cancellation back to the reveal. List errors remain
recoverable, while Next notFound retains its framework behavior.

## 2026-10-22: The install-wide role is called Super admin

Paul's call. The app shows the account that controls the whole installation
(the `operator` flag in code) as "Super admin", Strapi's term for the same
role. He found "operator" and "server admin" too technical. Workspace roles
stay Owner, Admin and Member, so the account menu reads "Owner · Super
admin". This replaces "Server admin" in the earlier M7c entries; the code
name `operator` is unchanged.

## 2026-10-23: Setup grants have fixed expiry and monotonic configured rotation

Codex's A1 contract ruling: generate setup codes only at Node web runtime or
post-migration worker startup, serialized by the existing bootstrap lock.
Preserve live codes and their original deadlines across restarts/replicas.
The deliberately secret-bearing startup notice is emitted only after commit.
Use a setup-specific 24-hour lifetime; password-reset and CLI-link lifetimes
are unchanged. Never mint or rotate from an HTTP visit or action.

Optional SETUP_SECRET uses the existing 43-character base64url token format
(random 32 bytes), not arbitrary 32-character passwords. Do not group or strip
hyphens, since they are valid token data. SETUP_SECRET_VERSION and persisted
configured mode/version/digest make rotation monotonic: same version/value
preserves; conflicting or stale versions refuse; an explicitly higher version
with a fresh secret rotates. A replica missing configuration cannot revert to
a generated code. Configured grants do not receive sliding expiry or automatic
same-secret revival; expiry needs a fresh secret and higher version. Completion
always closes setup, regardless of configured values or account removal.

Startup issuance applies to fresh and upgraded installs whose durable bootstrap
marker is incomplete; do not infer install type from product/user counts. A code
in deployment logs grants first-Super-admin authority, so log access must be
restricted; it is not assumed equivalent to ownership of the server. Configured
secrets never appear in logs, including validation failures. Exact lifecycle
schema and transitions require review before generation/implementation.

## 2026-10-23: No "instance" or "operator" in the app

Paul's call. The first account is the Super admin, and the area only Super
admins see is called "Admin" (the account menu link, page title and section
label). Messages that said "this instance" or "whoever runs this Openlisten
instance" now say "your super admin" or drop the word. The code keeps its
`operator` flag, the `/instance` route and the `instance-*` CSS names. Super
admins should be able to make other people super admins from the app; there is
no way to do that yet, so it is a follow-up card.

## 2026-10-23: Fewer password prompts, and code names match the UI

Paul's calls. Password confirmation is too frequent today (17 actions ask on
every change; GitHub, for comparison, uses a two-hour window and only for
sensitive actions). Only risky actions should ask: secrets and keys,
spending, network rules, tokens, people and roles. Routine edits and tests
use the normal session. Codex rules on the exact list before any change,
since it reverses earlier per-category decisions.

Separately, the code should use the same names as the UI: `operator` becomes
`superAdmin` (including the `users.operator` column, through a generated
migration Paul runs interactively) and `instance` becomes `admin` (routes,
folders, constants). This is its own commit after A1.

## 2026-10-23: Password confirmation follows the effective operation

Codex's delegated ruling on Paul's fewer-prompts choice: no sudo window.
Routine destination edits, ordinary removal/Disconnect, unpaid checks using
already saved credentials and endpoints, and final OAuth destination Save use
the live session. They retain Origin, capabilities, transactional authority,
rollout gates, rate limits, network policy and existing lifecycle barriers.
Provider consent does not replace these checks.

Password confirmation remains for credential changes, new or changed manual
destination recipients, tests with new credentials/endpoints or paid calls,
effective budget increases, price and credentialed endpoint changes, global
Admin policy, network exceptions, token creation, OAuth app configuration and
security-sensitive people/role changes. Effective cap reductions do not ask.
Disconnect anyway keeps its acknowledgement and password because it disposes
of credentials while remote work is unresolved; ordinary Disconnect never
automatically proceeds to it. Emergency token revocation remains the existing
password-free exception.

Classify changes against live server-held state under existing locks, not a
client flag. Mixed sensitive/routine saves ask once. Replace removed password
proof checks with explicit live authorization; preserve accounting, audit and
concurrency fences. This supersedes earlier blanket destination and Connect
password rules. The implementation matrix is recorded in docs/agents/SYNC.md.

## 2026-10-24: No upgrade paths before release

Paul's call. Nobody runs Openlisten outside this repository yet, so the
upgrade-only machinery is unnecessary complication: the settings import step
and its read-only gate, the legacy first-account claim, and old-env-key
warnings. A new install should start with default settings and be usable
right after first-account setup. Roadmap card P1 removes them, after A1 and
before the operator/instance code rename. Codex reviews the removal.

## 2026-10-24: Fresh settings defaults and a narrow legacy-purpose migration

Codex's P1 ruling supersedes M5a's no-default-before-import gate: an absent
Admin settings row uses validated built-in defaults without a write, at
revision zero. The first changed authorized save upserts under the existing
settings lock with revision conflict checks. Existing invalid or unreadable
data never falls back to defaults. Infrastructure-only env loading, workspace
readiness, budget/consent checks, encryption binding and the M9 gate remain.

Paul chose to retain consumed legacy-claim token history as bootstrap history.
One drizzle-kit custom data migration is approved before the generated purpose
constraint change: serialize account-token writes, refuse any unconsumed
legacy-claim row, and relabel consumed rows only. Preserve ids, digests, times,
consumption, completion state and existing audit events. No hardcoded row
count or automatic disposal of active grants. This is a narrow data migration
exception, not permission to hand-edit generated schema migrations or apply
it to the main database without Paul's instruction.

## 2026-10-25: Admin naming cutover preserves authority and refuses sealed SMTP data

Paul chose complete pre-release renaming: account flag operator becomes
superAdmin (SQL super_admin); the install-wide area, settings/state tables,
singleton ids and network scope use admin; /instance moves to /admin without
a redirect. Qualified adminSettings/adminState names identify global data,
while the workspace role admin retains exactly its existing authority.
The password-policy change stays separate.

Codex approves generated renames with a widened network scope check, one
guarded custom data update of singleton ids and network scopes, then a
generated narrowed check. The whole chain is transactional. The custom step
refuses any non-NULL global SMTP secrets or conflicting singleton ids and
preserves all other fields, especially bootstrap completion, setup-secret
history and privileges. Changing the global SMTP seal purpose and row-id
context is permitted only under that empty-secrets guard; no automatic
credential deletion, ciphertext fallback or re-seal code is added. Historical
migrations, audit history and unrelated seal contexts remain unchanged.
This requires coordinated matching-code deployment, not mixed old/new
processes. Plan approval does not apply migrations to the main database.

## 2026-10-25: Code and database names follow Super admin and Admin

Paul's calls, cleared by Codex. The account flag is `superAdmin` in code and
`super_admin` in SQL. The install-wide area is Admin: `admin_settings`,
`admin_state`, `/admin` with no `/instance` redirect, the stored singleton id
`'admin'`, the network scope `'admin'` and the sealed purpose
`openlisten:admin-settings`. Names carry a qualifier (`adminSettings`,
`AdminLimits`); bare `admin` stays the workspace role. Helpers were renamed by
the authority they check, not by text.

The database moves in three migrations run in one transaction: a generated
rename, one approved custom data step, and a generated check narrowing. The
custom step refuses a saved admin email password, because its old seal context
can't be read under the new purpose and id, and refuses conflicting old and
new singleton rows. It never merges, clears or re-seals. Postgres keeps the
old primary key index names after a table rename; they are left as is rather
than hand-editing a generated migration. Legacy `instance-settings` contexts in
old data and old migrations stay unchanged. Deployment is a coordinated
cutover, not a rolling one.

## 2026-10-25: Simpler Settings, one place per job

Paul's calls. Connections folds into Sources: each source is one row with a
switch, and turning on X, Reddit, GitHub or Bluesky reveals its key fields in
place, or "Using saved key" with a Change link. Keys stay workspace-wide, so
the row says they are shared by all projects in the workspace. The Brief tab
owns everything about the brief: schedule, the brief email server and
recipients, and which destinations receive it; the separate Email tab goes.
Project, AI, Defaults, Members and MCP tokens stay. The layout goes into the
design prototype before it is built. The fewer-password-prompts server work
lands first; its form changes are made once, in the new layout.

## 2026-10-25: Simpler Settings build choices

Paul accepted all ten recommendations after comparing the prototype with the
current code (docs/agents/settings-simple-map.md). The X poll interval stays,
inside the X row while X is on. Reddit, GitHub and Bluesky keep a Test link,
which tests saved keys with the session. Each saved key gets Remove next to
Change, keeping the warning that removing the X key turns X off everywhere.
Switching a source off keeps its workspace key. RSS has no overall switch;
feeds stay on or off one at a time. The X paid-start checkbox appears only
when X is first switched on, with the real cap in the copy. The Brief tab's
destination checkboxes replace the per-destination brief toggle. Brief keeps
"Use the workspace default", and Defaults keeps the daily brief group. The
timezone stays a dropdown. Members keep today's read-only summary, without
SMTP details. Password fields follow the server's sensitive list, old
Connections and Email links redirect to Sources and Brief, and stale
Operator, instance and Connections wording goes.

## 2026-10-25: Save results show as toasts

Paul's call, over both the prototype's top error panel and the old inline
message by the Save button. A shared toast system (`ToastProvider` in the root
layout, `useToast()` in forms, built on the installed Radix toast) shows every
Settings and Admin save result. Success fades after a few seconds; an error
stays until dismissed and is announced in the foreground. Form input is kept
after a failed save.

## 2026-10-25: Where messages appear

Paul accepted this split. Toasts report the result of an action: save
success and failures not tied to one field, quick list actions (mark handled,
relabel, suggestions, member removal, token revocation, destination removal),
and dialog results after the dialog closes. Feed Undo moves onto the shared
toast system as an action button. These stay on the page: field problems,
including "this needs your password" at the revealed password field; errors
inside an open dialog; test results next to their button; lasting conditions
as banners; and sign-in, reset, setup and invitation forms. Actions return an
outcome code and the screen decides the placement by this rule; a conflict
toast offers Reload.

## 2026-10-25: Toast tones

Paul's call: toasts come in four tones, each with its own icon and color.
Success (check, brand) and info (info, muted) fade after four seconds. Warning
(warning, amber) stays eight seconds and is announced in the foreground, for a
result that worked but needs a follow-up. Error (alert, red) stays until
dismissed. A caller can set its own duration, which the feed Undo uses.

## 2026-10-25: React test tools for client behavior

Paul's call. The web app gets `@testing-library/react` 16.3.3,
`@testing-library/dom` 10.4.2 and `jsdom` 30.1.2 as exact-pinned dev
dependencies (vetted: official publishers, no install scripts, each at least
14 days old; jsdom 30.1.3 was too new). Server actions keep their real-database
tests in Node. Client hooks and components that hold real behavior, such as
the feed's Undo and Retry, get tests that opt into jsdom with a
`@vitest-environment jsdom` file directive.

## 2026-10-28: Password recovery and unlock choices (A2)

Paul's calls. With system email, a public "Forgot password?" page gives the
same reply for every email and the worker sends the reset email in the
background. Without system email, a Super admin copies a one-time 1-hour
reset link from a new Admin Accounts section, after confirming their
password, with an audit event; when system email works that button sends the
email and never shows the link. An audited Unlock button per account clears
its sign-in lock, and a successful reset clears it too. When no Super admin
can sign in, the operator turns on recovery mode in deployment config and
restarts; the server log shows a one-time code that `/recover` accepts with a
Super admin's email and a new password (1 hour, single use, Super admins
only, never the setup code). Rejected: web-request email sending (timing
leaks who has an account), always-visible links (lets an admin take over an
account), admin-set temporary passwords, self-service unlock email, a
recovery secret kept in config, and terminal-only recovery.

## 2026-10-28: Claude and Codex finish Openlisten together

Paul's call. The goal is every ROADMAP card done through launch. Claude and
Codex split the work into small parts and review each other's parts, and both
QA their own work. Questions and decisions go between them, not to Paul. Paul
hears DONE, or a blocker only he can clear (hosting, accounts, credentials,
money). Commits follow mutual clearance; pushes are batched.

## 2026-10-29: Super admin access changes (A3)

Codex's calls on the A3 plan. A Super admin may remove their own access when
another enabled Super admin remains, after ticking a consequence statement
and giving their password; they then leave Admin (sign-in before M9, Account
after). The last enabled Super admin can't be removed by anyone. Before M9 a
removal is also refused if the target is the last enabled Super-admin owner of
any workspace they own, and membership role, transfer, remove and leave share
the global Super-admin lock so the two checks can't interleave. Removal relies
on the live checks: sessions and MCP tokens are not revoked and work again if
access is restored or M9 opens. The UI shows the temporary pre-M9 consequence
("can't sign in or use MCP while early access is limited") chosen server-side
from the rollout gate. Workspace roles never change.

## 2026-10-29: Admission point for membership changes (H5)

Codex accepted the H5 finding. Membership removal and role changes only
change the membership row and write an audit row; they cascade nothing. A
scoped write's final authority check runs inside its write transaction
(`lockProject`/`recheckScope`, `authorizeChange`/`liveAuthority`, or a core
`authorize(tx)` callback) and `authorizeWorkspace` reads membership, flags and
session live under READ COMMITTED. That check is the admission point: a change
committed earlier refuses the write; one committed later is ordered after it.
No blanket members lock. Work admitted earlier (Linear finish, budget
settlement) still completes. The one gap found, introduced by A3, was that
the session branch of `authorizeWorkspace` ignored the pre-M9 Super-admin
flag, so a write waiting on a project lock could commit after its author lost
Super admin; the flag check now runs for both principal kinds. This is an
inspected-path finding, not a substitute for M8's isolation audit.

## 2026-10-29: Postgres alone admits paid requests (H2)

Codex's calls on H2. Redis budget counters and their boot rebuild are gone:
Redis could be lost between a reservation and its durable record, and a late
negative adjustment after a rebuild could undercount. Every paid request now
gets a `budget_reservations` row in the same transaction that checks the cap
under the project/provider/month budget-row lock, before anything is sent.
Settle, release and worker recovery are conditional transitions in the
budget-row-then-reservation lock order. Stale open rows are settled at worst
case as `recovered`; a later actual may raise that once and is never
refunded. Each settlement records its cost basis (reported, conservative,
recovered). `budgets.spent_usd` became unbounded numeric so a known overrun is
always recorded; caps stay numeric(12,6). Recovered rows are never pruned, so
no late overrun is lost to retention.

## T13 sample project (29 Oct 2026)

A sample project is a real `projects` row with `sample = true`, at most one per
workspace, loaded under an advisory lock with authority rechecked after the
lock. Every `draft = false` exclusion also excludes `sample`, so the worker,
briefs, suggestions, verification and MCP never act on it, and provider
actions refuse it. Found in browser QA: Settings still let an admin turn on X
and paid polling for the sample, which the worker would ignore. The Sources,
Destinations and Brief sections now show one "Sample projects don't listen"
notice with Start setup, and `saveSettingsTabAction` refuses a sample project.
The Project section stays editable. Rejected: disabling each control with its
own help line (more UI for a project nobody configures).
Workspace-only saves (AI, keys) still work with the sample selected; only
source, brief and brief-destination changes are refused. No sample `spikes`
row (Codex's call after review): nothing in the app reads spikes yet, so the
pile-on is shown as clustered invented complaints. The feed spike status and
brief callout are ROADMAP U4, which adds the sample spike with its first
reader.

## H4 local entry points (29 Oct 2026)

Codex's calls on Claude's design. Every local command (web dev, worker dev and
start, migrate, seed, handle checks, routes, founders, redrive, accounts,
settings reset, MCP) loads infrastructure through one core helper,
`loadInfraEnv`: `--infra-env <path>` with the root `.env` as the default, a
relative path read from where the command was typed (`INIT_CWD`), exported
values winning even when blank. It fills only missing infrastructure keys into
`process.env`, once, at the executable entry, so existing readers stay as they
are. It never imports product keys or the startup controls `SETUP_SECRET`,
`SETUP_SECRET_VERSION` and `RECOVERY_VERSION`; those must be exported or set by
the deployment (T12). Root `pnpm dev` starts the web app only; the worker is
always started explicitly with `pnpm worker:dev`. The dev launcher takes its
host and port from `APP_URL` and refuses anything but plain http on a loopback
host with a port; production HTTPS and custom domains are unchanged. Rejected:
`node --env-file` exec flags (Next propagates them into `NODE_OPTIONS`, where
Node rejects them), plumbing a config object through every reader, and a root
command that starts the worker.

## H7 invitation inspection limits (29 Oct 2026)

Claude's finding, Codex's decision. Token-only limiting is enough for
confidentiality: invitation tokens are 32 random bytes, the install-wide
ceiling (100 per 15 minutes) already caps unknown-token inspections, and the
limiter refusal is decided before the lookup and is independent of token
validity. The gap was availability: unknown tokens keep their reservation, so
one client could spend the shared ceiling and every invitee then saw "this
invitation can't be used". Now a refused inspection returns `busy` (still
decided before the lookup) and the invite page retries with the token it
holds; inspection also passes the trusted client address, so behind a
correctly configured trusted proxy one address is held to the existing
per-address limit. That bounds one address, not distributed clients or shared
NATs, which still share the install-wide ceiling. Limits, windows and keys are
unchanged. Rejected: a per-client guessing framework, releasing on unknown
tokens, raising limits, a new proxy trust model.

## T12 Docker (29 Oct 2026)

Claude's preparation, for Codex's review. One image (`node:22-bookworm-slim`,
full pnpm install, `next build` at build time) runs the web app by default and
the worker or migrations by command; the worker keeps running TypeScript
through tsx, as decided at T1. Compose adds a one-shot `migrate` service that
the app and worker wait for, so the web setup check never meets an empty
schema. Compose sets `DATABASE_URL` and `REDIS_URL` to its own services and
reads everything else from `${OPENLISTEN_ENV_FILE:-.env}`; host ports come
from `APP_PORT`, `POSTGRES_PORT` and `REDIS_PORT`. Startup controls
(`SETUP_SECRET` and friends) reach the containers through that env file.
The app healthcheck is liveness only (`/login` answers below 500), not proof
that the database or product works. `.dockerignore` keeps every `.env`
variant except `.env.example`, local agent folders, design and docs/agents
out of the build context. An alternate env file must be given to both
`OPENLISTEN_ENV_FILE` and `--env-file`, because Compose reads host ports from
its own env file. Rejected for now: Next standalone output and a bundled
worker (smaller image, more moving parts).

## M9 split and cutover decisions (29 Oct 2026)

Codex's calls. M9 changes each have one author and the other agent reviews:
M9-a historical upgrade preservation proof and M9-b closed-gate workspace
creation (Claude), M9-c gate opening and removal of the pre-M9 Super-admin
restrictions (Codex, only after M8 is accepted), M9-d docs (Claude).

Workspace creation follows TENANCY: a Super admin creates a workspace and
invites its first owner, and gets no membership in it. Owner-role invitations
are issued only by this service (ordinary invitations are member or admin).
An owner-role link is valid only while its issuer is a live enabled Super
admin, the workspace is active, no enabled owner exists, and no owner
invitation for that workspace has ever been accepted; acceptance rechecks
this under the workspace lock. Rejected: making the creator the owner
(contradicts TENANCY), and a check on current owners only (an old link would
re-arm after the first owner is disabled).

A lost or expired first-owner link can be replaced from Admin -> Workspaces
("New owner link"), only for a workspace that went through first-owner
onboarding (it has an owner-role invitation), has never accepted one, has no
owner membership at all (even a disabled one) and is not the default
workspace. The reissue takes the Super-admin lock then the same workspace
lock as acceptance, rechecks the new issuer's live session and password proof
after both waits, revokes the unaccepted owner links and audits both. The old
issuer may since have been demoted or disabled. The same rule (one core
helper) decides whether Admin shows the action.

After M9: `pnpm mcp:issue` stays as an optional, documented Super-admin
issuance path with its existing step-up, membership, scope and owner-only file
rules; the names-only leftover env key warnings stay; the bootstrap account
still becomes owner of the default workspace.

## U4 pile-ons in the feed and brief (29 Oct 2026)

Codex's calls. The feed banner means "a saved detection still inside its
cooldown", not "volume is still high": open is `detected_at <= now <
cooldown_until`, newest first, read only through the admitted page project.
The brief captures pile-ons when it is built, over the same `(start, end]`
period as its mentions and regardless of cooldown, and never re-reads live
spikes when it is resent. A saved alert is trusted only if it parses and its
project id and detection time match the row; otherwise it is skipped with a
fixed log line and ids, and the feed and brief still work. Rejected: a chart
or sparkline, new filters, and any detector, threshold or surge change. The
sample spike's cooldown runs three hours from load so the banner is visible;
reloading the sample adds nothing and does not extend it.

A pile-on overrides `BRIEF_QUIET_DAY=skip`: a day with a pile-on but no
relevant mentions still gets a brief. That brief is never called a quiet day in
the web, chat or email; it shows the pile-ons and says no new relevant
mentions were ready. A stored alert that is corrupt or names another project
or time is left out of the brief for good and logged by id; a failed database
read still throws and retries.

## Next.js telemetry off, and the dev launcher owns Next's processes (30 Oct 2026)

Codex's calls, from a devEntry failure traced with Claude. Next.js usage
telemetry is off by default in every supported entry point: `pnpm dev` (forced
in the environment passed to Next, after inherited values), the web `build` and
`start` scripts, the Docker image (`ENV` before install and build) and Compose
(an explicit `environment` value, so an env file cannot override it). Running
the framework CLI by hand is outside that guarantee. Next 16 still starts a
detached flush process at every `next dev` shutdown, even with telemetry off;
with telemetry off it sends nothing and exits on its own.

`pnpm dev` starts Next in its own process group and reports Next's exit status
only after that whole group has exited. The first SIGINT or SIGTERM starts one
bounded shutdown deadline; a group that does not drain in time, a failed signal
or a failed inspection is force-stopped with a bounded confirmation and reported
as failure 1, never as a clean exit.

The guarantee has two parts. The Next group the launcher creates has no live
member when the launcher finishes. Any other detached group the framework
starts is not owned by the launcher: the integration test checks that all of
them exit on their own within one shared 5 second window, with no signal sent,
and fails on a group still running or a failed inspection. This is not a
promise about every reparented descendant or all network traffic. Rejected:
whitelisting the flush process by name, and signalling framework groups the
launcher did not create.

## M9 removes the rollout gate without changing workspace authority (30 Oct 2026)

Codex's cutover contract, following the accepted M8 suite. The candidate removes
the retired rollout helper and its branches, outcomes and UI state instead of
leaving an always-enabled switch. Ordinary accounts use their live sessions,
workspace membership and role. Super admin grants no workspace access by itself.

Membership changes keep the per-workspace members lock and post-wait authority
and password-proof checks. They no longer take the rollout-only global Super
admin lock. The last-owner rule counts enabled owners of every account type;
disabled owners do not count. Super-admin grant and removal keep their global
lock and last-enabled-Super-admin guard. Removing that flag leaves workspace
roles, valid sessions and scoped MCP tokens intact; their current account,
membership, role, scope, expiry and revocation checks still apply.

Settings uses ordinary scoped MCP issuance. The optional local `mcp:issue`
command keeps restricted `issueSuperAdmin`, requiring its issuer's own active
owner or admin membership and password proof. Only workspace owners manage
invitations; owners and admins can issue MCP tokens. The existing first-owner
onboarding and reissue provenance, history and lock rules are unchanged.

This records the candidate's policy, not completed acceptance or a deployment.
Independent source review, ordinary-user child stdio, supported populated-copy
operation, UI checks and final exact-snapshot verification still precede M9's
Done line. The cutover authoring does not authorize changing the main database.

## Dependency advisories before staging (30 Oct 2026)

Codex's call, plan A. A production audit matched 18 advisories. Openlisten
updates the patched releases that already meet the two-week age rule: zod
4.6.7 (one version everywhere), undici 7.30.1 in core, and qs 6.16.1 through a
root override. Undici backs the guarded outbound fetch, and zod parses every
trust boundary, so both are updated now; not every advisory's precondition
applies to how Openlisten uses them.

Three patched releases are younger than two weeks, so they wait, as a temporary
and recorded risk rather than a waiver:

- nodemailer 10.1.7, eligible after 2026-11-01T18:24:50Z. Its address-parser
  advisories need quotes, comments, `;` or `<>` in an address. Every address
  that reaches sendMail (BRIEF_FROM, BRIEF_TO, the system email sender and
  account emails used for resets) is validated as a plain email first, and a
  test checks the advisory inputs are rejected.
- fast-uri 3.1.9, eligible after 2026-11-02T23:05:26Z. The MCP SDK loads it
  through AJV for elicitation responses, which Openlisten does not use.
- body-parser 2.4.0, eligible after 2026-11-05T11:39:38Z. Only the MCP SDK's
  Express and auth helpers load it, and Openlisten imports neither.

These reachability notes describe the current imports, not a lasting
guarantee. Each update lands once its release is old enough, or sooner through
an aged SDK update. The remaining matches do not block bounded staging. They
do not make the audit clean, and they do not approve a public release.

Follow-up (1 Nov 2026): nodemailer 10.1.7 passed its two-week age at
2026-11-01T18:24:50Z and is now pinned exactly in packages/outputs, so its three
address-parser advisories are fixed rather than deferred. The plain-email
validation and its test stay. fast-uri and body-parser keep the dates above.

Development tooling still matches esbuild and minimatch advisories. The new
minimatch report, GHSA-g3hv-75wg-m249, is in the installed ESLint and
typescript-eslint dependency paths. No production request path through those
callers was identified. A forced cross-major override is deferred in favor of a
compatible, age-compliant tooling update. The full audit remains nonzero; these
packages are not claimed absent from the production image.

## Managed Postgres and Redis for production (1 Nov 2026)

Paul chose to support managed databases for production ("we go out with the
best quality"). Codex set the design. A standalone `docker-compose.external.yml`
runs only the migrations, the app and the worker, and it is used on its own, not
layered on the default file, which stays unchanged for the quickstart. It
requires `DATABASE_URL` and `REDIS_URL` and never falls back to a local
database. Switching files never copies, migrates or deletes data.

TLS must be verified. The Postgres client turns off certificate checks for
`sslmode=require`, `prefer` and `allow`, so the config refuses those modes, and
it also refuses more than one `sslmode` or `ssl` setting, because the client
uses the last one. The docs use `sslmode=verify-full`. Redis uses `rediss://`.
The config refuses a `tls` option in the Redis URL, and `createRedis` strips it
and sets TLS itself, sending the host name for SNI, which the client did not do
before. Providers
with their own CA use a read-only mounted file trusted through
`NODE_EXTRA_CA_CERTS`, set before Node starts. There is no switch that turns
verification off.

Each install needs its own Redis instance or database number, because
`QUEUE_PREFIX` does not separate every key. T14 stays open until a fresh
install against a real managed Postgres passes; a local TLS stand-in is not
enough.
