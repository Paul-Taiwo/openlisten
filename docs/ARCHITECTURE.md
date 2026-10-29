# Architecture (v1)

Small on purpose: one TypeScript monorepo, four services (app, worker, Postgres, Redis), one `docker compose up`.

## Components

```
apps/web          Next.js UI (setup wizard, feed, briefs, budget, suggestions)
apps/worker       BullMQ workers + repeatable jobs on Redis; polls sources,
                  classifies, routes alerts, spike checks, daily brief,
                  weekly keyword suggestions
packages/core     types, Drizzle schema, pipeline, dedupe, budgets, pack loader
packages/sources  one adapter per file: x, hn, github, bluesky, rss, lobsters, reddit
packages/llm      provider interface: openai, anthropic, ollama (OpenAI-compatible URL)
packages/outputs  slack, discord, linear, webhook (HMAC), email (SMTP)
packages/mcp      MCP server (stdio + streamable HTTP) over the same Postgres DB
packs/            region packs (YAML), validated at boot and in CI
```

Postgres is the only supported database and the source of truth. Redis holds queues, caches and fast counters; losing Redis loses no data, only in-flight jobs, which are re-scheduled on boot. SQLite is not planned.

## Queues and data flow (BullMQ on Redis)

| Queue         | Producer                                                                 | Job                                                                            | Notes                                                                     |
| ------------- | ------------------------------------------------------------------------ | ------------------------------------------------------------------------------ | ------------------------------------------------------------------------- |
| `poll-source` | repeatable job per source, interval from config (surge mode shortens it) | fetch new posts since cursor, prefilter, dedupe, insert mentions, write `runs` | jobId per source so polls never overlap; concurrency limited per provider |
| `classify`    | `poll-source` after insert                                               | Jev or `classifyBatch` on up to 20 unclassified mentions, then LLM summaries   | retries with backoff; LLM budget checked first                            |
| `alerts`      | `classify` after labels are saved                                        | routes engine (Slack, Discord, Linear, webhook), spike detector                | idempotent per (mention, route)                                           |
| `spikes`      | repeatable check every `SPIKE_CHECK_MINUTES`                             | one spike check per live project                                               | its own lane, so a busy alert backlog never delays spike checks           |
| `briefs`      | repeatable check every `BRIEF_TICK_MINUTES`                              | daily brief                                                                    |                                                                           |
| `suggestions` | repeatable dispatch every `BRIEF_TICK_MINUTES`, one job per due project  | weekly keyword discovery                                                       |                                                                           |

Scheduling: the worker keeps one BullMQ job scheduler per enabled source (`source:<id>`, every `poll_interval_minutes`, or the workspace's `POLL_INTERVAL_MINUTES` or `X_POLL_INTERVAL_MINUTES` when that column is empty, never below a super admin's `POLL_INTERVAL_FLOOR_MINUTES`, or `X_SURGE_POLL_INTERVAL_MINUTES` while `surge_until` is in the future) and re-syncs them every `SCHEDULE_SYNC_SECONDS`, so restarts never duplicate them. Editing a live project's keywords, negatives, region or own handle in Settings never touches a cursor: the next poll runs the new query from where the old one stopped, and earlier posts are not backfilled for new terms (an unfinished X gap finishes its older pages with the new query). A Redis lock per source (`poll-lock:<id>`) stops polls of one source overlapping. Taking the lock bumps `sources.poll_generation`, and a save commits only while that generation is current and the lock is still held. Each poll validates adapter output with `rawMentionSchema`, applies the keyword prefilter, saves mentions, the cursor and its `runs` row in one transaction, then a dispatcher assigns durable batch IDs (`classify_batch_id`) and queues classify jobs of `CLASSIFY_BATCH_SIZE` under them. Retries use exponential backoff; an exhausted budget is not retried.

Flow: scheduler -> `poll-source` -> Postgres `mentions` -> `classify` -> Postgres labels -> `alerts` -> outputs. The web app enqueues background jobs (for example "poll now") but never runs them. Two short paid requests run in the web app itself, each with a budget reservation: setup keyword suggestions (LLM) and the consented X cost preview.

Fairness between workspaces:

- **Per-workspace lease.** Every poll, classify and alerts job takes a slot in its workspace's lease after admission, and releases it when it ends.
  - The lease is a Redis sorted set of owner tokens, `<QUEUE_PREFIX>:inflight:<queue>:<workspace>`, timed by Redis `TIME`.
  - It holds `min(WORKER_WORKSPACE_CONCURRENCY, that queue's concurrency)` slots, renewed every `POLL_LOCK_SECONDS / 3`.
  - A job that finds its workspace full is delayed for a few seconds without spending an attempt. Its admission is rechecked from scratch when it runs again.
  - Fairness is not preemptive: a workspace may hold every slot until its admitted jobs finish.
- **Lease loss.** When a renewal fails, the job starts no new provider or network request. Requests already in flight finish and settle their spend.
  - Poll keeps the pages it fetched and a cursor that never skips an unfetched page. X keeps its gap cursor.
  - Classify and alerts release only the mentions they did not finish.
  - Every paid LLM or Jev call goes through a job-local transport that refuses to send once the lease is lost. Brief, spike and route deliveries, SMTP included, check before each send. A refused request counts as never sent, so it records no spend, and the job completes without a retry. Unsent work stays eligible for the next run.
  - None of these is retried because of the loss.
- **Fleet-wide concurrency.** `WORKER_POLL_CONCURRENCY` and `CLASSIFY_CONCURRENCY` cap each queue across every worker process, and alerts, spikes, briefs and suggestions each run one job at a time across the fleet.
- **Dispatch.** Classify and alerts dispatch take a per-workspace advisory lock.
  - Under that lock they count the workspace's unfinished batches against `min(WORKER_WORKSPACE_CONCURRENCY, queue concurrency) * 50`, and create new batches only up to that number. Draft projects are left out.
  - Each sync tick serves at most 20 workspaces, in rotation from a Redis cursor.
  - One worker process runs one sync tick at a time. A tick that starts while another is running waits for it and shares its result.
  - An alerts batch is finished when it is stamped `alerts_settled_at`. That happens after no route, no matching route, or every delivery sent or definitively refused. A missing key, an unreadable route or a draft project releases the batch instead.
- **Project jobs.** Brief builds, brief deliveries, spike checks and keyword discovery run as one job per project, queued by cheap control jobs.
  - Each control run serves at most 10 workspaces, in rotation, and queues work for at most 5 projects per workspace. A project can get both a brief build and a delivery in the same run. A per-workspace project cursor makes sure projects left out are reached on later runs.
  - Each workspace may have at most 10 of these jobs outstanding per family, tracked in a Redis hash under the workspace (`<QUEUE_PREFIX>:outstanding:<family>:<workspace>`). The hash holds one entry per project and job kind, so the same work never overlaps.
  - Project jobs retry with the usual attempts and backoff (`POLL_JOB_ATTEMPTS`, `POLL_BACKOFF_MS`). An entry is freed only when its own job has completed, or has vanished and is past a short grace. A delayed, waiting, active or failed job keeps it, so a failed paid build is never replayed automatically.
  - Every job checks that it still owns its entry after admission and its lease, before any work. A late duplicate does nothing.
  - Control jobs have no priority and project jobs do, so control always runs first.
- **Startup barrier.** Before any dispatch or job processing, a starting worker reconciles and then checks that every queue's fleet-wide limit is installed, from healthy Admin settings. Another process may install them; the check only reads the queues. It retries for up to a minute, then exits, so a worker never runs with only its own local limits.
- **Live Admin settings.** On every sync tick the worker reconciles queue concurrency, schedule intervals and region packs with the current Admin settings, without a restart.
  - Shared effects run under a short Redis lock, against a fresh read, and change only what differs from the actual queue state.
  - Each process sets its own worker concurrency.
  - While Admin settings are invalid, the last applied values stay and no paid work is admitted.

Recovery, quarantine and re-drive:

- **Batch claims.** A classify or alerts job claims its batch in `batch_executions` under the workspace's dispatch lock before it can make any request. The claim has a generation and an attempt token.
  - It works only on rows still assigned to its batch.
  - Every write checks both the claim token and that ownership.
  - Duplicates take their original's label or summary only after the original is proven owned.
  - A second attempt of the same batch (a BullMQ rerun) is delayed while the first still holds the claim. It never takes over.
  - A job finishes only after every request it started has returned and its usage is recorded. Finishing and releasing or settling the rows happen in one transaction.
- **Failures.** On a job's final attempt, a provider or delivery failure (a typed `ProviderOutcomeError` that is attributable) adds one to the failure count of the rows still unfinished, once per batch. Budget, policy and stop refusals, definitive rejections, bad payloads and storage errors never count. Anything else that fails after requests began marks the batch uncertain instead of finished.
- **Recovery.** Each sync tick, for the workspaces it serves, the worker checks up to 10 batches per family that were queued more than 15 minutes ago. It walks them with a cursor, so batches further on are not hidden behind live ones. The Redis job-state reads share a 2 second budget. Then, under the dispatch lock, and only if the claim has not changed since it was read:
  - a batch with a running claim whose job is gone or finished becomes **uncertain**;
  - a batch with no claim or a finished claim is released for dispatch, or **quarantined** once its rows reach 3 failures.

  Uncertain and quarantined rows are held (`*_held_at`, `*_held_reason`). They are excluded from dispatch, the outstanding count, recovery and processing.

- **Project jobs.** Brief, spike and suggestion jobs keep their state in Postgres (`project_job_heads`, `project_job_runs`), with a generation and token per run.
  - A run is reserved before it is queued and claimed under the `project-jobs` lock. The claim also checks the run still owns its Redis slot.
  - A slot that never started gets a cancelled record, so a late copy does nothing.
  - A run that vanished while running is uncertain, and blocks its project and kind.
  - A stop between requests is recorded as stopped and released, not held as uncertain. Results already saved are kept, but a paid step that finished before the stop may be paid for again on the next run, within the caps.
  - A provider failure counts once per generation. It is retried after an hour, and quarantined at 3.
  - Only a newer successful run resets the count. Postgres decides first, and the Redis slot is freed after that.
