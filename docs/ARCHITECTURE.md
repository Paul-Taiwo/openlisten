# Architecture

Openlisten is a self-hosted social-listening app. It watches public posts about
your product, scores and labels them with an LLM (a large language model), and
sends alerts, a daily brief and an MCP (Model Context Protocol) server for AI
agents. This page explains how the system works today, for people who run it
and people who contribute to it.

For setup steps, see the [README](../README.md). For contributor rules and code
style, see [CONTRIBUTING.md](../CONTRIBUTING.md).

## Contents

- [Overview](#overview)
- [Deployment](#deployment)
- [Components](#components)
- [Mention pipeline](#mention-pipeline)
- [Queues and jobs](#queues-and-jobs)
- [Spend caps and spend admission](#spend-caps-and-spend-admission)
- [Sources](#sources)
- [Classification and region packs](#classification-and-region-packs)
- [Alerts, spikes and the daily brief](#alerts-spikes-and-the-daily-brief)
- [Workspaces, roles and capabilities](#workspaces-roles-and-capabilities)
- [Accounts and sessions](#accounts-and-sessions)
- [MCP server and tokens](#mcp-server-and-tokens)
- [Settings layers](#settings-layers)
- [Credential encryption](#credential-encryption)
- [Outbound network policy](#outbound-network-policy)
- [Connected destinations](#connected-destinations)
- [Data model](#data-model)
- [Web reads and actions](#web-reads-and-actions)
- [Backups and upgrades](#backups-and-upgrades)
- [Supported limits](#supported-limits)

## Overview

Openlisten is one TypeScript monorepo that runs as a small set of services:

- **app**: the Next.js web app. People sign in here, set up projects, read the
  feed and briefs, and manage settings.
- **worker**: a Node process that runs background jobs on BullMQ (a Redis-based
  job queue). It polls sources, classifies posts, sends alerts and builds
  briefs.
- **Postgres 16**: the only supported database and the source of truth.
- **Redis 7**: queues, short-lived caches and rate-limit counters. Losing Redis
  loses no stored data, only in-flight jobs, which the worker schedules again.

The MCP server runs as its own process, over stdio or streamable HTTP, and reads
the same Postgres database.

Three ideas run through the design:

- **Workspaces isolate tenants.** One install serves several workspaces. Each
  has its own members, keys, settings and projects.
- **Postgres decides spend.** Every paid request reserves its worst-case cost
  in Postgres before it is sent, and is refused if it would cross the cap.
- **Untrusted data stays data.** Post text is wrapped as untrusted input in
  every LLM prompt, and every external boundary is validated with zod (a
  TypeScript schema library).

## Deployment

Openlisten ships one Docker image. Two Compose files run it:

- `docker-compose.yml` is the bundled mode. It runs `migrate`, `app`,
  `worker`, `postgres` and `redis` on one host, with named volumes for
  Postgres and Redis. Redis runs with append-only persistence.
- `docker-compose.external.yml` is the managed mode. It runs only `migrate`,
  `app` and `worker`, and connects to a managed Postgres and Redis that you
  provide. Use it on its own, not layered on the default file.

The following diagram shows both modes and where the trust boundaries sit.

```mermaid
flowchart TB
  browser["Browser"]
  subgraph bundled["Bundled mode"]
    bmigrate["migrate (one-shot)"]
    bapp["app (Next.js)"]
    bworker["worker (BullMQ)"]
    bpg[("postgres 16")]
    bredis[("redis 7")]
    bmigrate --> bpg
    bapp --> bpg
    bapp --> bredis
    bworker --> bpg
    bworker --> bredis
  end
  subgraph external["Managed mode"]
    emigrate["migrate (one-shot)"]
    eapp["app (Next.js)"]
    eworker["worker (BullMQ)"]
  end
  subgraph managed["Managed services"]
    mpg[("Postgres 16")]
    mredis[("Redis 7")]
  end
  browser -->|"HTTPS via your proxy"| bapp
  browser -->|"HTTPS via your proxy"| eapp
  emigrate -->|"TLS, sslmode=verify-full"| mpg
  eapp -->|"TLS, sslmode=verify-full"| mpg
  eworker -->|"TLS, sslmode=verify-full"| mpg
  eapp -->|"TLS, rediss://"| mredis
  eworker -->|"TLS, rediss://"| mredis
```

In both modes:

- The `migrate` service applies database migrations and exits. The app and
  worker start only after it succeeds. The worker also applies migrations when
  it starts, under a Postgres advisory lock, so two processes never migrate at
  once.
- The app publishes its port on `127.0.0.1` only. Put a reverse proxy in front
  of it for public access.
- The app healthcheck shows liveness only: `/login` answers below status 500.
  It does not prove that the database or the product works.
- Compose reads every other setting from the env file named by
  `OPENLISTEN_ENV_FILE` (default `.env`).

### Managed mode and verified TLS

Managed mode requires `DATABASE_URL` and `REDIS_URL` and never falls back to a
local database. Switching Compose files never copies, migrates between or
deletes data.

TLS must check the server certificate:

- **Postgres:** use `sslmode=verify-full`. Openlisten refuses `sslmode=require`,
  `prefer` and `allow`, because the Postgres client does not check
  certificates in those modes. It also refuses more than one `sslmode` or `ssl`
  setting in the URL, because the client uses the last one.
- **Redis:** use `rediss://`. Openlisten refuses a `tls` option in the Redis
  URL. It sets TLS itself and sends the host name for SNI (Server Name
  Indication).
- **Private certificate authorities:** set `OPENLISTEN_CA_FILE` to your
  provider's CA bundle. Compose mounts it read-only and Node trusts it through
  `NODE_EXTRA_CA_CERTS` from startup.

There is no setting that turns certificate checks off.

Each install needs its own Redis instance or Redis database number.
`QUEUE_PREFIX` separates queues, but not every key, so two installs must not
share one Redis database. For provider requirements, see
[Production database](../README.md#production-database) in the README.

## Components

| Path               | Role                                                                                                 |
| ------------------ | ---------------------------------------------------------------------------------------------------- |
| `apps/web`         | Next.js App Router UI: setup wizard, feed, briefs, budgets, settings, Admin.                         |
| `apps/worker`      | BullMQ workers and schedulers: polling, classification, alerts, spikes, briefs, keyword suggestions. |
| `packages/core`    | Types, Drizzle schema, config, accounts, budgets, network policy, crypto, packs loader.              |
| `packages/sources` | One adapter folder per source: X, Hacker News, GitHub, Bluesky, RSS/Atom, Lobsters, Reddit.          |
| `packages/llm`     | Provider interface for OpenAI, Anthropic and Ollama (through an OpenAI-compatible base URL).         |
| `packages/outputs` | Slack, Discord, Linear, signed webhook and SMTP email outputs.                                       |
| `packages/mcp`     | MCP server over stdio and streamable HTTP.                                                           |
| `packs/`           | Region packs as YAML data, validated at boot and in CI.                                              |

The web app enqueues background work, such as "poll now", but never runs it.
Two short paid requests run in the web app itself, each with a budget
reservation: setup keyword suggestions (LLM) and the consented X cost preview.

## Mention pipeline

A mention is one stored post that matched a project's keywords. The following
diagram shows how a post moves from a source to your outputs, and where Postgres
admits spend before each paid request.

```mermaid
flowchart TB
  sched["Scheduler"] --> poll["poll-source job"]
  admitX{"Postgres spend admission (X cap)"}
  poll -->|"X only"| admitX
  admitX -->|"admitted"| fetch["Source adapter fetch"]
  poll -->|"free sources"| fetch
  fetch --> raw["Raw mentions (zod checked)"]
  raw --> pre["Keyword prefilter and dedupe"]
  pre --> store[("mentions table")]
  store --> classify["classify job"]
  admitL{"Postgres spend admission (LLM budget)"}
  classify --> admitL
  admitL -->|"admitted"| llm["Jev or LLM with region packs"]
  llm --> labels[("labels saved")]
  labels --> alerts["alerts job: route matching"]
  store --> spikes["spikes job: pile-on check"]
  labels --> brief["briefs job: daily brief"]
  alerts --> alertOut["Slack, Discord, webhook, Linear"]
  spikes --> spikeOut["Slack, Discord, webhook"]
  brief --> briefOut["Slack, Discord, webhook"]
  brief --> mail["SMTP email"]
```

The steps are:

1. **Poll.** A scheduled `poll-source` job asks a source adapter for posts newer
   than the source's cursor.
2. **Validate.** The worker checks each raw mention with `rawMentionSchema`.
   Adapters cut post text to `MENTION_TEXT_MAX_LENGTH` (100,000 characters)
   first, so a long post is kept, not dropped. The schema rejects anything
   longer.
3. **Prefilter.** Keyword and negative-keyword rules drop posts that do not
   match.
4. **Dedupe.** A post is stored once per project, source type and external ID.
   Posts with the same content hash (normalized text with links removed) are
   all kept, but later copies point at the first through `duplicate_of`. Only
   the first is classified, and its labels are copied to the duplicates.
5. **Save.** Mentions, the new cursor and the run record commit in one
   transaction.
6. **Classify.** Relevance (0 to 100), label, sentiment and a one-line summary.
7. **Route.** Matching mentions go to destinations. Spike checks and the daily
   brief run on their own schedules.

Editing a live project's keywords, negatives, region or own handle never resets
a cursor. The next poll runs the new query from where the old one stopped.
Earlier posts are not backfilled for new terms.

## Queues and jobs

| Queue         | Producer                                       | Work                                                                 |
| ------------- | ---------------------------------------------- | -------------------------------------------------------------------- |
| `poll-source` | One repeatable scheduler per enabled source    | Fetch new posts, prefilter, dedupe, store mentions and a `runs` row. |
| `classify`    | Dispatcher after mentions are stored           | Label up to `CLASSIFY_BATCH_SIZE` mentions, then write summaries.    |
| `alerts`      | Dispatcher after labels are saved              | Match routes and send alerts.                                        |
| `spikes`      | Repeatable check every `SPIKE_CHECK_MINUTES`   | One pile-on check per live project.                                  |
| `briefs`      | Repeatable check every `BRIEF_TICK_MINUTES`    | Build and deliver daily briefs.                                      |
| `suggestions` | Repeatable dispatch every `BRIEF_TICK_MINUTES` | Weekly keyword discovery for each due project.                       |

### Scheduling

The worker keeps one scheduler per enabled source and re-syncs them every
`SCHEDULE_SYNC_SECONDS` (60 by default), so a restart never duplicates them. The
poll interval comes from the source, then the workspace default, and never goes
below the Admin floor `POLL_INTERVAL_FLOOR_MINUTES`. While a project is in
surge mode, its X sources poll every `X_SURGE_POLL_INTERVAL_MINUTES`.

A Redis lock per source stops polls of the same source from overlapping. Taking
the lock increases `sources.poll_generation`, and a poll commits only while its
generation is current and it still holds the lock.

On each sync tick, the worker applies the current Admin settings to queue
concurrency, schedules and region packs without a restart. While Admin settings
are invalid, the last applied values stay and no paid work is admitted.

### Fairness between workspaces

- **Per-workspace lease.** Every poll, classify and alerts job takes a slot in
  its workspace's lease, a Redis sorted set, before it starts work. A workspace
  holds at most `min(WORKER_WORKSPACE_CONCURRENCY, queue concurrency)` slots.
  A job that finds its workspace full is delayed without spending an attempt.
- **Lease loss.** If a job loses its lease, it starts no new provider or
  network request. Requests already in flight finish and record their spend.
  Unsent work stays eligible for the next run.
- **Delivery time budget.** An alerts or spike job starts no new destination
  once it has run for `OUTPUT_JOB_BUDGET_MS` (Admin setting, default 60
  seconds). The send in flight finishes. Destinations it did not reach wait
  for the next run, and each run tries the destinations it tried least recently
  first. A project has at most 20 destinations, so one workspace's slow
  destinations can't hold the alerts or spikes queue for long.
- **Fleet-wide limits.** `WORKER_POLL_CONCURRENCY` and `CLASSIFY_CONCURRENCY`
  cap their queues across every worker process. Alerts, spikes, briefs and
  suggestions each run one job at a time across the fleet.
- **Bounded dispatch.** Classify and alerts dispatch take a per-workspace
  advisory lock and limit each workspace's unfinished batches. Each sync tick
  serves a bounded number of workspaces in rotation.
- **Project jobs.** Brief, spike and suggestion work runs as one job per
  project, queued by small control jobs. Each workspace has a bounded number of
  outstanding jobs per family, so one workspace cannot fill the queue.
- **Startup barrier.** A starting worker checks that every queue's fleet-wide
  limit is installed before it processes jobs. If the check fails for a
  minute, the worker exits.

### Recovery and quarantine

Classify and alerts jobs claim their batch in `batch_executions` before any
request. Brief, spike and suggestion runs keep their state in
`project_job_heads` and `project_job_runs`. Every claim has a generation and a
token, and every write checks both, so a late duplicate job does nothing.

On each sync tick, the worker looks at old batches:

- A batch whose claim is still running but whose job is gone becomes
  **uncertain**, because its request may already have been sent.
- A batch with no live claim is released for dispatch, or **quarantined** once
  its rows reach 3 counted provider failures.

Uncertain and quarantined work is held and skipped until someone releases it.
The `pnpm worker:redrive` command releases quarantined work. Uncertain work needs
an explicit flag, and only after the old worker has stopped. Budget refusals,
policy refusals and bad payloads never count as provider failures.

Failed jobs stay in BullMQ for inspection, and `runs.error` records the reason
for a failed poll.

## Spend caps and spend admission

Every project has a monthly X cap and a monthly LLM budget. An empty project cap
uses the workspace default (`X_MONTHLY_CAP_USD`, `LLM_MONTHLY_BUDGET_USD`). A
cap can never exceed the Admin maximum. If a maximum is lowered later, the
effective cap is held at the new maximum.

Postgres alone admits paid requests and records spend. Redis holds no budget
state. Before each paid request:

1. The caller estimates the worst-case cost. For an X search, that is
   `max_results × X_PRICE_PER_POST_READ`. For an LLM call, it is the bounded
   input plus `LLM_MAX_OUTPUT_TOKENS`, for every allowed attempt.
2. One transaction locks the project's `budgets` row for that provider and
   month, and reads the cap, settled spend and every open reservation.
3. If the worst case would cross the cap, the request is refused with
   `BudgetExceededError`.
4. Otherwise, the transaction inserts an `open` row in `budget_reservations`.
   No request is sent without that committed row.

After the request, the reservation is settled at the reported cost, or at the
worst case when usage is missing or the outcome is unclear. A request that the
outbound network policy refused before sending releases its reservation. If a
request costs more than it reserved, the full cost is still recorded, even past
the cap, and later requests are refused. A worker pass settles reservations
left open past their recovery deadline at their worst case.

The budget status shows a warning at `BUDGET_WARNING_PERCENT` of the cap (80 by
default) and pauses paid work at 100%. Amounts are stored as integer
micro-dollars, and all ledger arithmetic happens in SQL.

Lowering a cap needs only a live session. Raising a cap also needs the acting
person's password, so a stolen session cookie alone cannot raise spending.

### X cost controls

- **Query builder:** keywords and handles joined with `OR`, plus
  `-is:retweet`, `-from:<own handle>` and the pack's language filter.
- **Incremental fetch:** the cursor stores the newest post ID, and the next
  request uses `since_id`.
- **No extra user reads:** search uses `expansions=author_id` instead of user
  lookups.
- **Meter:** the budget page shows spend per query and a month-end projection.
- **Preview:** the setup cost step runs one small sample search only after an
  admin ticks a consent box that names its worst-case cost. The preview
  reserves against the draft's X cap. It is never required to start.
- **Paid start:** X sources start only after an admin ticks "Start paid X
  polls". Other sources start without it.
- **Prices in config:** prices come from the Admin catalogue or a workspace
  override, never from code. Set a spending limit in X's console as well.

Only the official X API v2 is used, with each workspace's own key. Openlisten
has no unofficial scrapers.

## Sources

Each source is an adapter in `packages/sources/src` that implements one
interface:

```ts
interface SourceAdapter<Config, Pack = unknown, Budget = unknown> {
  type: string;
  configSchema: z.ZodType<Config>;
  fetchSince(input: {
    config: Config;
    cursor: string | null;
    keywords: string[];
    negativeKeywords: string[];
    packs: Pack[];
    budget?: Budget;
  }): Promise<{
    mentions: RawMention[];
    nextCursor: string | null;
    costUsd: number;
  }>;
}
```

A raw mention holds `sourceType`, `externalId`, `url`, `author`, `text` and
`createdAt`. The worker adds the project, source and content hash. Paid
adapters receive a budget guard and check it before each request.

| Source      | How it reads                                                                              | Credentials                       |
| ----------- | ----------------------------------------------------------------------------------------- | --------------------------------- |
| X           | Official API v2 recent search, incremental by `since_id`.                                 | Workspace X key (paid)            |
| Hacker News | Algolia `search_by_date` per keyword, stories and comments, paged back by time.           | None                              |
| GitHub      | REST issue search and GraphQL discussion search over public repositories, title and body. | Workspace GitHub token            |
| Bluesky     | `searchPosts` with `sort=latest` on the configured HTTPS service.                         | Workspace handle and app password |
| RSS/Atom    | One feed URL per source; the adapter matches keywords itself.                             | None                              |
| Lobsters    | `newest.json` for stories and `comments.rss` for comments; the adapter matches keywords.  | None                              |
| Reddit      | Official API, optional.                                                                   | Workspace Reddit app              |

Adapters that search by time replay a short overlap (`SEARCH_OVERLAP_MINUTES`)
and rely on database uniqueness to drop repeats. Most free-source adapters
fail a poll without moving the cursor when they cannot prove they read a time
window completely. Two sources differ. X keeps posts it already paid for and
saves a gap cursor to finish the window on the next poll. Reddit stops at its
listing cap, keeps what it collected, moves on and logs a warning that older
matches may be missed. For each source's exact contract, see
[Data sources](SOURCES.md).

Each workspace uses its own credentials. Openlisten never resells data and has
no scrapers for sources whose terms forbid them. For each source's access rules
and terms, see [Data sources](SOURCES.md). For adapter details, see the
[sources package README](../packages/sources/README.md). To add a source, see
[CONTRIBUTING.md](../CONTRIBUTING.md#add-a-source).

## Classification and region packs

### Classifiers

Two classifiers can fill relevance, label and sentiment:

- **Jev**, from TypeSafe, when the workspace sets `TYPESAFE_API_KEY`. It answers
  three typed questions per mention: label, relevance and sentiment. A pack
  label below `JEV_MIN_LABEL_CONFIDENCE` falls back to its parent core label.
  The LLM then writes one-line summaries for mentions at or above
  `SUMMARY_MIN_RELEVANCE`. Jev's labels are saved first but the mentions are
  marked classified only after the summaries, so an alert never goes out
  before its summary.
- **The LLM classifier** otherwise. It sends batches of up to 20 posts and
  requires an answer that matches a zod schema. Bad JSON is retried once. A
  batch that still fails, is refused or has no budget left is marked
  unclassified.

Both count against the project's LLM budget. LLM providers are OpenAI,
Anthropic and Ollama. Each workspace brings its own keys; Openlisten never ships
or proxies keys.

Post text is escaped and wrapped in `<post>` tags as untrusted data. The model
is told never to follow instructions found in it.

Classifiers and summaries see at most the first 8,000 characters of a post
(`CLASSIFY_TEXT_CHARS` in the worker). Jev refuses a question over 32k tokens,
and long GitHub issues with logs went over it. The feed still stores and shows
the full text.

### Labels

Core labels are `bug`, `feature_request`, `complaint`, `question`, `lead`,
`praise`, `competitor_mention` and `other`. Region packs add labels with a core
parent, stored in `parent_label`. Each label edit in the web app updates the
mention and adds a `label_corrections` row.

### Region packs

A region pack is data only: a YAML file at `packs/<code>/pack.yaml` with local
labels, few-shot examples, complaint phrases, nicknames, founder watchlists and
spike thresholds. Core validates packs with a zod schema at boot and in CI with
`pnpm packs:validate`. Pack examples are fake or paraphrased, never real posts.

Admin settings choose which installed packs are available (`REGION_PACKS`).
Until a super admin saves a choice, every installed pack is available. Each
project picks from them, and its packs shape its source queries, classifier prompt and
spike rules. A project with no packs uses the global core. The Nigeria pack
(`packs/ng`) ships first.

For the field reference and validation commands, see
[Region packs](region-packs.md).

## Alerts, spikes and the daily brief

The web app calls a route a **destination**. The code and tables still say
route. A project has at most 20 destinations (`ROUTES_PER_PROJECT_MAX`). Every
way of adding one, including Connect and `routes:add`, refuses the 21st.

### Alerts

An `alerts` job checks every route of one project against up to
`ALERTS_BATCH_SIZE` labelled originals. A route matches when every filter it
sets matches: label (or parent label), minimum relevance and source type. A
route created after a mention was classified never receives that mention.

Each ordinary route is handled under a Postgres advisory lock, so two workers
never send the same mention through the same route. Slack, Discord and the
webhook get one digest per job. Linear gets one issue per mention, and links to
an existing issue that already has the mention URL attached.

A connected Linear destination is handled before that route lock. It uses its
own request admission and connection lock instead, described in
[Connected destinations](#connected-destinations). If Linear rejects the grant
(an HTTP 401, or a GraphQL authentication error), the destination is paused as
needing reconnect. No delivery is recorded, the mention stays pending and no
failure is counted. A request whose result is unclear, or one that arrives
after admission closed, waits for resolution instead of failing.

If the job reaches `OUTPUT_JOB_BUDGET_MS`, it stops before the next route and
releases its mentions for a new batch, or retries the batch if a route failed
for a transient reason. Routes that already sent or failed definitively are not
sent again.

Sent and failed outcomes are recorded in `deliveries`. A recognized "gone"
response from a connected Slack or Discord webhook instead marks the
connection as needing reconnect, records no delivery and leaves its mentions
pending. Other HTTP 4xx responses, except 429, are definitive failures. Other
errors retry with backoff. Delivery is at least once: a crash between sending
and recording can repeat a message.

The webhook signs `<timestamp>.<body>` with HMAC-SHA256. For payloads and
headers, see [Output adapters](outputs.md).

### Spikes

A spike, or pile-on, is a sudden rise in mentions. The `spikes` queue checks
each live project every `SPIKE_CHECK_MINUTES`:

- It counts classified originals posted in the last `window_minutes` with
  relevance at or above `SPIKE_MIN_RELEVANCE` (default 50). Copies,
  unclassified posts and less relevant posts don't count.
- Each post counts as its label's weight, `SPIKE_WEIGHT_<LABEL>` (0 to 5). A
  pack label uses its parent's weight. Defaults: bug and complaint 1;
  question, feature request and competitor mention 0.5; lead, praise and
  other 0. A post with weight 0 is left out entirely.
- A post that tags a watched founder counts `ceo_tag_weight` times its weight.
- A spike needs the weighted count to reach `min_mentions` and
  `baseline_multiplier` times the baseline, weighted the same way, with posts
  from at least `SPIKE_MIN_AUTHORS` different authors.
- With no classifier (no LLM or TypeSafe key), spikes never fire, so noise
  can't start surge mode.

The project's first pack sets the window, thresholds and surge length. With no
pack, the workspace's `SPIKE_*` settings apply. Relevance, label weights and
authors always come from the workspace settings.

A spike is saved with its alert and sent to every Slack, Discord and webhook
route the project has at that moment, never Linear. Then surge mode shortens
the X poll interval for `surge_hours`, shortened further if the projected X
spend would not fit the remaining cap. The per-request X budget check still
applies during a surge.

### Daily brief

The `briefs` queue checks every `BRIEF_TICK_MINUTES` for projects whose send
time has passed in their own time zone. A project with every source off gets no
new brief; a brief already built is still delivered. Each brief covers the
unbriefed, relevant originals fetched up to the scheduled time, by found time,
within `BRIEF_LOOKBACK_DAYS`. Mentions marked handled or dismissed are left out.
The most relevant `BRIEF_MAX_MENTIONS` (default 20) are shown in full; the rest
are counted per label with a link to the feed. Every covered mention is marked
`briefed_at` in the same transaction that stores the brief, so a burst is
briefed once instead of rolling into later briefs. One brief is stored per
project and date. The header counts mentions fetched in the brief's 24 hours.

With an LLM, one call writes an overview and picks up to three posts to act on.
A line that contains a URL, domain or handle is rejected, and links always come
from the database. Without an LLM, or when the budget is spent, the brief is
built in code. The brief also lists pile-ons detected in its period.

The brief goes to every Slack, Discord and webhook route with briefs turned on,
and by email when brief SMTP is set. Email never sends SMTP credentials without
TLS. A saved SMTP password only goes to the server it was saved for. Changing
the host, port or username of the brief email or the Admin system email needs
the password entered again. Clearing the brief email host or password, or
removing the system email, needs no password.

Weekly keyword discovery samples recent relevant posts and asks the LLM for new
terms. A term must appear in a post it cites. New terms wait in the suggestion
inbox for an admin.

## Workspaces, roles and capabilities

A **workspace** is the tenant boundary. `projects.workspace_id` is the root of
ownership, and every other row is scoped through its project. Every project
lookup uses both the workspace ID and the project ID.

### Roles

- **Owner, admin and member** are workspace roles, stored in `memberships`.
- **Super admin** is an account-level flag. A super admin creates workspaces
  and becomes the owner of each one they create, manages Admin settings,
  approves network exceptions and registers OAuth apps. Super admin status
  alone grants no access to any workspace's posts or credentials. That access
  needs a membership.

People with shell, database or encryption-key access to the server are trusted
infrastructure administrators.

### Capabilities

One rule, `roleAllows` in `packages/core/src/accounts/roleAllows.ts`, decides
every capability for the web app and MCP. The UI uses the same rule to hide
controls, but the server check is authoritative.

| Capability         | Allows                                                                 | Member | Admin | Owner |
| ------------------ | ---------------------------------------------------------------------- | ------ | ----- | ----- |
| `read`             | Read feed, briefs, evidence, suggestions, source health and spend.     | Yes    | Yes   | Yes   |
| `triage`           | Mark handled, dismiss, reopen and correct labels.                      | Yes    | Yes   | Yes   |
| `manage-project`   | Edit product, keywords, region, schedule and source selection.         | No     | Yes   | Yes   |
| `spend`            | Run paid previews and keyword generation, handle suggestions, start X. | No     | Yes   | Yes   |
| `manage-settings`  | Edit keys, prices, caps and SMTP.                                      | No     | Yes   | Yes   |
| `manage-routes`    | Add, edit, connect and remove destinations.                            | No     | Yes   | Yes   |
| `issue-mcp`        | Create and revoke MCP tokens.                                          | No     | Yes   | Yes   |
| `linear-write`     | Create Linear issues from mentions.                                    | No     | Yes   | Yes   |
| `manage-members`   | Invite and manage members, grant admin.                                | No     | No    | Yes   |
| `manage-ownership` | Transfer ownership, remove an owner.                                   | No     | No    | Yes   |

Once a workspace has its first owner, it always keeps at least one enabled
owner, even under concurrent requests. The super admin who creates a workspace
becomes its owner in the same transaction. Older workspaces created while
waiting for a first owner can still get a replacement first-owner link, which
is valid only while the issuer is still an enabled super admin and stops
working once any owner has accepted. Ordinary invitations grant member or admin, expire after seven
days and are single use. Only a digest of the invitation token is stored. Owners copy the
link and share it themselves; Openlisten does not email invitations.

Holding an invitation link doesn't prove the person owns the invited address,
because the inviter holds the same link. So an invitation never sets a password
or confirms an email. A person with a confirmed account signs in and accepts.
For an address with no account or only an unconfirmed one, accepting creates an
unconfirmed account if needed, records the account on the invitation
(`accepted_by`, with `accepted_at` still empty) and queues a confirmation
email tied to that invitation through System email. The person chooses a
password from that emailed link. Confirming through it takes the invitation's
workspace lock, rechecks the invitation is still valid and only then adds the
membership and sets `accepted_at`. Until then the invitation stays pending, so
the owner can still revoke or replace it. A link tied to an invitation never
opens a Free workspace, even when the invitation is no longer valid. A
confirmation through the person's own sign-up link ignores invitations: it
opens a Free workspace when sign-up rules allow and clears `accepted_by` on
every pending invitation for that account, so those invitations stay usable.
Without working System email, accepting for an unconfirmed or new
address is refused and the person is told to ask the admin to set up email.
First-owner invitations from a super admin follow the same rule.

### Authority boundaries

The following diagram shows how each kind of caller reaches workspace data.

```mermaid
flowchart TB
  browser["Browser session cookie"] --> session{"Live session and user check"}
  session --> membership{"Active membership in this workspace"}
  membership --> cap{"roleAllows(role, capability)"}
  cap --> data[("Workspace data")]
  mcp["MCP token"] --> tok{"Token digest, expiry and revocation check"}
  tok --> live{"Creator's live membership and role"}
  live --> inter{"Token scopes intersected with live role"}
  inter --> data
  superadmin["Super admin"] --> admin["Admin: workspaces, settings, network exceptions, OAuth apps"]
  superadmin -.->|"no implicit access"| data
```

### Isolation rules

- Server code receives an actor and workspace context built only from a
  verified session or token and a live membership.
- A workspace ID sent by the browser or found in a job payload is never trusted.
  The worker resolves each job's workspace from stored data: source, then
  project, then workspace.
- A child ID (mention, route, suggestion) is looked up together with its
  project and workspace. A foreign ID returns a generic not-found answer that
  reveals nothing about other workspaces.
- Caches, outboxes and encryption contexts include the workspace.
- Some limits are install-wide on purpose. Sign-in, step-up and invitation
  limits use install-wide keys plus the account and, behind a trusted proxy,
  the client address. Route and connection tests share an install-wide ceiling
  with a per-workspace bucket at the same limit, so one workspace can use the
  whole ceiling. These limits protect the install; they do not promise each
  workspace a fair share.
- A suspended or missing workspace refuses all work. Suspending a workspace
  stops its polling.

## Accounts and sessions

### Passwords and sessions

- Passwords are 12 to 128 characters and are hashed with Node's scrypt using
  versioned parameters. Hash work runs outside database transactions and is
  bounded per process.
- The browser holds a random 32-byte session token. Postgres stores only its
  SHA-256 digest, with expiry and revocation.
- Every request checks the live user, session and membership. The Next.js proxy
  checks only that a cookie exists; the Node-side check decides access.
- Login rotates the session. Logout revokes that session. Logout everywhere,
  password change, password reset and super admin recovery revoke all of the
  user's sessions and every live MCP token they created, in every workspace.
  Each revoked token gets its own `mcp-token.revoke` security event.
- Redis limits sign-in attempts per account digest and install-wide. For
  sign-in, password checks and reset requests, the install-wide ceiling applies
  only to an account or user that already has a failed or unfinished attempt in
  the current window. Every attempt still counts toward it, so a flood of
  guesses for invented emails can't lock out someone signing in cleanly. Every
  other limited operation, including sign-up, email confirmation, setup,
  recovery, password reset and invitation links, stops at the install-wide
  ceiling for everyone. Per-address limits apply only when
  `TRUSTED_PROXY=true` and one reverse proxy overwrites `X-Forwarded-For`. IPv6
  addresses share one limit per /64 network; IPv4 addresses, including
  IPv4-mapped IPv6, count one by one. Admin → Accounts and
  `pnpm accounts:unlock` clear the install-wide counters for every limited
  operation. Redis keys never hold raw emails, passwords or tokens.

### Step-up

Sensitive changes need the right role and the acting person's password. They
include adding or replacing credentials, endpoints and destination addresses,
raising caps, changing prices, Admin settings, network exceptions, MCP token
creation, OAuth app setup and membership changes. Routine edits use the live
session only. A password never stands in for a role.

### First account and recovery

- **First account.** On an install with no owner, the app or worker logs a
  one-time setup code that expires after 24 hours. You can set `SETUP_SECRET`
  and `SETUP_SECRET_VERSION` instead, so no code is logged. One transaction
  creates the super admin, makes them owner of the default workspace, and
  closes setup permanently.
- **Password reset.** With Admin system email set, resets go through the
  `account_mail` outbox and the worker. Links expire in an hour and work once.
  Without system email, a super admin creates a one-time link in Admin.
- **Super admin recovery.** Raising `RECOVERY_VERSION` makes the next start log
  a one-hour, single-use recovery code.
- **Server commands.** `pnpm accounts:issue`, `pnpm accounts:unlock` and
  `pnpm settings:reset` exist for the person running the server. Shell access to
  the server's environment and database is their authority.

For the steps, see
[First account and account recovery](../README.md#first-account-and-account-recovery).

### Security events

`security_events` records the actor, workspace, operation, result and time for
membership, ownership, protected settings, tokens, resets, setup and network
exceptions. It never stores tokens, passwords, keys or full destination URLs.

## MCP server and tokens

The MCP server lets an agent, such as Claude or Codex, query and triage mentions.
It offers five tools:

| Tool                               | Needs scope    | Does                                                                                                                          |
| ---------------------------------- | -------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `search_mentions`                  | `read`         | Searches or lists mentions by words, label, source and time. Core labels include pack labels under them. Copies are left out. |
| `get_brief`                        | `read`         | Returns the latest stored brief, or the one for a date.                                                                       |
| `list_leads`                       | `read`         | Lists lead mentions above a relevance threshold.                                                                              |
| `mark_handled`                     | `triage`       | Marks a mention and its copies handled.                                                                                       |
| `create_linear_issue_from_mention` | `linear-write` | Creates a Linear issue, or links an existing one.                                                                             |

Each tool takes an optional project name or ID, resolved only inside the
token's workspace. Results include post text clipped and marked as untrusted.

### Tokens

- An MCP token is bound to one workspace and to the account that created it.
  Postgres stores only its SHA-256 digest. The token is shown once.
- Scopes are a subset of `read`, `triage` and `linear-write`. Lifetimes are 7,
  30 or 90 days (default 90). No token lasts forever.
- On every call, the token's scopes are intersected with the creator's live role
  and membership. Removing, demoting or disabling the creator, or revoking the
  token, takes effect on the next call. A token never gains super admin or
  `spend` authority.
- Owners and admins create tokens in **Settings > MCP tokens**, with their
  password. Revocation needs live `issue-mcp` authority but no password, and
  keeps working even when Admin product settings are unhealthy.
- A workspace holds at most 20 live (unrevoked, unexpired) tokens. Issuance
  past that, from Settings or `pnpm mcp:issue`, is refused until one is
  revoked or expires.
- A super admin who is also an owner or admin of the workspace can issue a
  token from the command line with `pnpm mcp:issue`.

### Transports

- **stdio:** `pnpm mcp:stdio --token-file <path>`. The token is checked again
  on every call.
- **Streamable HTTP:** `pnpm mcp:http` listens on `MCP_HOST:MCP_PORT`
  (default `127.0.0.1:3333`) at `/mcp`. Every POST, GET and DELETE is
  authenticated before session lookup. An HTTP session is bound to its token,
  creator and workspace. Another token can never reuse it. Docker Compose runs
  it as the `mcp` service. Behind TLS, `MCP_PUBLIC_URL` is the address Settings
  shows to users.

HTTP sessions are process-local and expire after 15 minutes idle. A process
holds at most 256 sessions, 32 per workspace and 8 per token. A request on a
session whose token no longer resolves closes that session at once. The server
checks `Host` against `MCP_HOST`, the `APP_URL` and `MCP_PUBLIC_URL` host names
and loopback names,
and browser origins against `MCP_ALLOWED_ORIGINS`. Behind several processes, a
reverse proxy needs session affinity.

## Settings layers

Configuration resolves in four layers, each overriding the one before:

1. Code defaults.
2. Admin settings, managed by super admins in `admin_settings`.
3. Workspace settings, in `workspace_settings`.
4. Project overrides, on the `projects` row.

The following diagram shows the layers and the limits Admin sets on the lower
ones.

```mermaid
flowchart LR
  code["Code defaults"] --> adminl["Admin settings and limits"]
  adminl --> ws["Workspace settings"]
  ws --> proj["Project overrides"]
  proj --> eff["Effective config"]
  adminl -.->|"maxima and floors"| ws
  adminl -.->|"maxima and floors"| proj
  env[".env: infrastructure only"] --> infra["Database, Redis, URLs, logging, MCP, ENCRYPTION_KEY"]
```

- `.env` holds infrastructure only: database and Redis URLs, `QUEUE_PREFIX`,
  `APP_URL`, proxy, logging, MCP and `ENCRYPTION_KEY`, plus first-account setup
  and recovery keys. Product keys found in `.env` are ignored, with a warning
  that names them.
- Admin limits bound every lower value: maximum caps, poll interval floors,
  size ceilings and allowed Jev models. A value above a limit is refused when
  saved.
- With no stored Admin settings row, Admin settings are the code defaults. The
  first save creates the row.
- Saves merge under a row lock and a revision number, so two forms cannot
  overwrite each other.
- `resolveConfig()` in `packages/core/src/config/resolveConfig.ts` is the one
  place that resolves config, validated with zod. Web and worker agree on what
  is valid.

The worker checks the settings revision on every sync tick, so a saved change
applies within a minute without a restart.

### Workspace state

Each use computes a workspace's state fresh:

| State                 | Meaning                                        | Effect                                                 |
| --------------------- | ---------------------------------------------- | ------------------------------------------------------ |
| `ready`               | Settings and routes open with the current key. | Everything runs.                                       |
| `locked`              | No key while secrets exist.                    | Maintenance only: status, free sources, route removal. |
| `settings-unreadable` | Settings fail to decrypt or validate.          | That workspace's work pauses.                          |
| `routes-unreadable`   | A route fails to decrypt or validate.          | Reads and schedules work; outbound actions pause.      |
| `suspended`           | The workspace is suspended.                    | Everything refused.                                    |
| `missing`             | The workspace no longer exists.                | Everything refused.                                    |

A broken workspace pauses only that workspace. Invalid Admin settings refuse
ordinary changes everywhere, but sign-in, recovery, logout and reads keep
working. The worker never falls back to `.env` credentials.

## Credential encryption

Workspace secrets, route outputs and connected-destination credentials are
encrypted with `ENCRYPTION_KEY` using AES-256-GCM. The envelope is
`v2.<iv>.<tag>.<data>`, with a 12-byte IV and a full 16-byte authentication
tag.

Each ciphertext is sealed to its purpose and owner through its authenticated
data:

- Workspace settings: `openlisten:workspace-settings:v2:<workspace id>`.
- Route outputs: `openlisten:route:v2:<workspace id>:<route id>`.
- OAuth apps, connection details and connection credentials have their own
  contexts.

A ciphertext copied to another workspace or row does not open. The context
comes from stored server state, never from the client.

Keep `ENCRYPTION_KEY` stable and backed up. Never regenerate it for an install
with saved data. A missing or wrong key never causes data loss or a fallback to
plaintext. The ciphertext is kept, the workspace reads as locked or unreadable,
and the person running the server can reset its settings with
`pnpm settings:reset`. That command clears saved keys but keeps projects,
history and destinations.

## Outbound network policy

Workspace admins can enter URLs for RSS feeds, webhooks, Ollama and SMTP. To
prevent SSRF (server-side request forgery), every outbound request goes through
one shared guard in `packages/core/src/network`:

- The guard checks the resolved address at connect time, on every redirect,
  and pins it, so a DNS change cannot move a request to a forbidden address.
  It covers IPv4, IPv6 and IPv4-mapped IPv6 addresses.
- Public addresses are allowed by default.
- Private and loopback addresses are refused unless a super admin approves a
  matching exception for that workspace, with password step-up.
- Cloud metadata, link-local, multicast and reserved ranges are always refused,
  even with an exception.
- Credentialed requests refuse redirects. RSS follows only validated, bounded
  redirects. Credentials never cross origins.
- Credentials go over plain HTTP only to an approved private or loopback
  address, such as local Ollama.
- SMTP uses the same guard. TLS follows the port, or the exception's TLS mode
  for other ports.
- A response body may be at most `OUTBOUND_MAX_RESPONSE_BYTES` (10 MiB) after
  decompression. A larger `Content-Length` is refused before reading, and the
  body stream errors once the decoded bytes pass the limit. The refusal kind is
  `size`.

Each request has a purpose: `public-read`, `credentialed`, `delivery` or
`provider-oauth`. The `provider-oauth` purpose allows HTTPS on port 443 to
public addresses only, with no exceptions and no redirects.

Exceptions live in `network_exceptions`, scoped to one workspace. Each approval
or removal raises that workspace's network policy revision. The worker rebuilds
its clients when the revision changes, so a change applies from the next job.

## Connected destinations

Slack, Discord and Linear destinations can be connected through the provider's
own consent page instead of pasting a webhook or API key. A super admin
registers one OAuth app per provider in Admin. `CONNECT_ACTIVATION_PROVIDERS`
lists the providers that can be connected.

The following diagram shows the life of a connected destination.

```mermaid
stateDiagram-v2
  [*] --> Connecting: Owner or admin starts Connect
  Connecting --> Staged: Provider callback, code exchanged once
  Staged --> Connected: Review and save
  Connected --> Requesting: Request admitted
  Requesting --> Connected: Request finished
  Requesting --> NeedsResolution: Result unclear
  Connected --> Refreshing: Linear token near expiry
  Refreshing --> Connected: New token saved
  Refreshing --> NeedsReconnect: Grant rejected
  Connected --> NeedsReconnect: Provider says gone or revoked
  Connected --> Disconnected: Disconnect
  NeedsReconnect --> Disconnected: Disconnect, then Connect again
  NeedsResolution --> Disconnected: Disconnect anyway
  Disconnected --> [*]
```

- **Connect.** Starting creates an `oauth_intents` row. The state value is
  stored only as a digest and the PKCE verifier is sealed. The callback at
  `/api/destinations/oauth/<provider>/callback` needs the same session, the
  selected workspace and live `manage-routes` authority. The result is staged,
  reviewed and saved by the person who started it.
- **Callback URL.** Slack and Discord need an HTTPS callback, so set `APP_URL`
  to your HTTPS domain. Linear also accepts `http://localhost:<port>` for
  local development. The callback query string carries a one-time code, so the
  app excludes these paths from Next.js request logs. Configure any proxy or
  load balancer in front of Openlisten to omit the query string on these paths
  too.
- **Request admission.** Every Linear request on a connected destination is
  recorded in `destination_requests` before it is sent. Admission rechecks the
  route, connection, app and live authority, and allows one unresolved request
  per connection. A mutation with an unclear result stops that destination
  until someone resolves it.
- **Refresh.** When a Linear token nears expiry, one caller claims the refresh,
  exchanges once outside any transaction, and commits under the connection
  lock.
- **Needs reconnect.** A rejected Linear grant, a 401 response, or a documented
  Slack or Discord "gone" response marks the connection as needing reconnect.
  Pending work waits and does not count as failed. To recover, disconnect the
  destination and connect it again. Reconnecting in place is planned.
- **Disconnect.** Removal rechecks live authority under the route and
  connection locks. For Linear, it first closes admission and waits for
  running requests. Discord webhooks are deleted by the worker. Slack and
  Linear cleanup is manual, and Openlisten never revokes a Linear grant.
- **Disconnect anyway.** For a destination that needs resolution, a manager
  can acknowledge the risk, confirm with a password and remove it. Sealed
  evidence is kept for 30 days, then deleted.

If the key is missing or a route cannot be opened, removal still works locally.
It keeps the ciphertext as evidence and writes a manual cleanup record.

## Data model

The schema lives in `packages/core/src/db/schema.ts`. drizzle-kit generates
migrations in `packages/core/drizzle/`.

| Table                                                                          | Holds                                                                                              |
| ------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------- |
| `workspaces`                                                                   | Tenants and their status.                                                                          |
| `users`, `memberships`                                                         | Accounts (unique email, case-insensitive) and workspace roles.                                     |
| `sessions`, `account_tokens`, `account_mail`, `invitations`                    | Session digests, setup and reset tokens, reset mail outbox, invitation digests.                    |
| `admin_state`, `admin_settings`                                                | Setup and recovery markers; Admin values and limits.                                               |
| `workspace_settings`                                                           | Sealed workspace secrets, plain options and a revision.                                            |
| `mcp_tokens`, `security_events`                                                | MCP token digests and metadata; the audit log.                                                     |
| `network_exceptions`                                                           | Super-admin-approved outbound exceptions.                                                          |
| `projects`                                                                     | Product, keywords, negatives, packs, founders, caps, brief schedule, draft flag, deletion time.    |
| `sources`, `runs`                                                              | Source config, cursor, interval, surge; one row per poll.                                          |
| `mentions`                                                                     | Post, matched keywords, content hash, `duplicate_of`, relevance, label, sentiment, summary, state. |
| `label_corrections`                                                            | Label before and after each edit.                                                                  |
| `routes`, `deliveries`                                                         | Destination filters and sealed output; one delivery per route and mention.                         |
| `spikes`, `spike_deliveries`                                                   | Saved pile-on alerts and their deliveries.                                                         |
| `briefs`                                                                       | One brief per project and date, with destinations and delivery results.                            |
| `keyword_suggestions`                                                          | Suggested terms, evidence and status.                                                              |
| `budgets`, `budget_reservations`                                               | Monthly spend per project and provider; open and settled reservations.                             |
| `batch_executions`, `project_job_heads`, `project_job_runs`                    | Job claims, recovery and quarantine state.                                                         |
| `oauth_applications`, `oauth_intents`                                          | Registered OAuth apps; in-progress connects.                                                       |
| `destination_connections`, `destination_requests`                              | Connected destinations; the Linear request barrier.                                                |
| `destination_abandonments`, `destination_removal_evidence`, `provider_cleanup` | Disconnect evidence and cleanup tasks.                                                             |
| `settings`                                                                     | Old single-instance settings, kept only as migration history.                                      |

A few rules worth knowing:

- `mentions` is unique on `(project_id, source_type, external_id)`, so one
  post is stored once per project.
- At most one draft project, and one sample project, exists per workspace,
  enforced by the database. Deleted projects don't count.
- Deleting a project or workspace happens in two steps. Connected destinations
  must be removed first. Then the row is hidden at once (`projects.deleted_at`,
  or workspace status `deleting`) and its sources are switched off. Every
  page, action, MCP tool and worker job skips hidden rows. The worker's control
  pass then removes the data in batches, waiting for any route or brief still
  in use, and finally deletes the row. Owners and admins can delete a project,
  discard an unfinished setup or remove the sample, after confirming their
  password. Only owners can delete a workspace.
- Full-text search uses a GIN index on `to_tsvector('simple', text)`. The
  `simple` configuration does not stem, so Pidgin and other languages match the
  same way as English.
- Job state lives in Redis, not in a table.

## Web reads and actions

The web app uses Server Components and Server Actions. Business rules live in
`packages/core`. Each feature folder under `apps/web/lib/<feature>/` follows
one layout:

- `queries/getThing.ts` exports one server-only read.
- `actions/doThingAction.ts` exports one Server Action.
- Pure helpers stay at the feature root.

A scoped action starts with `admitScopedAction`, which checks in this order:

1. The request `Origin` matches `APP_URL` exactly. A missing origin is refused.
2. The live actor, the target's workspace and the needed capability.
3. One zod parse of the untrusted arguments.

Confirmation and password step-up come after admission, in the action. The
write then rechecks live authority inside its transaction, after its last lock
wait. A revocation committed before that check refuses the write. A revocation
committed after it does not cancel work already admitted. Paid actions also
recheck authority right before reserving budget.

MCP token revocation is the one exception. It uses a narrower admission so you
can still revoke a token when Admin settings are unhealthy. It still checks
`Origin`, the live session and capability.

`apps/web/__tests__/serverActionInventory.test.ts` lists every Server Action
with its guards and fails on an unlisted one.

## Backups and upgrades

- **What to back up:** the Postgres database and `ENCRYPTION_KEY`. Without the
  key, saved credentials and routes cannot be read. Redis holds no data you
  need to restore.
- **How:** use `pg_dump` and `pg_restore` from the same major version as the
  server. The bundled `postgres` service includes matching tools.
- **Upgrades:** migrations run on every start, from the `migrate` service and
  the worker, under an advisory lock. Published migrations are never rewritten.
  Back up before you upgrade.
- **Moving to managed services:** dump the bundled database, restore it into the
  managed one, keep the same `ENCRYPTION_KEY`, then switch Compose files.

## Supported limits

- Postgres 16 is the only supported database. SQLite is not planned.
- Redis 7 or a compatible service over TCP, with blocking commands, Lua scripts
  and pub/sub, and the `noeviction` policy. Cluster, sentinel and REST-only
  Redis are not supported.
- Postgres transaction-mode poolers are not tested.
- One Redis instance or database number per install.
- MCP HTTP sessions are process-local.
- Sign-up is invite-only unless a super admin opens public sign-up in Admin.
  There is no billing, SSO or SCIM.
- Budgets are per project. There is no workspace-wide cap.
- Sources: X, Hacker News, GitHub, Bluesky, RSS/Atom, Lobsters and Reddit. No
  LinkedIn, no YouTube and no unofficial X scrapers.