- **Re-drive.** `pnpm worker:redrive --workspace <id> --family classify|alerts|briefs|spikes|suggestions [--project <id>]` releases quarantined work. Uncertain work needs `--accept-uncertain`, and only after the old worker has been stopped, because the uncertain request may already have been sent once. The command never touches running work, successful classifications, settled deliveries, brief rows or `suggested_at`. It refuses a project outside the workspace, and it does nothing while instance settings are invalid.
- **Alert route eligibility.** A route is skipped for a mention when the route's known creation time (`routes.created_at`) is later than the mention's `classified_at`. Routes created before this column existed have no creation time and stay eligible. Mentions without `classified_at` are never sent as alerts. Briefs and spikes work differently: they record their destinations when the brief is built or the spike detected.
- **Retention.** Finished claims, and released or cancelled project runs, are pruned after 30 days, 500 rows per tick, keeping each project's latest run and anything uncertain. Job slots of deleted workspaces are removed by a bounded Redis scan that resumes where it stopped. Classify and alert batch jobs are kept for a day after success, up to the latest 1,000, and for 7 days after failure.

- **Budget reservations:** spend is admitted and recorded only in Postgres. A paid request reserves its worst case in one transaction that locks the project/provider/month `budgets` row, reads the cap, settled spend and every open reservation on that connection, refuses with `BudgetExceededError` if the worst case would cross the cap, and inserts an `open` `budget_reservations` row (its id, UTC admission month, safe `operation` and ledger `query_key`, `worst_micros`, and `created_at`/`recover_after` from one `clock_timestamp()` sample). No request is sent without that committed row; a lost commit acknowledgement is resolved by looking the exact row up. Settle and release are conditional transitions under the same budget-row-then-reservation lock order, with the `budgets` increment in the same transaction, so a retry never posts twice. Each settled row records its cost basis: `reported` (provider usage), `conservative` (worst case because usage was missing or a failure was ambiguous) or `recovered` (worker). A worker pass settles `open` rows past `recover_after` at their worst case as `recovered`, skipping a budget row another transaction holds; a later actual for that row is accepted once, adding only an increase, never refunding. A request that the outbound policy refused before sending anything (`refusedBeforeDispatch`) releases its reservation. If a request costs more than its reservation, the full actual cost is recorded, even past the cap, and later requests are refused. `budgets.spent_usd` is unbounded `numeric`; amounts are integer micro-dollars up to 999,999,999,999 and all ledger arithmetic happens in SQL. Released and reported/conservative rows are pruned two months after their month; open and recovered rows are kept. The budget page notes estimated spend and amounts reserved for requests in progress. Redis holds no budget state. After a failed paid request, callers close the reservation through `closeAfterFailure` (release when nothing was spent, otherwise settle conservatively). If that close also fails, one error log keeps both identities (the request failure and the accounting failure, each as a safe name and code) with the project, provider and fixed `operation`, and the accounting error is still thrown, so retries are unchanged. The one-hour recovery deadline (`RESERVATION_RECOVERY_MS`) is an operational bound, not proof a request ended: with default settings the longest reservation is an LLM classification batch (two attempts of `LLM_REQUEST_TIMEOUT_MS` 120 s each, provider retries off), then a single brief, summary or keyword call (120 s), a Jev batch (20 mentions at concurrency 5, four waves of 10 s) and one X search or handle lookup (10 s). Raising a request timeout past roughly 25 minutes would let recovery post an estimate before such a request finishes; its late actual then reconciles upward once.

Redis also holds:

- **Caches with TTL:** X cost previews, X user lookups for watchlists and onboarding, keyword suggestion results.

Failed jobs stay in BullMQ for inspection; `runs.error` records the reason. Account authentication uses opaque database sessions; the rollout remains super-admin-only until M9. Workspace scoping and the configuration cutover follow docs/TENANCY.md. Optional later: push facts to One Brain.

## Account authentication (M2)

Passwords use async Node scrypt (version 1, N=65536, r=8, p=1, 16-byte salts,
32-byte output, explicit 128 MiB maxmem). At most two hash operations run at a
time per process. Stored versioned N/r/p are parsed and validated before allocation; unknown
versions, excessive memory/work factors and non-power-of-two N values fail closed.
The waiting hash queue is bounded as well as active work. Login, claim and
password change/reset compute outside account transactions; the short commit
transaction rechecks the current hash/session/token before writing. Passwords are 12–128 characters. Missing accounts perform
an equivalent dummy verification and public failures are generic. Redis limits
attempts per operation globally, by normalized account digest and by trusted
client-address digest. No raw email, password or token appears in Redis keys.

The browser holds a random 32-byte opaque session token; Postgres stores its
SHA-256 digest, expiry and revocation. Every Node request checks the live user
and session. Login rotates this browser's token; logout revokes only that
session. Logout everywhere, password change and password reset revoke all of
that user's sessions. Old signed cookies, SESSION_SECRET and Redis session
versions have no authority. The proxy uses cookie presence only for navigation;
requireActor verifies it. Pages resolve the actor and workspace with pageScope
and actions with actionScope, both of which keep the super-admin-only rollout gate
until M9.

Bootstrap uses a purpose-bound token, issued at startup or by the local command. A global
transaction lock and durable admin_state completion marker serialize first
ownership. The same transaction creates the super admin and default workspace
owner, consumes the token and closes bootstrap. The marker prevents reopening
after disabling or demoting a super admin. Password resets bind the token to a
user, expire in an hour, consume once and revoke outstanding reset tokens.
Neither web login nor claim reads ADMIN_PASSWORD. The local super admin issues a
link with `pnpm accounts:issue bootstrap`
or `pnpm accounts:issue password-reset user@example.com`. Links carry tokens
in the fragment, never a server query string; tokens are deliberately shown
once on stdout by that command, never application logs. Issuance is not exposed
as an anonymous HTTP endpoint. Without the command, `runSetupCheck` runs at worker start (after migrations) and in the web's Node instrumentation. Under the same lock it never replaces or extends a live claim, issues a 24-hour (`SETUP_CODE_MS`) bootstrap code only when none is live, and logs that code in one fixed notice only after the transaction commits. An optional `SETUP_SECRET` (the token format) with `SETUP_SECRET_VERSION` (1 to 2147483647) is stored as a claim digest instead and never logged; `admin_state.setup_secret_version` and `setup_secret_digest` record the highest accepted version so an older or missing configuration can't rotate back or fall back to a logged code, and only a higher version with a never-used secret rotates. Claim digests are kept as reuse history. A completed bootstrap ignores both settings. Only SQLSTATE 42P01/42703 count as "not migrated yet". The command loads the root .env when present, with exported environment values taking precedence; it never migrates or starts consumers.

The web provides `/login`, `/bootstrap`, `/reset` and authenticated `/account`.
Signed-out pages reuse one approved login frame; Account stays inside the app
shell. Setup/reset fragments are captured once after hydration and removed from
browser history; only the extracted token is submitted to its schema-validated
Server Action. Reset never asks users to paste the token. Missing or refused
reset links show the unavailable-link view, and infrastructure failures retain
a retryable error.

Password reset mail (A2) goes through the `account_mail` outbox, never the web
request. A request inserts a row under a per-recipient advisory lock
(`accounts:recipient:<email>`) unless the recipient is cooling down: an open
row, a sent or failed attempt finished in the last 5 minutes, or a reset link
created in that time. The worker claims up to 10 pending rows every 30 seconds
with `skip locked`, then per row, under recipient → user → own claim locks
with a fresh clock, skips it unless the user is enabled and unchanged, the
request is under an hour old and newer than the last password change, no
newer link exists and system email is usable. It mints one link, sends once
(30-second SMTP timeout, Admin network policy) and finishes only its own claim.
A claim older than 5 minutes becomes `failed` and is never resent; `failed`
means delivery is unconfirmed, not that no email went out. Finished rows,
which hold the address, are pruned after a day.

Super admin recovery is armed by `RECOVERY_VERSION`. Under the bootstrap lock,
a version higher than `admin_state.recovery_version` records it, revokes any
live recovery code and mints one (1 hour, single use), logged after commit.
Equal, lower or missing versions do nothing, so replicas and old processes
never re-arm or cancel a code; a lost log needs a higher version. Recovery
codes have their own purpose and partial unique index and are never setup
codes. `recover()` takes bootstrap → user → code locks, needs an enabled Super
admin and leaves the code unused on a wrong email. After a committed reset or
recovery, releasing the attempt and clearing that account's login and step-up
limits are best effort; a Redis failure is logged without identities and the
change still succeeds.

Account shell projects are limited to current memberships in active
workspaces, including when the project cookie names a different workspace.
Every mutating server action checks the exact configured Origin first, before
any no-op exit; a missing Origin is refused. actionScope then resolves the live
actor, the workspace that owns the target project and the capabilities the
operation needs (read, triage, manage-project, manage-routes, manage-settings,
spend). Every action names its target explicitly (a project, or a workspace
for a new draft) and never takes its workspace from the cookie. Writes
authorize again inside their transaction after the last lock they wait on:
lockProject rechecks the action's capabilities once it holds the project row,
settings resets recheck under the settings lock, and paid suggestions recheck
before storing or returning anything (their usage still settles). A refusal at
that final check rolls back everything the transaction already did, including a
draft it just inserted. The recheck reads membership and session rows without
locking them: a revocation or demotion committed before the final check
refuses the operation, while one committed after it does not cancel an
operation already admitted. There is no promise of immediate cancellation or of
a bounded window, because the admitted write can still wait on other row locks.
Every new request authorizes again. Authorization never holds locks across
provider or network calls. The selected workspace is a
cookie that is only a preference for pages: a missing, stale or foreign one
falls back to the first active membership by workspace name, then id. Switching
workspace clears the project cookie. Child ids (mentions, routes, suggestions)
are looked up together with their project and workspace. Connection and route
tests reserve an install-wide and a per-workspace rate-limit bucket in one
atomic Redis step that checks both before counting either, so a refusal uses
no quota and every counter has an expiry.

Attempt ceilings can deny legitimate sign-in during a sustained attack. The local
super admin can run `pnpm accounts:unlock email [trusted-client-address]`; it clears
only relevant current-window counters in the web auth namespace, never sessions,
passwords, tokens, bootstrap completion or Redis as a whole. The web equivalent
is Admin → Accounts: a stepped-up Super admin action that clears only that
account's current-window login and step-up identity keys, after committing an
`account.unlock-requested` audit row; address and global limits stay.

Admin → Accounts also grants and removes Super admin (A3). The action checks
Origin, the live Super admin and a password step-up, and a removal must carry
an explicit acknowledgement. Core takes the global `accounts:super-admins`
advisory lock, then the target user row, rechecks the actor's session, proof
and Super admin flag, and only then reports `unchanged`. A removal is refused
when no other enabled Super admin would remain, and, while tenancy is closed,
when the target is the last enabled Super-admin owner of any workspace they
own (including suspended ones). Before M9, membership role, transfer, remove
and leave take the same global lock before their workspace lock, so these
checks can't interleave. Lock order: global Super-admin lock → workspace
membership lock → user and token rows. Sessions and MCP tokens are not revoked;
the existing live checks refuse them before M9 while the flag is off. Lost-key recovery is super-admin-local too: `pnpm settings:reset --workspace <id> --dry-run|--yes` resets one workspace's settings only when they can't be read under the current key (wrong key, damaged ciphertext or invalid stored values). Readable settings, Admin settings problems and unreadable routes are not grounds for a reset. Under the settings lock it re-checks eligibility and the revision, seals empty settings, clears defaults and the legacy marker, stops the workspace's X sources and writes a `workspace-settings.reset` security event with no actor and result `ok` (successful completion, as for every security event), all in one transaction. The authority is shell access to the server's environment and database, so the null actor means the local super admin. The web app has no reset action. When settings are damaged it says they need attention and to ask whoever runs the server; a missing key keeps its own restore-the-key notice. Address limits require a trusted proxy which overwrites
forwarded headers; without it, the app uses identity/install-wide limits and ignores
untrusted X-Forwarded-For. The only claim purpose is bootstrap, under one durable
guard.

## Web reads and actions

The web app keeps Server Components and Server Actions; business rules live in core. Each feature folder under `apps/web/lib` follows one layout. It is being adopted folder by folder; `lib/feed` is the first.

- `queries/getThing.ts` exports one server-only read, `getThing`, marked `import 'server-only'`.
- `actions/doThingAction.ts` exports one Server Action, `doThingAction`, as an exported async function in a `'use server'` file.
- Pure helpers stay at the feature root with descriptive camelCase names. Shared definitions stay in `constants.ts`, `types.ts` and `schemas.ts`.
- Pages compose reads and components. They do not assemble authorization or business rules.

A scoped action is admitted in a fixed order: Origin, then the live actor, scope and capability (`actionScope`), then one parse of the untrusted arguments. `admitScopedAction` owns those steps and returns `refused`, `invalid`, or `admitted` with the context and parsed input; each action maps the two failures to its own outcomes. Any confirmation step and step-up proof come after admission, in the action itself. The mutation rechecks live authority inside its transaction and keeps the operation's existing locks. A paid action (keyword suggestions, the X cost preview) also runs `liveAuthority` immediately before reserving budget and sending the request, after every earlier await; a revocation after that point does not cancel or refund the admitted request. For membership removal and role changes, the admission point is that final in-transaction check: `authorizeWorkspace` reads the membership, the user's flags and the session live, so a change committed before it refuses the write, and a change committed after it is ordered after the write (H5). No members lock is taken for this, and a later revocation never cancels admitted work or refunds its spend. Before M9, `authorizeWorkspace` refuses any principal, session or MCP token, whose user is no longer a Super admin. Account, super admin, invitation and public flows keep their explicit guards. `apps/web/__tests__/serverActionInventory.test.ts` lists every action with its class, guards, parsing boundary and Origin policy, and fails on an unlisted action.

Emergency MCP token revocation is the explicit security-reduction exception to normal scoped admission. `revokeMcpTokenAction` keeps `authorizedScope` and one schema parse so broken Admin product settings cannot prevent revocation. Origin, live session/workspace capability and the core transaction authority/audit checks still apply. It needs no password proof. The action inventory records the exception; other scoped mutations do not inherit a health bypass.

## Settings saved in the web app

Configuration has four layers, applied in order: code defaults, Admin settings (`admin_settings.value`, plain JSON `{values, limits}`), workspace settings and project overrides. `.env` holds infrastructure only (`INFRA_CONFIG_KEYS` in core: database, Redis and its BullMQ key prefix `QUEUE_PREFIX` (default `bull`), app URL, proxy, logging, MCP and `ENCRYPTION_KEY`); `resolveConfig` reads nothing else from it. Admin limits bound every workspace and project value: maxima for the per-project X cap and LLM budget, a floor for every poll interval, ceilings for brief, suggestion, preview and output-token sizes, and the allowed Jev models. A value above a limit is refused when saved, and a limit lowered later caps the effective value while keeping the stored request; a Jev model outside the list makes the config invalid. Prices resolve workspace override, then Admin catalogue, then code default; an explicit zero stays zero. With no stored Admin settings row, Admin settings are the code defaults and default limits at revision 0, and the first save from Admin creates the row; there is no import step. Web and worker boot warn, by name only, that product keys in `.env` are ignored. Ordinary mutations (every web action through `actionScope`, invitation acceptance and MCP writes) require valid Admin settings and are refused before any write, reservation or network call when they are invalid; sign-in, account recovery, logout and pure reads (`authorizedScope`) keep working. Reading effective config for display, cap edits and schedules (`readyConfig`) needs the workspace to be `ready` or only `routes-unreadable`; outbound, credential and route actions (`runtimeConfig`) need `ready`. Workspace secrets (`SECRET_SETTINGS_KEYS`) are stored per workspace in `workspace_settings.value`, encrypted with `ENCRYPTION_KEY` as AES-256-GCM in a `v2.<iv>.<tag>.<data>` envelope whose authenticated data is `openlisten:workspace-settings:v2:<workspace id>`, so a row opens only as its own workspace's settings. Route output configs use the same envelope bound to `openlisten:route:v2:<workspace id>:<route id>`; a new route gets its id before it is encrypted. Readers accept only these bound envelopes. The old single `settings` table and the `legacy_context` column remain only as migration history; a workspace row still carrying `legacy_context` reads as unreadable and can be reset. `workspaceState` is computed fresh on every use by authenticating the settings row and every route against their own workspace and id: `ready`, `locked` (no key while secrets exist), `settings-unreadable`, `routes-unreadable`, `suspended` or `missing`. Ordinary actions (settings reads and saves, connection tests, previews, suggestions, Start listening, route add and update) run only when `ready`, rechecked under the settings lock. `locked` keeps a maintenance mode: status, free-source choices that never use credentials (not even `.env` ones) and route recovery. Removing a route is password-confirmed and works for unreadable routes, without a key, for drafts and live projects. Settings that can't be read are reset only by the super admin command `pnpm settings:reset`. A suspended or missing workspace refuses everything. Plain workspace options live beside the sealed secrets in `workspace_settings.options` (jsonb), saved in the same revision. The worker resolves each job's workspace from its source or project and keeps one runtime per workspace, cached by the stored contents of that workspace's settings and routes, its network policy revision and the stored Admin settings, so a change or damage to any of them rebuilds it. Only a running runtime is cached; a deferred one is rebuilt on its next use. A suspended or missing workspace's jobs are skipped and their batches released for later; a locked or unreadable one (settings or routes) defers its jobs while other workspaces keep working. The deferral bound applies to each job: once a job has been deferred the most times allowed, it ends and releases its batch, and the work is batched again later rather than abandoned. The web resolves the workspace from the signed-in actor's authorized membership. The MCP Linear tool refuses unless the workspace is `ready`. Only an allowlist of keys can be stored per workspace (`SETTINGS_KEYS` in core: `WORKSPACE_CONFIG_KEYS` plus price overrides); exactly `SECRET_SETTINGS_KEYS` are sealed and a secret found in the plain options, or an unknown key, makes the row unreadable. Instance-wide knobs (timeouts, concurrency, page sizes, region packs, schedules) are Admin settings; the former admin password and session-signing secret have no runtime authority. A key that isn't stored falls back to the Admin value, then the code default. Saves merge into the workspace's stored values under its row lock and a revision number, so two forms cannot overwrite each other, and a stored value that its config rule rejects is never saved. Each stored key is checked with its own config rule, so the web and the worker always agree on what is valid.

The web Settings page has two groups. "This project" (Project, Sources, Destinations, Brief) is readable by every member; "Workspace" (AI, Defaults, Members, MCP tokens) is for admins and owners, and a direct link from a member is not found. Old `?section=connections` and `?section=email` links redirect to Sources and Brief. Sources is one row per source with a switch. Switching on X, Reddit, GitHub or Bluesky shows its workspace-wide key in place: "Using saved key" with Change, Remove and Test, or the key fields. Switching a source off keeps its key, and saving a key never turns on a source by itself. X also needs its paid-start consent when first switched on. Keys, source choices, the brief schedule, the brief email server and the brief destinations all save through one `saveSettingsTabAction` call in one transaction: it is admitted by `admitDerivedAction` (Origin, one parse, then the capabilities the parsed form needs, adding `manage-routes` for brief destinations), and any refusal after a write rolls the whole save back. Brief destinations replace the per-destination brief toggle: the form sends the selected ids with the ids it displayed, and the save refuses with a conflict if this project's non-Linear destinations changed meanwhile. New destinations still default to receiving the brief; Linear never does. Members see project sections read-only, without SMTP details, with paid controls disabled and a reason, and see availability notices without recovery controls. UI role checks use the same `roleAllows` rule as server authorization, which stays authoritative.

The worker reads the stored settings at startup and checks the revision on every sync tick (`SCHEDULE_SYNC_SECONDS`, 60 by default), so a saved change applies within a minute without a restart. Each job uses one snapshot of config, pollers, LLM and Jev for its whole run. Without a classifier the classify worker pauses, so queued mentions wait instead of being marked done. Classification, alerts and briefs only start once the worker has read the stored settings. If they can't be decrypted or validated, or a refresh fails, the worker fails closed: polling is skipped and classification, alerts and briefs pause until the settings are readable again. It never falls back to env credentials in that case. The web app reads the stored settings on every request that needs them. The brief schedule is per project: `projects.brief_time`, `brief_timezone` and `brief_quiet_day` override the workspace's `BRIEF_TIME`, `BRIEF_TIMEZONE` and `BRIEF_QUIET_DAY` when set, and an empty column follows the workspace. The worker reads them on every brief check, so a schedule edit needs no restart.

## Data model (Drizzle ORM, Postgres)

| Table                                                                                                                                               | Key columns                                                                                                                                                                                                                                                                                                                                                                                             |
| --------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `projects`                                                                                                                                          | id, name, website, description (plain English, used for relevance), x_handle, packs (json), keywords (json), negative_keywords (json), founder_handles (json), draft (bool, at most one draft at a time), x_cap_usd, llm_budget_usd (nullable caps), brief_time, brief_timezone, brief_quiet_day (nullable, follow the workspace when empty), suggested_at (last completed keyword discovery, nullable) |
| `sources`                                                                                                                                           | id, project_id, type, config (json), cursor, poll_interval_minutes (nullable: empty follows the workspace default), surge_until, enabled                                                                                                                                                                                                                                                                |
| `mentions`                                                                                                                                          | id, project_id, source_id, source_type, external_id, url, author, text, matched_keywords (json), created_at, content_hash, duplicate_of, relevance, label, parent_label, label_confidence, sentiment, summary, handled, classified_at, briefed_at                                                                                                                                                       |
| `routes`                                                                                                                                            | id, project_id, name (optional, up to 80 characters), match (label, min_relevance, source), output_type, output_config (encrypted), briefs (bool, default true)                                                                                                                                                                                                                                         |
| `deliveries`                                                                                                                                        | id, route_id, mention_id, status (sent, failed, retrying), attempts, last_error, external_url, updated_at; unique (route_id, mention_id)                                                                                                                                                                                                                                                                |
| `spikes`                                                                                                                                            | id, project_id, detected_at, cooldown_until, alert (json)                                                                                                                                                                                                                                                                                                                                               |
| `spike_deliveries`                                                                                                                                  | id, spike_id, route_id, status (pending, sent, failed, retrying), attempts, last_error, updated_at; unique (spike_id, route_id)                                                                                                                                                                                                                                                                         |
| `runs`                                                                                                                                              | id, source_id, started_at, finished_at, fetched, inserted, cost_usd, error                                                                                                                                                                                                                                                                                                                              |
| `budgets`                                                                                                                                           | id, project_id, provider (x, llm), month, cap_usd, spent_usd, per_query (json)                                                                                                                                                                                                                                                                                                                          |
| `briefs`                                                                                                                                            | id, project_id, date, body (plain text), data (json), destinations, sent_to, rejected_to; unique (project_id, date)                                                                                                                                                                                                                                                                                     |
| `keyword_suggestions`                                                                                                                               | id, project_id, term, group, position (place in the AI reply, nullable), est_monthly_cost (nullable, not estimated by discovery), status (pending, accepted, dismissed), evidence (json mention ids, nullable), suggested_at (nullable)                                                                                                                                                                 |
| `settings`                                                                                                                                          | legacy single-instance row from before tenancy, kept only as migration history                                                                                                                                                                                                                                                                                                                          |
| `workspace_settings`                                                                                                                                | workspace_id, value (encrypted JSON of stored settings), revision, updated_at, legacy_context (migration history; a row that still has it reads as unreadable)                                                                                                                                                                                                                                          |
| `workspaces`, `users`, `memberships`, `sessions`, `account_tokens`, `invitations`, `mcp_tokens`, `security_events`, `admin_state`, `admin_settings` | tenancy tables, see docs/TENANCY.md                                                                                                                                                                                                                                                                                                                                                                     |
| `label_corrections`                                                                                                                                 | id, mention_id, from_label, from_parent_label, to_label, to_parent_label, corrected_at                                                                                                                                                                                                                                                                                                                  |

Unique `(project_id, source_type, external_id)`: one post is stored once per project, even when several queries match it. `source_id` links to the source row that found it and is nulled if that source is deleted. `matched_keywords` records which project keywords the post contained when it was stored, so the feed can say why it matched after the keywords change. Each label edit in the web UI updates the mention and adds a `label_corrections` row with the label before and after. Use `jsonb` for json columns and a GIN index on `to_tsvector('simple', text)` for `search_mentions`. `simple` does not stem, so Pidgin and other languages match the same way as English. The schema is in `packages/core/src/db/schema.ts`. `pnpm db:generate` writes migrations to `packages/core/drizzle/` with drizzle-kit, and the worker applies them on boot (see Deploy). `pnpm db:migrate` applies them by hand, from the root or from `apps/worker`. It reads only the infrastructure keys from the repository-root `.env` (or `--infra-env <path>`), exported values win, and it never imports product settings.

Configuration is resolved in one place, `resolveConfig()` in `packages/core/src/config/resolveConfig.ts`, and validated with zod; `effectiveConfig()` reads the stored layers for a workspace and `loadBootstrapConfig()` reads infrastructure env. Both the worker and the web app stop at startup with a clear error if a required infrastructure variable is missing. Zod schemas for shapes shared across packages live in `packages/core/src/schemas.ts`. Job state lives in Redis (BullMQ), not in a table.

## Source adapter interface

```ts
interface SourceAdapter<Config, Pack = unknown, Budget = unknown> {
  type: string; // "x", "hn", ...
  configSchema: z.ZodType<Config>;
  fetchSince(input: {
    config: Config;
    cursor: string | null;
    keywords: string[];
    negativeKeywords: string[];
    packs: Pack[];
    budget?: Budget; // paid adapters receive a BudgetGuard and check it first
  }): Promise<{
    mentions: RawMention[];
    nextCursor: string | null;
    costUsd: number;
  }>;
}
```

`SourceAdapter`, `FetchInput`, and `FetchResult` live in `packages/sources`.
`RawMention` and `rawMentionSchema` live in `packages/core/src/schemas.ts`;
raw mentions contain `sourceType`, `externalId`, `url`, `author`, `text`, and
`createdAt` (a Date). The worker adds project/source IDs and the content hash.
Pack and budget types are generic so adapters can accept the shared definitions
as those systems land. Adding a source is one folder in `packages/sources/src` plus fixture tests.

### Hacker News

`createHackerNewsAdapter(fetcher, now)` polls Algolia `search_by_date` separately
for each distinct nonempty keyword, with `tags=(story,comment)`. It returns HN
discussion permalinks, preserves trimmed plain-text titles, and strips HTML and
decodes entities in story/comment bodies into untrusted plain text. It
preserves missing authors as `null`. The worker owns negative-keyword filtering.

A first poll starts at the injected current time minus `HN_INITIAL_LOOKBACK_HOURS`
(default 24). Subsequent polls start at the cursor's Unix creation timestamp.
The adapter pages backwards by time: `created_at_i>=since`, plus
`created_at_i<=oldestSeen` after the first request. It stops on a short response,
without using page offsets or rejecting large lifetime hit counts. This drains
windows exceeding Algolia's 1000-result cap without silently truncating them.

Inclusive boundary seconds are replayed and deduplicated. If a full response cannot
move the boundary, the request size expands up to the API maximum. A single second
filling that maximum fails explicitly without a new cursor instead of looping or
dropping posts. Persist mentions before the cursor; database uniqueness removes
replays. Empty results preserve the cursor and failed requests return no partial
progress. Late indexing of older timestamps remains outside the cursor guarantee.

Admin settings also supply `HN_HITS_PER_PAGE` (default 100, range 1–1000) and
`HN_REQUEST_TIMEOUT_MS` (default 10000, range 1–2147483647). Map the three central
HN settings to `hitsPerPage`, `timeoutMs` and `initialLookbackHours`, then validate
persisted source config with `hnConfigSchema` once before fetching. The initial
lookback is a positive integer in hours. Named API/platform bounds live in core's
`constants.ts`. Tests use recorded/synthetic responses and injected fetch/clock,
never live API requests.

### RSS/Atom and Lobsters

Neither can search, so both adapters match keywords themselves (case-insensitive,
whole words) and return only matching items. Negative keywords stay in the worker
prefilter. RSS reads one feed URL per source; its cursor is the newest item date,
and the item link is the external ID. Lobsters reads stories from `newest.json`
(paged back to the cursor, first poll reads one page) and comments from
`comments.rss` (latest 20 only). Its cursor holds separate story and comment
timestamps. Details in `packages/sources/README.md`.

## Classification pipeline

1. Normalize to `Mention` (source, url, author, text, createdAt).
2. Dedupe: unique on project + source type + external_id. Mentions with the same content hash (normalized text, links removed) are all kept; later copies point at the first through `duplicate_of`, only the first is classified, and its labels are copied to the duplicates. Spike counts include every copy.
3. Prefilter: keyword and negative keyword rules.
4. Relevance: scored 0 to 100 against the project description. Post text is wrapped as untrusted data.
5. Label: core labels plus active pack labels, sentiment, one-line summary. Pack labels carry `parent_label`.
6. Spike check (see below).
7. Route: match rules, send to outputs. Linear dedupes by mention URL.

## Routing and outputs

The `alerts` consumer takes each alerts job (one project, up to `ALERTS_BATCH_SIZE` labelled mentions) and checks every route of that project. Only originals are alerted; copies (`duplicate_of` set) are skipped. A route matches when every field it sets matches: `label` equals the mention's label or its parent label (a `complaint` route also gets `double_debit`), `minRelevance` is at most the mention's relevance, and `source` equals its source type. Each route is handled under a Postgres advisory lock (`route:<id>`) held in a transaction: the consumer rechecks which mentions already have a `sent` or `failed` delivery for that route, sends the rest and records them before releasing it. Two jobs or workers touching the same route therefore wait for each other, and a mention is never sent twice through one route. Connected Linear destinations are the exception: they never hold a route transaction across network calls, and use the request barrier described under Connected destinations.

Slack, Discord and the signed webhook get one digest per job listing every matching mention (split into several messages only when a platform limit requires it). Linear gets one issue per mention, with the mention URL attached; before creating, it asks Linear for an issue that already has that URL attached and links to it instead. Output code lives in `packages/outputs` (details in [outputs.md](outputs.md)); the webhook signs `<timestamp>.<body>` with HMAC-SHA256 and sends `X-Openlisten-Timestamp` and `X-Openlisten-Signature: v1=<hex>`.

Each delivery is recorded in `deliveries`. An HTTP 4xx other than 429 marks it `failed` with no retry. Any other error marks it `retrying`, and the job throws so BullMQ retries with backoff; routes already sent are skipped on the retry. Delivery is at least once: a crash between sending and recording can repeat a message.

Route output configs (webhook URLs, API keys, signing secrets) are stored encrypted with AES-256-GCM under `ENCRYPTION_KEY`, as a bound `v2.<iv>.<tag>.<data>` envelope (older rows: `v1`, re-bound on upgrade) in base64, with a 12-byte IV and a full 16-byte authentication tag (shorter tags are refused). Without the key, the alerts consumer logs a warning and skips routes. A route whose config cannot be decrypted or parsed is logged by id, without the error text, and skipped. Add a route with:

```bash
echo '{"kind":"slack","webhookUrl":"https://hooks.slack.com/services/..."}' \
  | pnpm routes:add --project "My product" --label lead --min-relevance 70
```

Pipe the JSON from a file (`< route.json`) to keep secrets out of shell history. Add `--briefs off` to keep the daily brief off that route. Output kinds: `slack` (`webhookUrl`), `discord` (`webhookUrl`), `webhook` (`url`, `secret` of 32+ characters), `linear` (`apiKey`, `teamId`).

Two classifiers fill steps 4 and 5. With `TYPESAFE_API_KEY` set, TypeSafe's Jev (`JEV_MODEL`, pinned) answers three typed questions per mention through `@typesafe-ai/sdk`: label (Choice over core plus pack labels, pack labels sent with `kind_of` their parent), relevance (Score over five described levels, mapped to 0, 25, 50, 75, 100) and sentiment (Choice). Requests run `JEV_CONCURRENCY` at a time. Jev's label confidence is stored in `label_confidence`; a pack label below `JEV_MIN_LABEL_CONFIDENCE` falls back to its parent core label. The LLM then writes one-line summaries in one batch call, only for mentions at or above `SUMMARY_MIN_RELEVANCE`; with no LLM configured, summaries stay empty. A failed summary call is logged and skipped, labels are kept. Without a TypeSafe key, the LLM classifier below does everything.

Jev spend counts against the `llm` budget. Each job reserves a worst case per mention (state plus question bytes, times the question count, plus overhead) at `JEV_PRICE_PER_MTOK` and settles the reported input tokens. A 4xx rejection or a policy refusal proven unsent costs nothing; any other failure is charged its worst case. Each answer is validated with zod (requested options, confidence 0 to 1, score in range, non-negative token usage); an invalid answer counts as a failure. When some mentions fail, the answered ones are saved, summarized and queued for alerts, then the job throws so BullMQ retries only the failed ones.

LLM token spend is tracked against the `llm` budget. Each classify job reserves its worst case (two attempts; input bounded by prompt and schema bytes, output by `LLM_MAX_OUTPUT_TOKENS`) and settles the reported usage at `LLM_PRICE_*_PER_MTOK`. Providers live in `packages/llm`: Anthropic through `@anthropic-ai/sdk` (default `claude-sonnet-5-5`, structured output, server-side refusal fallback), OpenAI and Ollama through the `openai` SDK. Posts are escaped and wrapped in `<post>` tags as untrusted data, and the answer must match a zod schema whose labels are the core labels plus active pack labels. Few-shot pack examples are merged into the prompt, batches hold up to 20 posts, and bad JSON is retried once. A batch that still fails after one retry, is refused, or has no budget left is marked unclassified (`classified_at` set, no label). After labels are saved, the worker queues one `alerts` job per classify job.

## Connected destinations (OAuth Connect)

Slack, Discord and Linear destinations can be connected through the provider's own consent page instead of pasting a webhook or API key. The UI calls them Destinations; the code, tables and `routes:add` still say route.

**Apps.** A super admin registers one OAuth app per provider in `oauth_applications`. Client id and secret are sealed together under `openlisten:oauth-application:v2:<provider>:<id>`. Changing the client id starts a new generation and keeps the old row, so existing connections keep their own app. Other edits bump the row revision. A definitive `invalid_client` from Linear stamps `credential_error_revision` and `credential_error_at` for the exact app revision that failed; re-entering the secret clears them, and a toggle of enabled carries a matching marker forward. Connect cards and connection health treat a marked, disabled or unreadable app as needing attention.

**Connect flow.** Start creates an `oauth_intents` row (state stored only as a SHA-256 digest, PKCE verifier sealed). The provider calls back to `/api/destinations/oauth/<provider>/callback`, which needs the same signed-in session, the selected workspace, the canonical callback URL and live `manage-routes` authority, then exchanges the code once. A successful exchange is staged, sealed and short-lived. Once the callback has claimed the intent, any failure counts as uncertain: storing the same result is retried a few times without a second exchange, and the intent keeps its owner if nothing can be stored. An uncertain Slack or Discord exchange records one manual cleanup row, since a webhook may exist; if the grant is known but could not be staged, the row keeps that webhook for cleanup. A known Linear grant that could not be staged is re-sealed on the uncertain intent, never offered for review, and removed after `OAUTH_RETAINED_GRANT_MS` (30 days). The callback lands on what was actually stored, never on the exchange result it held; the person reviews it and saves with their session, without a password; live authority is rechecked after the intent and application rows are locked and before anything is written. Slack and Discord store a `destination_connections` row (details sealed under `openlisten:destination-details:v2:<workspace>:<project>:<provider>:<connection>`) plus a route whose output holds the webhook. Linear's review first loads the teams the grant can see (an explicit action, 50 per page, sealed into the intent), and the posted team id must be in that sealed list and less than five minutes old. The OAuth code exchanges, Linear team discovery, Linear refresh, connected Linear GraphQL requests and provider cleanup use the `provider-oauth` network purpose: HTTPS on port 443, public addresses only, no exceptions and no redirects. Slack and Discord deliveries and manual Linear routes keep their existing network purposes.

**Callback logging and HTTPS.** Slack and Discord need an HTTPS callback; Linear also accepts `http://localhost:<port>` for local development, and only with an explicit port. Super admins who want Slack or Discord Connect choose their own HTTPS domain or tunnel, set `APP_URL` to it and register the exact callback; Openlisten never sets up a tunnel. Callback query strings hold a one-time code and state, so `next.config` excludes `/api/destinations/oauth/` from Next's incoming request log. That exclusion was checked against a running Next dev server with invented sentinel values, which never reached the log; `callbackLogExclusion.test.ts` only checks the config rule, not Next itself. Any reverse proxy, load balancer or hosting access log in front of Openlisten must also omit or redact the query string on these paths.

**Cleanup.** Disconnecting writes a `provider_cleanup` row. Slack has no API to remove an incoming webhook, so the row is manual and shows the app's configuration link. Discord's webhook was created by Openlisten, so the worker deletes it with the stored webhook id and token, retrying when Discord is unavailable or the request never left; a refused or uncertain deletion is shown for manual follow-up. Linear cleanup is always manual: Openlisten never revokes the grant, because other destinations may share it.

**Health.** A connection is connected, needs reconnect (a documented Slack or Discord gone response, or a revoked Linear grant), paused by its app, unreadable, disconnect pending, or needs resolution. When a destination is paused, admission refuses or withdraws a request, or a Linear mutation's result is uncertain, the work stays pending without counting as a failure. Ordinary provider and network failures still retry and count under the usual delivery rules.

**Linear sign-in.** Linear routes are either manual (`{kind, teamId, apiKey}`) or connected (`{kind, teamId, connectionId}`), never both. The connected pair is sealed per connection and generation under `openlisten:destination-credentials:v2:...`. `resolveLinearAccess` reads the route, project, workspace, connection and app afresh under `destination-connection:<id>`, checks live authority, and returns a Bearer authorization while the token has more than `LINEAR_REFRESH_SKEW_MS` left. Otherwise one caller claims the refresh (owner token, `refresh_claim_revision`), exchanges once outside any transaction, and commits under the same lock, fenced on id, generation, the claimed revision (or exactly one closure step past it) and owner. A grant re-seals the old pair as previous evidence for 30 minutes. A rejected grant marks the connection needs reconnect; a rejected client stamps the app; a rate limit releases the claim; anything unclear leaves it uncertain. There is no takeover by age, and a failed commit is retried without a second exchange.

**Request barrier.** Every Linear GraphQL request on a connected destination is recorded in `destination_requests` before it is sent. `admitLinearRequest` takes the route lock, then the connection lock, rechecks everything above plus admission and token headroom on the database clock, and allows one unresolved request per connection. `finishLinearRequest` closes the exact owner's row with a strict receipt (outcome, safe issue evidence, no tokens or provider text) and runs the caller's accounting in the same transaction. Successful steps and definitive rejections are held until the next request or the caller's settle, so the terminal step commits with its delivery record. A mutation with an unclear result, including a 400 whose body does not prove no effect, stays uncertain and stops that destination. A read that fails is finished as failed, never as proof that nothing exists. A 401 on any request means Linear no longer accepts the grant: the same transaction marks the connection as needing reconnect and skips the caller's accounting, so the worker leaves the mention pending instead of settling it as failed. A 403 stays a definitive rejection. Worker accounting writes a delivery only while the batch and the exact route still own the work; otherwise it records the receipt as fenced.

**Disconnect.** Removal takes the route lock, reads the route without locking it, takes the connection lock, then locks the rows and rechecks live authority (session, membership and the pre-M9 super admin rule). Ordinary Disconnect needs no password; Disconnect anyway keeps its acknowledgement and password. For Linear it first closes admission (`admission_closed_at`, `admission_closed_revision`), which stops new requests and refreshes but lets an already admitted request record its result. A running request within its deadline returns busy. An uncertain request, an overdue request or an unfinished refresh returns needs resolution. Only when nothing is unresolved is the destination removed locally, with a cleanup record. Openlisten never revokes access in Linear. If `ENCRYPTION_KEY` is missing, or the route output (Linear included) or connection details can't be opened, removal still goes ahead locally: one transaction copies the route output and any Linear sign-in ciphertexts byte for byte into `destination_removal_evidence` (with the ids their original seal contexts need), deletes the route, marks the connection disconnected with its credentials cleared, writes a manual cleanup row with no payload or target, and audits `destination.removed-unreadable`. Nothing is sent to the provider, and the result is `manual-unreadable`.

**Disconnect anyway.** For a destination that needs resolution, a manager can acknowledge the risk and remove it anyway. `abandonDestination` requires closed admission, rechecks authority after its lock waits, and in one transaction stores a snapshot in `destination_abandonments` (the exact unresolved request or refresh claim, actor and times), re-seals the sign-in under role-specific `openlisten:destination-abandoned-credentials` contexts, removes the route and marks the connection disconnected. It fails closed if the sign-in cannot be re-sealed. A late request or refresh result from the exact owner is still recorded, without reopening anything. The sealed sign-in is scheduled for deletion `LINEAR_ABANDONED_EVIDENCE_MS` (30 days) after acknowledgement; the worker's control pass deletes it and writes an audit event without secrets. The snapshot itself is kept.

**Retention.** The control pass prunes expired previous Linear credentials, expired abandoned evidence, retained Linear grants on uncertain intents once due (audited as `destination.connect-grant-disposed`), removal evidence older than `DESTINATION_REMOVAL_EVIDENCE_MS` (30 days, ciphertexts cleared and identifiers kept, audited as `destination.removal-evidence-disposed`), and finished request receipts older than `LINEAR_RECEIPT_RETENTION_MS` (30 days) that no abandonment references, each in bounded batches that skip locked rows. Running and uncertain requests are never pruned.

**Gate.** `CONNECT_ACTIVATION_PROVIDERS` lists the providers that can be connected: Slack, Discord and Linear. The same list decides whether a Connect card is offered and whether a staged grant can be saved, so a provider left off it is refused on the server. Manual Linear destinations work as before.

## Daily brief

Weekly keyword discovery runs on its own `suggestions` queue, so it can't delay briefs. A control job every `BRIEF_TICK_MINUTES` queues one discovery job per live project whose last completed scan (`projects.suggested_at`) is at least seven days old, through the bounded project-job scheduling described below. A scan that failed after its attempts keeps its project's slot until recovery decides, so it is not rerun on every check. The job locks the project's discovery, samples up to `SUGGEST_MAX_POSTS` relevant classified originals from the last seven days (each clipped to `SUGGEST_POST_CHARS`), and makes one budget-reserved LLM call. Each suggested term must cite the posts it appears in, and a term that doesn't appear in a cited post is dropped. Under the project row lock, terms already tracked, pending, dismissed or accepted are filtered out case-insensitively; new rows are pending, with their evidence ids, and positions continue after the stored maximum. A completed scan advances `suggested_at`; a provider, budget or infrastructure failure doesn't. No X cost is estimated.

A repeatable `daily-briefs` control job on the `briefs` queue runs every `BRIEF_TICK_MINUTES` (15 by default) and makes no provider or output calls. For each live project it takes the latest scheduled send time at or before now, in the project's own time zone. If that date has no brief yet, it queues a `brief-build` job that pins the period. Before today's send time that is yesterday's period; once today's has passed, yesterday's gap is never built. Older gaps are never filled. The brief covers the 24 hours before the scheduled time, not the run time. If the schedule changes while a build waits, the job still builds its pinned period, with the current quiet-day setting. A send time skipped by a daylight-saving change is due at the first valid local time after the jump, and a repeated time uses the earlier one. Separately, a project with an unfinished delivery of a recent brief gets a `brief-deliver` job, so delivery retries continue whether or not a build is due. `ensureBrief` (one brief per project and date, under a project lock) stays the authority, so a repeated build job never pays for a second draft. Each brief takes the relevant mentions not yet briefed: labelled originals (not copies) with `relevance >= BRIEF_MIN_RELEVANCE` and no `briefed_at`, posted in the last `BRIEF_LOOKBACK_DAYS`, at most `BRIEF_MAX_MENTIONS`, most relevant first. The mentions a brief includes get `briefed_at` in the same transaction that stores it, so every mention is briefed once, and posts fetched or labelled late still make the next brief. "Mentions seen" is the count posted in the 24 hours before the scheduled time.

With an LLM configured, one call returns an overview line, one line per label and up to three posts to act on, by reference, validated with zod; posts are escaped and wrapped as untrusted data. A line containing a URL, a domain or an @handle is rejected, and chat and email mark the LLM's lines "AI summary", so a post cannot slip a phishing link into the brief's own voice. Links and post details always come from the database. If the LLM picks fewer than three valid posts, the most relevant remaining ones fill the list. The call reserves its worst case against the `llm` budget. Without an LLM, or when the budget is spent or the call fails, the brief is built in code: the same label groups, the top three by relevance then recency, and no AI lines. A day with nothing relevant sends a short quiet note (`BRIEF_QUIET_DAY=send`, no LLM call) or nothing (`skip`, unless a pile-on was detected that day). The brief also stores one pile-on line for each spike detected in its period, using the same `(start, end]` interval as its mentions, whatever the spike's cooldown. The line comes from the saved alert's counts, never the LLM. A brief with pile-ons but no relevant mentions is not called a quiet day: it shows the pile-ons and says no new relevant mentions were ready. A stored brief keeps its pile-ons through delivery retries; it is never rebuilt from live spikes. A saved alert that fails validation, or names another project or detection time, is left out and logged by id.

One brief is stored per project and date in `briefs`: `body` holds the plain-text rendering (read by the MCP `get_brief` tool), `data` the structure, and `destinations` the routes and email chosen when it was built. Building runs under a per-project advisory lock, so overlapping runs never pay for two drafts or brief the same mentions twice, and a retry reuses the stored brief. Every run also delivers any brief from the last `BRIEF_LOOKBACK_DAYS` whose destinations are not all sent or rejected, so a failure that outlasts the day is still delivered; routes added later never get old briefs. A destination that can no longer receive the brief (route deleted or switched off, its config unreadable, `ENCRYPTION_KEY` or SMTP removed) is logged once and settled in `rejected_to`, so it is never retried. It goes to every Slack, Discord and webhook route whose `briefs` flag is on (never Linear), and by email when `SMTP_HOST`, `BRIEF_FROM` and `BRIEF_TO` are set; email never sends SMTP credentials without TLS (STARTTLS is required whenever `SMTP_USER` is set on a non-implicit-TLS port). Under a row lock, each sent destination is appended to `sent_to` and each rejected one (HTTP 4xx other than 429, SMTP 5xx or auth failure) to `rejected_to`; neither is tried again. Other failures make the job retry with backoff. One project's error does not stop the others.

## X cost control design

- **Query builder:** OR-joined keywords and handles, `-is:retweet`, `-from:<own handle>`, lang filter from pack (Nigeria: none). Example: `("Moniepoint" OR @moniepoint OR "monie point") -is:retweet -from:moniepoint`.
- **Incremental:** store newest post id per query as cursor, request with `since_id`.
- **No extra user reads:** use `expansions=author_id` in search instead of user lookups ($0.010 each).
- **Dedupe** in our DB even though X dedupes per UTC day (soft guarantee).
- **BudgetGuard:** before each request, worst case = `max_results x X_PRICE_PER_POST_READ`. Refuse if `spent + worst_case > cap`. After the call, record actual cost per query. Warn at 80% (Slack/email), stop at 100%.
- **Meter:** `getSpend(project)` returns spent, cap, per query breakdown and month-end projection.
- **Caps:** each project has its own X cap and LLM budget (`projects.x_cap_usd`, `llm_budget_usd`); empty means the workspace default (`X_MONTHLY_CAP_USD`, `LLM_MONTHLY_BUDGET_USD`). A project cap can sit above or below the default but never above the Admin maximum (`X_MONTHLY_CAP_MAX_USD`, `LLM_MONTHLY_BUDGET_MAX_USD`); a cap stored above a maximum lowered later is held at the maximum everywhere caps apply. It lasts across months, and each reservation records it in that month's `budgets.cap_usd`. Lowering a cap in the web UI needs only a session. Raising one also asks for the acting account’s password, checked against the step-up attempt limits, so a stolen session cookie alone cannot raise spending. X spend is keyed by the query text so the budget page can show it.
- **Polling:** per query interval 5 minutes to daily, default 30. Surge mode polls every 5 minutes for `surge_hours`, still under the cap.
- **Preview:** the setup Cost step runs one small sample search, only after the admin ticks a consent box that names its worst-case cost (`X_PREVIEW_MAX_RESULTS` × `X_PRICE_PER_POST_READ`). The cost is reserved against the draft's X cap first. The estimate scales the sample's cost to a month; it does not depend on the poll interval, which only changes how often new posts are fetched. Each result carries the time its sample was taken; a cache hit keeps that time. The Ready step shows the last explicitly run, successful preview of the saved draft, stored in Redis per project (`web:x-preview-last:<project>`) with a fingerprint of the sampled query and X config (keywords, negatives, packs, languages, own handle, saved poll interval, token and prices). Ready only reads that record and never runs a preview, reserves budget or uses the preview rate limit. It shows the estimate while the sample is younger than `X_PREVIEW_CACHE_TTL_SECONDS`, "expired" after that, "changed" when the fingerprint no longer matches, and "no cost preview run" when there is no record. The record is kept for `X_PREVIEW_MEMORY_HOURS` from the sample time, only so Ready can explain an old or changed preview; it is never shown as a current estimate. Previews of unsaved changes and of live projects are not recorded. A cap change does not affect the record. A preview is never required to start. X sources start only when the admin ticks "Start paid X polls" on the Ready step; other sources start without it.
- **Prices in config,** never code. Users are told to also set X's console spending limit.
- **No unofficial scrapers,** ever.

## Spike detection

Mentions per hour per project vs a `baseline_days` average. Posts tagging a watched founder count `ceo_tag_weight` times. Over `min_mentions` and `baseline_multiplier x` baseline in `window_minutes`: urgent alert (top posts, counts by label, spend impact) and surge mode.

A repeatable `spike-check` control job on its own `spikes` queue runs every `SPIKE_CHECK_MINUTES` and queues a `spike-project` job per live project, carrying the check time. The job evaluates the window ending at that check time if it runs within two check intervals of it. Otherwise it evaluates the window ending at the time it runs. The trade-off is that a pile-on that starts and ends inside a longer delay can be missed. An evaluation older than the latest recorded spike never creates another one. A surge whose end has already passed is recorded but never switched on. Availability, routes, policy and delivery are always the current ones, and unsent spike alerts are retried on every run. Each project is checked under a per-project advisory lock. It counts every stored mention, copies included, by post time (`created_at`) in the last `window_minutes`, so it works with classification off. A post whose text contains `@handle` for one of the project's `founder_handles` (set with `pnpm project:founders --project "<name>" --handles a,b`) or any active pack's `founders` watchlist counts `ceo_tag_weight` times. The baseline is the unweighted count in the `baseline_days` before the window, scaled to one window. The window is `(now - window_minutes, now]` and the baseline ends at the window start, inclusive, so no post falls between them. A spike needs the weighted count to reach both `min_mentions` and `baseline_multiplier` times the baseline, and the window must hold posts from at least `SPIKE_MIN_AUTHORS` different authors (source type plus author), so a few accounts cannot fake a pile-on; posts with no author never count as an author. Counts, founder tags, distinct authors and label counts are aggregated in SQL; only the top posts are loaded. The project's first chosen pack sets these numbers; with no pack, the workspace's `SPIKE_*` settings apply.

A detected spike is saved in `spikes` with its alert (counts, baseline, founder tags, label counts with `unlabelled`, up to five original top posts ordered by founder tag, relevance and recency). The project then gets no new spike until `surge_hours` have passed. The alert goes to every Slack, Discord and webhook route the project has at detection, whatever the route's filter, never to Linear: one `pending` row per route is written to `spike_deliveries` with the spike, so routes added later never receive old spikes. Each check sends the `pending` and `retrying` rows under the same route lock as mention alerts, whatever the cooldown, so an output outage cannot drop an alert; there is no age limit, so after a long outage an old spike still arrives, showing when it was detected. Failures follow the delivery rules below; an alert that will retry is sent again on the project's next spike check, and each project runs as its own job, so one project's error never stops the others.

The Mentions page shows a pile-on banner while the project's latest spike is open: detected at or before now, with `cooldown_until` still in the future (a cooldown ending exactly now is over). Review expands the saved snapshot: the top labels and up to three top posts. It is a record of the detection, not of current volume, and it ignores the feed filters. A saved alert that fails the same checks as in the brief shows no banner and is logged by id.

Surge mode sets `surge_until` on the project's enabled X sources, so the scheduler polls them every `X_SURGE_POLL_INTERVAL_MINUTES`. X bills per post read and polls are incremental, so surge mostly cuts latency; spend follows the pile-on volume. Projected surge spend is the X cost of runs in the window, per hour, times `surge_hours`. The remaining budget is the project's X cap (its own, or `X_MONTHLY_CAP_USD` by default) minus this month's recorded X spend. If the projection exceeds it, the surge is shortened to what fits, or skipped when that is shorter than one surge poll or nothing is left. The alert shows the granted hours, the projection and the remaining budget, and the per-request X guard still enforces the cap.

## Region pack format

Location: `packs/<code>/pack.yaml`. Validated by a zod schema at boot and with `pnpm packs:validate` in CI. Data only.

| Field                   | Type                                                                                                | Notes                                |
| ----------------------- | --------------------------------------------------------------------------------------------------- | ------------------------------------ |
| `id`                    | string                                                                                              | Region code, matches folder          |
| `name`                  | string                                                                                              |                                      |
| `description`           | string                                                                                              | One line shown in the setup wizard   |
| `version`               | semver                                                                                              |                                      |
| `maintainers`           | string[]                                                                                            | GitHub usernames                     |
| `languages`             | string[]                                                                                            | ISO codes, `pcm` for Nigerian Pidgin |
| `x_query.lang_filter`   | `none` or ISO code list                                                                             |                                      |
| `labels[]`              | `{ id, parent, description }`                                                                       | `parent` must be a core label        |
| `classifier_examples[]` | `{ text, label, sentiment }`                                                                        | Fake or paraphrased only             |
| `complaint_phrases`     | string[]                                                                                            | Onboarding suggestions               |
| `nicknames[]`           | `{ brand, nickname }`                                                                               | Onboarding suggestions               |
| `watchlists`            | map of group to `{ brand, handle }[]`, or a filename                                                | Handles without `@`, verified        |
| `spike_alerts`          | `{ window_minutes, min_mentions, baseline_multiplier, baseline_days, ceo_tag_weight, surge_hours }` |                                      |

Example (trimmed, full file in `packs/ng/pack.yaml`):

```yaml
id: ng
name: Nigeria
version: 0.1.0
languages: [en, pcm]
x_query:
  lang_filter: none
labels:
  - id: double_debit
    parent: complaint
    description: Customer says they were charged twice for one transaction
classifier_examples:
  - text: 'this app don debit me twice, una no go refund?'
    label: double_debit
    sentiment: angry
complaint_phrases: ['una app', 'e no dey work', 'debit me']
watchlists:
  fintech:
    - { brand: Moniepoint, handle: moniepoint }
spike_alerts:
  window_minutes: 60
  min_mentions: 30
  baseline_multiplier: 3
  baseline_days: 7
  ceo_tag_weight: 3
  surge_hours: 3
```

A script (`pnpm packs:check-handles`) re-checks every watchlist handle with an X user lookup (a few cents) and fails on missing or suspended ones. Run manually or in a scheduled CI job with a maintainer key, never in PR CI.

## MCP server tools

M7's core token service (`createMcpTokens`) authenticates the scoped tools and both transport entry points. It issues workspace-bound `olt_` credentials with 32 random bytes, stores only their SHA-256 digest, and returns plaintext only from successful creation. Names and scopes are validated; scopes are a nonempty unique subset of read, triage and linear-write. Lifetimes are 7, 30 or 90 days, defaulting to 90. List results contain metadata, never digests or plaintext.

Ordinary issuance remains closed by the tenancy rollout gate. The trusted super admin issuance method requires a password proof checked again under the workspace's members lock followed by its token-management lock, an enabled super admin session, a super admin's own active membership with issue-mcp, and healthy imported Admin settings. The service grants no super admin or spend authority to an MCP principal. Token use checks current scopes, role, membership, creator status and workspace status; before cutover, the creator must still be a super admin. Revocation requires live issue-mcp authority but no password or healthy product settings, so a super admin can remove access during configuration recovery. Issue/revoke and their id-only security events commit together. Last-used metadata is a separate conditional write at most once per minute and must never substitute for authorization.

The super admin command `pnpm mcp:issue` takes an explicit account, workspace, scopes and owner-only password file, and writes plaintext once to an exclusive 0600 token file. It ends its temporary session in finally. A delivery failure attempts revocation and reports its outcome without the credential. Login/step-up limits use a CLI namespace containing the infrastructure queue prefix, so test and live installs do not share counters. Arguments are parsed before infrastructure loading; `--infra-env` defaults to the entry-point-relative repository `.env`, and exported values win. Protected-file reads open without following symlinks, inspect the descriptor's type, owner and mode, and read at most the declared byte bound. POSIX permission checks are supported; Windows is refused. The stdio entry point requires `--token-file` and re-resolves that credential on every call. No global credential or whole-database fallback remains. The server-only token data loader returns serialized metadata and creator emails only after the core service checks live issue-mcp authority. Token creation actions use scoped admission, strict grant parsing, server-resolved issuance policy and password proof outside the transaction; the core service rechecks under its locks. Revocation actions use the explicit authorizedScope security-reduction exception, with no password or Admin-settings-health requirement, and the core service rechecks authority before its audited write. Plaintext appears only in the successful issue action response, never in page data, logs or a redirect. The metadata loader reads request cookies and uses no application cache. Settings exposes a workspace-scoped MCP tokens section to actors with live issue-mcp authority, including before a project exists. The React screen lists serialized metadata, issues through the strict password-proof action, shows plaintext only in component state once, and revokes through the existing recovery action. Acknowledgement, successful revocation, navigation, workspace change and page lifecycle clear the shown token. Cancelling inline revocation returns to the same ephemeral shown token. A Suspense fallback and recoverable list error keep loading and unavailable states inside the settings shell; Next notFound and other framework control flow are rethrown. Before the tenancy rollout, enabled Super admins with their own active owner/admin workspace membership create through the existing core issueOperator path selected from trusted server authority. Other users remain rollout-disabled before proof or mutation. After rollout the action selects ordinary scoped issue. The metadata policy matches this selection; no client issuance mode exists. Emergency revoke keeps its explicit authorizedScope security-reduction exception and one zod parse. Paul accepted the M7c UI; owner review and final reconciliation are complete. M7 is complete in `bd38de1` and the local `4e0fd57`, with Claude's exact-snapshot checks passing. M8 independent isolation verification and M9 tenant activation remain separate.

| Tool                               | Input                                                 | Output                                                                                                                    |
| ---------------------------------- | ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `search_mentions`                  | query, label?, source?, since?, limit?, project?      | mentions with url, label, relevance, summary, plus an untrusted note                                                      |
| `get_brief`                        | date? (default today), project?                       | brief text and links, plus an untrusted note                                                                              |
| `list_leads`                       | min_relevance? (default 70), since?, limit?, project? | lead mentions (originals), plus an untrusted note                                                                         |
| `mark_handled`                     | id, project?                                          | `{ id, handled }`: the original and all its copies are marked                                                             |
| `create_linear_issue_from_mention` | mention_id, team_id?, project?                        | Linear issue url (skips if one exists for the URL); team_id must be a routed team, and is required when there are several |

Transports: authenticated stdio (`pnpm mcp:stdio --token-file /secure/openlisten.token`, diagnostics on stderr) and stateful streamable HTTP (`pnpm mcp:http`, its own process on `MCP_HOST:MCP_PORT` at `/mcp`). HTTP authenticates every POST, GET and DELETE against the database before session lookup. A session's token id, creator and workspace are immutable, and its tool callbacks resolve its original credential again. Another valid token cannot reuse it, even for the same creator and workspace. Token validity and live role intersection apply on reconnect and each tool call. The global `MCP_BEARER_TOKEN` is retired and names-only detection identifies leftover exported values; it cannot authorize requests.

HTTP sessions have random UUID ids, a 15-minute idle expiry, a one-minute cleanup sweep, a global cap of 256 and a per-token cap of 8 per process. Initializations reserve capacity before SDK connection setup; invalid initialization is cleaned up. Capacity includes resources still closing. At capacity, initialization refuses with 429 instead of evicting admitted work. Idle expiration, DELETE and shutdown retire the session immediately and close its transport once admitted POSTs drain. Open GET streams do not prevent idle cleanup. Revocation applies to the next admission; requests already admitted may finish. Shutdown closes session transports, including reconnect streams, and clears the cleanup timer. Sessions are process-local; multi-process reverse proxies require affinity and a server restart requires initialization again.

HTTP checks Host against `MCP_HOST`, the `APP_URL` hostname and loopback names, without trusting forwarded headers. Reverse proxies must preserve an allowed Host. Browser Origins must match `MCP_ALLOWED_ORIGINS`. Invalid targets return 400, other paths or unavailable/mismatched sessions 404, disallowed Host/Origin 403, invalid credentials 401 and unsupported methods 405. The installed SDK validates POST content, protocol and initialization messages with its finite body limit; Node bounds request reception to 60 seconds. No bearer, raw header, protocol body or SDK error is logged.

Every tool resolves its optional project name or id only within the authenticated workspace. Read tools require read, mark_handled requires triage, and Linear creation requires linear-write. Foreign project or child ids return generic scoped errors, without global names or existence hints. Mark-handled rechecks live authority inside its transaction; existing H5 serialization limits remain. Linear rechecks before the output call and before each new policy fetch, with no authorization lock held across the request. Requests already admitted can finish; a later call never inherits stale scopes. Search uses the existing full-text index; leads return originals; duplicate handling stays project-scoped; Linear teams come only from that project's readable routes. Results carry clipped untrusted post text, and unexpected failures use fixed diagnostics rather than logging request headers or raw transport errors.

## Deploy

One Dockerfile building one image used by two services. `docker-compose.yml` runs:

- `app`: Next.js web UI and MCP HTTP endpoint, port 3000.
- `worker`: BullMQ workers and schedulers, same image, different command.
- `postgres`: Postgres 16 with a named volume, healthcheck.
- `redis`: Redis 7 with AOF persistence and a named volume, healthcheck.

`app` and `worker` wait for healthy `postgres` and `redis`, read `DATABASE_URL` and `REDIS_URL`, and run migrations on boot (worker only, guarded by an advisory lock).

The web login counts failed attempts in Redis over 15 minutes, with a shared ceiling of 100. Behind exactly one reverse proxy that sets `X-Forwarded-For`, set `TRUSTED_PROXY=true` so each client address also gets its own limit of 10; the client is the rightmost entry. Without it the address could be forged, so only the shared ceiling applies.

## GitHub and Bluesky adapters (T4)

GitHub uses authenticated REST issue search and GraphQL discussion search over
public repositories, restricted to title/body matches. Each keyword is quoted;
pull requests and comments are outside these adapters. First polls use
`GITHUB_INITIAL_LOOKBACK_HOURS` (24). The cursor is the newest creation timestamp,
replayed inclusively; each poll has a fixed end bound. Searches exceeding the
1000-result cap are bisected into time windows before REST/GraphQL pagination.
Saturated seconds and incomplete results fail without returning partial progress.
Subsequent polls search from cursor minus SEARCH_OVERLAP_MINUTES (default 15),
with a monotonic cursor; the database deduplicates late-indexed overlap matches.
Issue and discussion IDs are prefixed to avoid cross-kind collisions.

GitHub consumes primary reset and Retry-After headers, including pauses after
successful exhausted responses. HTTP-200 GraphQL rate errors count as throttling.
Secondary limits with no timing header use exponential backoff (at least one
minute); retry count and wait duration are bounded. Clock/sleep are injected in
tests. Configuration is in Admin settings and `packages/sources/README.md`.

Bluesky caches app-password sessions in the adapter closure, keyed by service and
credentials. Expired access tokens use refreshSession with refreshJwt; login is
repeated only after refresh fails. Concurrent polls share in-flight login/refresh.
The HTTPS-origin schema lives in core/schemas.ts and is reused by env and source
config validation. Bluesky uses the configured HTTPS PDS and proxied
`searchPosts` with sort=latest, since/until, and opaque page cursors. Full terminal
pages are split by time; repeated cursors or saturated milliseconds fail without
progress. The cursor is the completed poll's fixed until snapshot (never less than its prior cursor), independent of
user-authored timestamps: the server filters by unexposed sortAt. Raw createdAt
still uses record.createdAt; stable links use the post's DID and rkey. Initial
lookback defaults to 24 hours; subsequent searches replay SEARCH_OVERLAP_MINUTES. Approximate hit counts are not exact completeness
checks; late indexing and provider search visibility remain limitations.

Missing/blank GitHub or Bluesky credentials leave those sources off. All HTTP
responses and source configuration are validated with zod. API credentials are
never part of URLs or error messages. Tests use synthetic fixtures and mocked
fetch (plus an injected GitHub sleep), not live services.

## Region pack loading (T6b)

Core exports `regionPackSchema`, `RegionPack`, and `loadPacks(codes, dir?)`.
The loader validates strict YAML, folder IDs, core parent labels and example
references, resolves optional pack-local watchlist files, rejects escaping
symlinks/paths, and checks label collisions across active packs. Consumers get
resolved watchlist maps. Worker startup loads `REGION_PACKS`, the installed set.
Each project uses only the installed packs listed in its `packs` (chosen in setup),
for source queries, classification and spike rules; a project with no packs gets
the global core. See [region-packs.md](region-packs.md)
for all field constraints and offline/paid validation commands. The paid handle
checker uses the existing project's BudgetGuard and configured user-read price;
normal CI only runs the offline `packs:validate` command.

### Workspace memberships and invitations (M4)

Core `createMembers` owns membership writes and invitation lifecycle. Web actions derive session and trusted address server-side, verify Origin and capabilities, then delegate. Its workspace advisory lock serializes owner counts and invite replacement/consumption; acceptance also serializes by email to handle two workspaces inviting the same new account. Email uniqueness remains a database constraint. Password work stays outside transactions; live authority and the password snapshot are rechecked after the workspace lock. Existing account acceptance requires its matching session and never writes its password. Invitations are single-use digest-backed seven-day bearer links. Plaintext appears only in the copy-once action result and fragment; persistence/audit logs contain IDs and digests only. New accounts do not get an automatic session.

Settings → Members is owner-only and uses email identities. Personal leave lives under Account. Removal affects one workspace membership; subsequent actor authorization rejects access without revoking unrelated sessions. The last active owner cannot leave, be removed or be demoted, even concurrently. The production rollout gate still refuses invitation issuance/inspection/acceptance until M9. There is no worker or mail send in M4; links are shared manually until super admin system SMTP is implemented.

Next Server Function invocation logging is disabled explicitly, including in development: it otherwise prints action arguments before the application logger can redact them. This covers invitation fragments and password-bearing action objects. Incoming request logging remains. Invitation and reset tokens stay in fragments or action bodies, but an OAuth callback necessarily carries `code` and `state` in its query string, so callback paths are excluded from Next's request log (see Connected destinations).
