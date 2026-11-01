# Roadmap: ordered tasks for Codex / Claude

Do tasks in order, one per PR. Each prompt is self-contained: paste it, then check the acceptance criteria. Follow AGENTS.md rules in every task. About two weeks of evenings.

Status: `[ ]` todo, `[x]` done.

## Milestone 1: Foundation (week 1)

### [x] T1. Scaffold

**Prompt:** Create a pnpm TypeScript monorepo named openlisten with apps/web (Next.js App Router, Tailwind), apps/worker (Node 22, tsx), packages/core, packages/sources, packages/llm, packages/outputs, packages/mcp. Strict tsconfig, ESLint flat config and Prettier per the Code style section of AGENTS.md (Google TS guide first, Airbnb where Google is silent), Vitest, docker-compose.yml with postgres and redis for local dev, GitHub Actions CI with Postgres and Redis service containers running typecheck, lint and tests. Keep the existing README, LICENSE, AGENTS.md, CLAUDE.md, docs/ and packs/.
**Acceptance:** `pnpm install && pnpm typecheck && pnpm lint && pnpm test` pass locally and in CI; each package has a placeholder test.

### [x] T2. Schema

**Prompt:** In packages/core add the Drizzle schema from docs/ARCHITECTURE.md for Postgres: projects, sources, mentions, routes, runs, budgets, briefs, keyword_suggestions. Unique (source, external_id), jsonb columns, full text index on mentions.text. drizzle-kit migrations run on boot. Add a shared Redis client (ioredis) and BullMQ queue definitions (poll-source, classify, alerts, briefs) in packages/core. Env (DATABASE_URL, REDIS_URL) parsed with zod.
**Acceptance:** migrations apply on a fresh Postgres (compose or CI service container); tests cover the unique constraint; app fails fast with a clear error if DATABASE_URL or REDIS_URL is missing.

### [x] T3. Adapter interface + Hacker News

**Prompt:** Define the SourceAdapter interface from docs/ARCHITECTURE.md. Implement the Hacker News adapter using Algolia search_by_date for stories and comments matching keywords.
**Acceptance:** recorded fixture tests, no live calls; cursor advances; normalized Mention shape validated.

### [x] T4. GitHub, Bluesky, RSS, Lobsters adapters

**Prompt:** Implement adapters for GitHub search (issues and discussions, token from config, respect rate limit headers with backoff), Bluesky searchPosts (app password login), RSS/Atom, and Lobsters JSON. Same fixture test style.
**Acceptance:** each adapter is one file with fixture tests; GitHub backoff tested.

### [x] T5. X adapter (core) with cost controls

**Prompt:** Implement the X API v2 recent search adapter (GET /2/tweets/search/recent, user's bearer token). Build queries from keywords: OR-joined terms, -is:retweet, -from:<own handle>, lang filter from active region packs. Use since_id per query and store the newest id as cursor; use expansions=author_id instead of user lookups. Add a BudgetGuard: before each request estimate worst-case cost (max_results x X_PRICE_PER_POST_READ from config) and refuse if it would cross the project monthly cap (fast pre-check on an atomic Redis counter, Postgres budgets is the source of truth and rebuilds the counter on boot); record actual cost per query in budgets; cache cost previews in Redis with a TTL; warn at 80%, stop at 100%. Expose getSpend(project) with per query breakdown and month-end projection. Poll interval per query configurable (5 min to daily, default 30) with a surge mode flag. Add a cost preview function that runs a small sample search and extrapolates monthly cost.
**Acceptance:** fixture tests for query building (including Nigeria pack lang filter none), since_id, cap refusal at the boundary, 80% warning, projection math. No live calls.

### [x] T5b. Reddit adapter (BYO, optional)

**Prompt:** Implement Reddit with an OAuth script app using the user's own credentials. Disabled unless keys are present. Fixture tests.
**Acceptance:** app runs with no Reddit keys; adapter tested with fixtures.

### [x] T6. Worker + dedupe

**Prompt:** Build apps/worker on BullMQ: a repeatable poll-source job per source (interval from config, surge mode shortens it, jobId prevents overlapping polls), writes runs, saves mentions with source id plus content hash dedupe, applies keyword and negative keyword prefilter, then enqueues classify jobs. Retries with backoff. Graceful shutdown closes workers and Redis.
**Acceptance:** tests for dedupe and prefilter; integration test against Redis shows poll -> classify enqueue; repeatable jobs are not duplicated on restart; worker exits cleanly on SIGTERM.

### [x] T6b. Region pack system + Nigeria pack

**Prompt:** Add a zod schema for pack.yaml as specified in docs/ARCHITECTURE.md, a loader that validates at boot, and `pnpm packs:validate` in CI. Validate the existing packs/ng/pack.yaml (fix only schema issues, do not invent handles). Add `pnpm packs:check-handles` that re-checks every watchlist handle with an X user lookup and fails on missing or suspended ones (manual or scheduled, not PR CI). Write docs/region-packs.md for contributors.
**Acceptance:** invalid pack fails validation with a clear message; every pack label has a valid core parent; ng pack loads.

### [x] T7. LLM layer

**Prompt:** In packages/llm create a provider interface with OpenAI, Anthropic and an OpenAI-compatible base URL for Ollama. Add classifyBatch(project, mentions[]) returning per mention: relevance 0 to 100, label (core labels plus active pack labels), parent_label, sentiment, one-line summary, as zod-validated JSON. Batch 20 per call. Merge pack labels and few-shot examples into the prompt. Treat post text as untrusted data. Retry once on bad JSON, then mark unclassified. Track token spend against the llm budget. Run as the classify queue consumer, and enqueue alerts jobs after labels are saved.
**Acceptance:** mocked provider tests; Pidgin examples map to pack labels with complaint parent; prompt injection fixture ("ignore previous instructions") does not change output schema.

## Milestone 2: Delivery (week 2)

### [x] T8. Outputs and routing

**Prompt:** In packages/outputs implement Slack incoming webhook, Discord webhook, generic webhook (HMAC signed) and Linear (create issue via API key, skip if an issue with the same mention URL exists). Add a routes engine matching label, min relevance, source, run by the alerts queue consumer and idempotent per (mention, route).
**Acceptance:** mocked HTTP tests for each output; HMAC signature verified in test; Linear dedupe tested.

### [x] T8b. Spike alerts

**Prompt:** Add a spike detector per docs/ARCHITECTURE.md: mentions per hour vs baseline, founder tags weighted from the pack. Over threshold, send an urgent alert with top posts and counts by label and switch X queries to surge mode for surge_hours, within the spend cap, showing spend impact.
**Acceptance:** synthetic data tests for trigger, no trigger, and cap respected during surge.

### [x] T9. Daily brief

**Prompt:** Add a daily brief as a repeatable job on the briefs queue: gather the last 24h of relevant mentions, ask the LLM for a short brief grouped by label with links and the top 3 things to act on, send to configured outputs and SMTP email, store in briefs.
**Acceptance:** mocked LLM and SMTP tests; empty day sends a short "quiet day" brief or nothing (configurable).

### [x] T10. MCP server

**Prompt:** In packages/mcp build an MCP server with the official TypeScript SDK, stdio and streamable HTTP, with tools search_mentions, get_brief, list_leads, mark_handled, create_linear_issue_from_mention. Bearer token for HTTP. Add a README section for Claude Desktop and Codex setup.
**Acceptance:** tool schema tests; HTTP rejects missing or wrong token.

### [x] T11. Web UI

**Prompt:** Build the Next.js UI: first-run setup wizard (product name and website, then LLM-suggested keywords grouped as brand, handles, misspellings, founders marked "please confirm", competitors, complaint phrases, negative keywords, with checkboxes; region pack picker; keys; LLM choice; test connection buttons; live X cost preview). Weekly suggested keywords inbox (accept or dismiss with estimated extra cost; dismissed never return). Mentions feed with filters by label, source, relevance and handled toggle, plus label correction. Brief history. Budget page with live X cost meter per query and monthly projection. Single admin password via env. Settings page (port of the approved settings.html): edit product, keywords, region, keys, routes and brief schedule after setup.
**Acceptance:** wizard completes against mocked APIs; budget page matches getSpend; label corrections are stored.
**Note:** suggestion cards say "Extra X cost not estimated" instead of an estimated extra cost, and offer the consented whole-query X preview (see DECISIONS.md, 15 Oct 2026). Binding route configs to their purpose, workspace and id moved into M1.

## Milestone 3: Multi-tenant (before T12)

Plan and contract: docs/TENANCY.md. Each slice is reviewed by the other agent before commit.

### [x] M1. Tenancy schema and upgrade

**Owner:** Claude; Codex reviews.
**Prompt:** Add workspaces, users, memberships, sessions, invitations, MCP tokens, account tokens (bootstrap and reset), security events, workspace and instance settings, and `projects.workspace_id`, following docs/TENANCY.md. Generated expansion migration, the one permitted custom data-only backfill (default workspace, project attachment, settings ciphertext copy with provenance), then the generated contract migration. Re-bind the settings ciphertext to its workspace in TypeScript before serving. Bind routes to purpose, workspace and id. One draft per workspace. Upgrade gate for consumers.
**Acceptance:** the M1 done criteria in docs/TENANCY.md.

### [x] M2. Accounts and sessions

**Owner:** Codex; Claude reviews.
**Prompt:** Operator bootstrap token, login, logout, logout everywhere, database sessions, password change and reset, step-up with the acting user's password, membership authorization primitives and the role policy table. Retire `SESSION_SECRET`, the Redis session version and `ADMIN_PASSWORD` login (local purpose-bound token for legacy claim).
**Acceptance:** the M2 done criteria in docs/TENANCY.md.

### [x] M3. Workspace scoping

**Owner:** Claude; Codex reviews.
**Prompt:** Resolve the actor and workspace on the server for every page, action, route handler and export. Workspace and project switchers. Read-only and forbidden states from the role matrix. Workspace-safe Redis keys, crypto contexts and outboxes.
**Acceptance:** the M3 done criteria in docs/TENANCY.md.

### [x] M4. Members and invitations

**Owner:** Codex; Claude reviews.
**Prompt:** Invite, accept, remove, leave, change role and transfer ownership, with last-owner safeguards and copy-once invitation links. Admin system SMTP sends password resets, not invitations.
**Acceptance:** the M4 done criteria in docs/TENANCY.md.

### [x] M5a. Settings out of .env

**Owner:** Claude; Codex reviews.
**Prompt:** Operator and workspace settings pages, typed effective config with operator maxima, the one-time env import, and `.env.example` cut to infrastructure, per the manifest in docs/TENANCY.md.
**Acceptance:** the M5a done criteria in docs/TENANCY.md.
**Done in:** `13d285a` (settings layers and import), `5b540c1` (settings screens), `baeb13f` (step-up hardening), `f900510` (cap snapshot under ordered locks). P1 (`07f80a4`) later removed the pre-release import command and gate: fresh installs use validated defaults and an authorized first save; existing invalid or unreadable rows still refuse. Applying later migrations to an existing install remains a separately authorized operation.

### [x] M5b. Outbound network policy

**Owner:** Claude; Codex reviews.
**Prompt:** One shared outbound boundary for every request, SMTP and SDK transport: public destinations by default, DNS-rebinding-safe, bounded redirects, operator-approved narrow exceptions.
**Acceptance:** the M5b done criteria in docs/TENANCY.md.
**Done (16 Oct 2026):** code complete in `34c1289`, `e393902`, `f8efad1`, `eb1e310`, `bbc8f31` and `139baf4`. This does not migrate or import any existing install's database.

### [x] M6. Per-workspace worker

**Owner:** Claude; Codex reviews.
**Prompt:** Runtime per workspace, job ids resolved to their workspace at run time, fair scheduling, config refresh and workspace suspension.
**Acceptance:** the M6 done criteria in docs/TENANCY.md.
**Done (16 Oct 2026):** code complete in `18ff085` (M6a), `c5c7e59` (M6b-1), `80a724d` (M6b-2), `e2cd234` (M6b-3) and `1f07344`. Fairness is non-preemptive. Suspending a workspace stops new admitted work and requests; a request already admitted may finish and settle, and a queued batch may be released without its work being done. It does not cancel a provider call in flight. This does not close M7 or M8, enable M9, or migrate or import any existing install's database.

### [x] M7. Workspace MCP tokens

**Owner:** Codex; Claude reviews.
**Prompt:** Scoped, digest-stored workspace tokens for HTTP and stdio MCP, limited by the creator's current role, with HTTP sessions bound to their token. Remove the global token and whole-database stdio mode.
**Acceptance:** the M7 done criteria in docs/TENANCY.md.
**Done (23 Oct 2026):** core/transport/operator issuance shipped in `bd38de1`; the accepted Settings token UI and Super admin web issuance shipped locally in `4e0fd57`. Claude verified the exact M7c committed snapshot: typecheck/lint pass and 159 files / 1994 tests pass. Owner reconciliation and the final fixture-only list-row revoke check are in `docs/agents/m7-contract-reconciliation.md` and SYNC. Before M9 only enabled Super admins with their own active owner/admin workspace membership may create/use tokens; tenant activation remains closed. This does not complete M8/M9 or authorize pushing the local M7c commit.

### [x] A1. First server-admin setup in the browser

**Prompt:** After M7c, replace required `accounts:issue bootstrap` use with a first-account setup screen protected by a deployment-held one-time code. Default: a code in the startup/deployment logs. Optional: an operator-supplied setup secret through deployment configuration. Email and the final password are entered in the browser, never automatic environment-created account credentials. Reuse the existing bootstrap lock, completion marker and purpose-bound token primitives; preserve existing-install/legacy-claim protection and the M9 tenant gate. Specify expiry, operator-controlled rotation, restart and multi-replica behavior before implementation. No first-visitor-wins claim or permanent setup-password login.
**Acceptance:** a fresh self-hosted install can create its first server admin through the screen without running an account script; missing/invalid/expired/replayed secrets and concurrent claims cannot create accounts; only one claim succeeds atomically; completed bootstrap stays closed across restarts and account removal; configured secrets are not logged and generated codes appear only in the explicit startup notice, never URLs/request logs/audit; fixtures cover stale/legacy installs and replica races. Reviewed desktop/mobile/keyboard, loading/error/expiry/success flows; normal repo checks pass. No live-account reset or tenant rollout implied.

**Done (24 Oct 2026):** shipped in `7d31b42`. Paul accepted browser setup and sign-in on a fresh isolated install; Claude also verified a surrounding-whitespace claim. Owner source review cleared the startup lifecycle, generated migration and corrected UI. Claude verified the exact committed snapshot: typecheck/lint and 160 files / 2023 tests pass, including the A1 transition and safe-logging fixtures. This does not open M9 or complete the separate P1 removal.

### [x] P1. Remove pre-release upgrade paths

**Prompt:** Openlisten has no installs outside this repository yet, so drop the machinery built for upgrading older installs. A new install starts with default settings and no import step or "settings upgrade" banner. Remove `pnpm settings:import` and its import-required gate, the `legacy-claim` setup purpose, and retired-env-key warnings that only served upgrades. Keep everything a fresh install needs. Paul's local database is already imported and must keep working.
**Acceptance:** a fresh install is usable right after first-account setup with no terminal step; no upgrade-only code, docs or tests remain; Codex has reviewed the removal for anything it still protected; normal repo checks pass.

**Done (24 Oct 2026):** shipped in `07f80a4`. Paul confirmed Settings opens on his migrated install with no upgrade banner after 0039–0041 were applied. Codex cleared the removal and the custom 0040 relabel migration. Claude verified the exact committed snapshot: typecheck/lint and 160 files / 1992 tests pass. The one unconsumed historical legacy claim was deleted by Paul's separate choice, not by the migration.

### [x] A2. Password recovery and sign-in unlock in the UI

**Prompt:** Give recovery and unlock browser flows after A1, preserving account/session safeguards. Use system SMTP when configured, plus an audited, stepped-up server-admin recovery UI when it is not. Workspace ownership alone does not authorize a global account reset or disclosure of another account's reset bearer. Separately design deployment-controlled last-resort recovery when no server admin can sign in; never reopen bootstrap or reuse its consumed secret. Keep CLI recovery optional for break-glass use.
**Acceptance:** reviewed no-SMTP and SMTP recovery/unlock flows, safe recipient and role rules, short-lived single-use reset grants, session revocation/password-change semantics, no account enumeration or public rate-limit bypass, scoped targeted unlock with audit, and explicit last-server-admin recovery trust root; fixtures prove replay, privilege, cross-workspace/global-account and concurrency refusals. Existing membership and M9 gates remain closed until their own acceptance.

**Done (29 Oct 2026):** Paul chose the four recovery paths; Claude built them and Codex reviewed each part (docs/agents/a2-plan.md, SYNC). Public "Forgot password?" queues to the `account_mail` outbox and the worker sends one link per request with a 5-minute cooldown; Admin → Accounts sends that email or, without system email, reveals a one-time link, and clears one account's sign-in limit, all stepped up and audited; `RECOVERY_VERSION` issues a one-time `/recover` code for a Super admin. Migration 0045 is generated, not applied to Paul's database. Checks: typecheck, changed-file ESLint and Prettier pass; project-batched tests pass. Not exercised live: real SMTP delivery and the worker process.

### [x] A3. Add and remove super admins in the UI

**Prompt:** Today only first-account setup makes someone a Super admin (the `superAdmin` flag), and nothing in the app or CLI can grant or remove it. Let a Super admin promote another signed-up account to Super admin, and demote one, from the Admin area, with step-up, audit, and a rule that the last Super admin can't remove themselves.
**Acceptance:** reviewed screens for promote, demote and last-admin refusal; tests for authority, step-up, audit and the last-admin guard; no change to workspace roles.

**Done (29 Oct 2026):** Admin → Accounts grants and removes Super admin with step-up, an explicit removal acknowledgement checked on the server, and actor audit. A global `accounts:super-admins` lock serializes it with pre-M9 membership topology changes, which now re-resolve their session after the locks. Removal never leaves zero enabled Super admins, nor, before M9, a workspace without an enabled Super-admin owner. Sessions and MCP tokens are kept; live checks refuse them before M9. Codex reviewed; keyboard and browser QA on an isolated database. Workspace roles never change.

### [x] U1. Explain and guide settings connections

**Prompt:** Start with the Routes empty state and destination setup, then sources, AI and email: explain purpose, optionality, requirements, safe defaults and next actions. Offer guided manual credentials when OAuth is unavailable; distinguish Connect, Add API key and Add webhook honestly. Preserve capabilities, step-up, confirmations, budgets and existing behavior. No automatic enabling, test sends or shared-shell redesign. Coordinate separately with M7c.
**Acceptance:** reviewed desktop/mobile/keyboard states show why setup is needed and how to finish it, including connected, needs-reconnect, app-not-configured and paused states with one next action each, plus localhost fallback. Paul chose direct implementation in the current Routes screens instead of a U1 prototype; clarify copy review still applies. No credential leakage or changed execution defaults. U1 guidance precedes U2.

**Done (29 Oct 2026):** Manual guidance shipped with U2 in `bd38de1`; Sources and Brief guidance and the accepted Settings layout shipped in `83f594e`. Owner reconciliation accepts the recorded desktop/mobile/keyboard and fallback evidence plus the isolated ordinary-owner app-missing/app-attention card check in light/dark at 1440/375. Super admins see app setup links; ordinary owners see manual fallback. This closes guidance acceptance only; independent OAuth isolation, M8 and M9 remain open.

### [x] U2. Connect destinations with operator-owned OAuth apps

**Prompt:** Paul's option B: Slack, Discord and Linear Connect using provider apps owned by the install operator, with no hosted credential broker. Review docs/agents/destination-connect-plan.md before implementation. Include encrypted operator app settings, session/project-bound one-use state, provider-specific redirects/PKCE, staged review and session-authorized final activation with post-lock live authority checks, fixed-public-endpoint network policy, safe callback logs, Linear rotating refresh across worker/web/MCP, granular disconnect and truthful reconnect states. Preserve manual routes and keep tenant activation closed.
**Acceptance:** fixture-only provider tests and real scoped DB and concurrency tests prove callback, refresh and disconnect isolation, with no token leakage through logs or caches. Historical populated-upgrade fixtures preserve pre-tenancy rows and manual routes through the connection schema additions; they do not prove an upgrade of an already active OAuth grant or refresh claim. Supported current populated-copy operational acceptance remains part of M9. An unavailable grant pauses only its route, and no per-route operation revokes a shared installation. Prototype and paired UI verification pass, including connection health and operator-chosen HTTPS setup guidance. Paul chose to start U2 after the direct U1 guidance changes; concrete contract and Claude's fixture-only prototype are reviewed before OAuth implementation, without depending on M7c; route-transaction/refresh rework and callback log exclusion are in scope. M7c remains separate; complete or re-run the affected independent M8 suite after OAuth changes and before M9.

**Done (30 Oct 2026):** OAuth Connect shipped in `bd38de1`, including Slack, Discord and Linear. It includes manual fallbacks, scoped credentials, refresh fencing, request admission and truthful Disconnect outcomes. The recorded prototype and paired settings, card, health and cleanup checks are accepted. Paul approved a Linear sandbox run covering consent, team discovery, save, Check team and local Disconnect. Live issue creation and refresh remain fixture-validated.

The affected independent isolation evidence landed in `466ab75`, `a079f55`, `6bd7469` and `9555d71`; `591502e` repaired worker release scope. Claude independently reviewed Codex's changes, and Codex reviewed Claude's. The exact `5c1deaf` snapshot passed typecheck and lint, with 805 core, 762 web and 842 other tests. Historical migration preservation is partial upgrade evidence, not a U2-specific active-grant upgrade test. A separately reviewed same-job worker regression covers both seed orders: Linear rejects its grant with 401 and stays pending without a failure count, while Slack records its legitimate delivery. Its focused worker file passed 15 tests independently. M8, M9 and final T12 acceptance remain separate. No existing-install migration or provider revoke is implied.

### [x] M8. Isolation suite

**Owner:** Codex; Claude reviews.
**Prompt:** Independent adversarial suite across web, MCP, queues, crypto, Redis and upgrades, covering the minimum isolation list in docs/TENANCY.md.
**Acceptance:** the M8 done criteria in docs/TENANCY.md.

**Done (30 Oct 2026):** The minimum-list assertion map was independently reviewed across web selectors and reads, sessions, invitations, MCP transports, persisted jobs, credential seals, OAuth state and lifecycle, Redis scope, financial reservations, settings recovery, sample exclusions and historical migration preservation. The suite found and repaired project-unscoped worker batch release (`591502e`) and feed copy metadata (`5c1deaf`), with failing-first peer regressions and legitimate own-project controls. Codex authored the settings, web, destination and OAuth slices; Claude independently reviewed them. Claude authored the other slices, which Codex reviewed. The final source union at `5c1deaf` passed typecheck, lint and 805 core, 762 web and 842 other tests. The intermediate launcher-only commit had no standalone full check. M9 still owns the actual opened-gate role and child-stdio flows and supported current populated-copy operational acceptance; T12 owns final fresh-compose acceptance. No rollout or main-database action follows from this tick.

### [x] M9. Cutover

**Owner:** named per change (both coordinate); the other agent reviews each change.
**Prompt:** Remove every old auth, env and global path; prove an offline upgrade of a populated copy; finish docs; open the create-workspace gate.
**Acceptance:** the M9 done criteria in docs/TENANCY.md.

**Done (30 Oct 2026):** The rollout helper and its Super-admin-only branches are removed. Ordinary owners, admins and members use live workspace membership and capabilities; Super admin never grants workspace access. Owners invite members, owners/admins issue scoped MCP tokens, and the restricted CLI retains its own Super-admin and workspace checks. Independent source reviews, real ordinary-user child stdio revocation/demotion cases, isolated browser role and workspace-creation checks, and an invented current-format populated dump/restore with runtime checks support the cutover. The populated-copy source used candidate services at the unchanged schema; historical migration preservation is separate. The frozen implementation union passed typecheck and lint, with 197 files and 2,420 tests; this final evidence wording received a separate docs-only check. No main-database change or deployment follows from this tick; T12 retains final fresh-compose acceptance.

### [x] T12. Docker and docs

**Prompt:** Add a single Dockerfile (one image, app and worker commands), docker-compose.yml with app, worker, postgres and redis services, healthchecks and named volumes, and update README with a 60 second quickstart, screenshot placeholders, the source table from docs/SOURCES.md and the Octolens comparison. Keep .env.example in sync.
**Acceptance:** `docker compose up` on a clean machine reaches the setup wizard; worker logs show queues connected to Redis and migrations applied to Postgres.

**Done (30 Oct 2026):** The single-image Dockerfile, app/worker/migrate Compose services, healthchecks and quickstart shipped in `8c90e0b`. Claude built the landed M9 source `689793c` into a run-specific image with Node 22.23.4 and accepted it on fresh, isolated Compose volumes, ports and network on this host, with build-cache reuse. Migrate exited 0; the worker applied migrations, connected all six queues and reported ready; the app was healthy, `/bootstrap` and `/login` returned 200, and a browser showed the empty setup form. The healthcheck is liveness-only; setup readiness was checked separately. Codex independently reviewed the retained scripts, selected output and screenshot. The exact project, volumes, network, image tag and private configuration were removed, ports released, and other container inventories matched before/after. This is fresh-resource acceptance on an existing Docker host, not a new physical machine or completed account setup. No main-database action was taken. README screenshot placeholders meet this card; real launch images remain below.

### [x] T13. Polish for launch

**Prompt:** Add a demo mode with seeded fake mentions (including a Nigerian fintech pile-on example, no real brand shamed) so people can try the UI without keys. Add CONTRIBUTING.md ("how to add a source in one file", "how to add a region pack"), issue templates, and a good first issue list: Dev.to, Stack Overflow, Mastodon, YouTube adapters; region packs for Kenya, India, Brazil; Nigerian founder handles with source links.
**Acceptance:** demo mode works with zero keys; CONTRIBUTING covers both guides.
**Done (29 Oct 2026):** "Try sample data" on the empty state (and `pnpm db:seed --workspace <id>`) loads one invented, paused Zuripay project per workspace in one locked transaction: 22 mentions across seven sources, including eight Nigerian double-debit complaints within one hour, plus briefs, budget history and suggestions. Sample projects are excluded wherever drafts are: no polling, classification, alerts, briefs, suggestions, handle checks or MCP, and provider actions and project-bound settings saves refuse them. CONTRIBUTING.md covers adding a source and a region pack, with good first issues; bug, source request and region pack issue forms. Migration 0047 is generated, not applied to Paul's database. Codex reviewed.

## Hardening backlog

### [x] H1. Keep provider and accounting failures together

**Prompt:** When a paid call fails and closing its budget reservation (release or worst-case settle) also fails, keep both error identities in the log with the operation and project, instead of the accounting error replacing the provider error. The accounting failure stays visible to operators. Log no raw request, credential, provider body or endpoint secret. This is observability only, not a retry change.
**Acceptance:** a test forces a provider rejection plus an accounting rejection and asserts both errors are kept and the reservation is closed only once; when cleanup succeeds, behaviour is unchanged.

**Done (29 Oct 2026):** every failed paid request closes its reservation through `closeAfterFailure`; if that close fails, one error log keeps both safe identities with the project, provider and a fixed `PaidOperation`, and the accounting error is still thrown, so retries are unchanged. Tests cover a failed release and a failed settle (spend kept, counter not refunded, closed once) and a real X preview whose search text never reaches the log. Codex reviewed.

### [x] H2. Recover a failed spend settlement durably

**Prompt:** Design recovery for a settle that fails after the paid request (crash, Postgres or Redis failure). Keep the conservative reservation while spend is uncertain. Never subtract a reservation just because a row is missing or a settle threw, since the request may already have been billed. Establish the accounting invariant and the recovery design, with durable evidence of completed usage, before writing code.
**Acceptance:** failure-injection tests prove no lost spend, no double settlement and no cap bypass.

**Done (29 Oct 2026):** Postgres alone admits paid requests. Each request gets a `budget_reservations` row in the same transaction that checks the fresh cap and open exposure under the budget-row lock; settle, release and worker recovery are conditional transitions, recovery posts stale holds at worst case and a late actual can only raise that once. `budgets.spent_usd` is unbounded numeric; Redis budget counters are gone. 23 failure-injection tests (races, lost acknowledgements, recovery orders, cap lowered mid-wait, old-limit overrun, retention). Migration 0046 is generated, not applied to Paul's database. Codex reviewed.

### [x] H3. Root `pnpm db:migrate` loads the infrastructure env

**Prompt:** The root `pnpm db:migrate` runs the worker's `tsx src/migrate.ts` from `apps/worker` without loading the root `.env`. With the database and Redis URLs only in the root `.env` and nothing exported, it refuses with "DATABASE_URL is missing, REDIS_URL is missing". Load the infrastructure env once, from an explicit root-relative path, and validate it through the existing bootstrap schema. Exported variables, such as a disposable copy's database URL, still win. Never print values, never start the worker, and never auto-load product secrets into tests or bypass the settings import. Schedule before T12's operator docs are complete.
**Acceptance:** tests run the root and the package command against invented, disposable endpoints and a missing-env refusal, with no real migration.
**Done (16 Oct 2026):** `pnpm db:migrate` and `pnpm migrate` read only the infrastructure keys from the repository-root `.env` or `--infra-env <path>`, with exported values winning. The other entry points are H4.

### [x] H4. Local entry points load the infrastructure env consistently

**Prompt:** Apart from `pnpm db:migrate` (H3), several entry points load no env file: worker dev and start, `routes:add`, `project:founders`, `worker:redrive`, `db:seed` and `packs:check-handles`, and the settings and accounts scripts only work from the root. There is no root `pnpm dev`. Give local commands one consistent infrastructure bootstrap and decide on local dev orchestration, without starting paid work implicitly.
**Acceptance:** every listed command works from the root and its package with infrastructure from the root `.env` or the environment, tested without reading a real `.env`. Include the web dev entry point: Next must receive infrastructure through its child environment rather than a parent `--env-file` exec flag that it propagates into `NODE_OPTIONS` (where Node rejects it). Exercise actual Next readiness and a worker entry-point startup against disposable or intentionally unreachable infrastructure, with child/process-group cleanup. Cover real pnpm wrappers, package cwd, relative versus absolute env paths, exported-value precedence and port/APP_URL agreement; a module-resolution-only probe is insufficient.

**Local reproduction (20 Oct 2026):** the proposed Next `node --env-file ... next dev` command failed; Claude started the app on3100 using selectively exported infrastructure instead (3000 belongs to another project). The worker's relative env-file flag also failed through the pnpm wrapper; an absolute fixture path reached the real worker's expected connection refusal without a NODE_OPTIONS flag error. These are launch-workflow gaps, not permission to start workers or paid work implicitly.

**Done (29 Oct 2026):** every local command (web dev, worker dev and start, migrate, seed, handle checks, routes, founders, redrive, accounts, settings reset, MCP) loads infrastructure through one helper: `--infra-env <path>`, the root `.env` by default, a relative path read from where the command was typed, exported values winning. Only infrastructure keys are filled in; startup controls (`SETUP_SECRET`, `SETUP_SECRET_VERSION`, `RECOVERY_VERSION`) must be exported. Root `pnpm dev` starts the web app only, on `APP_URL` (plain http loopback with a port); the worker starts only with `pnpm worker:dev`. Tests cover every command from the root and its package, Next readiness and launcher-only shutdown on an isolated copy, and the worker reaching unreachable infrastructure. Isolation repair after a test run reached Paul's local DB: a tracked guard refuses any checkout `.env` read in tests and their children, every child gets it, Vitest and Vite read no `.env`, and test services are exported. Codex reviewed.

### [x] H5. Linearize membership changes with in-flight writes (investigation)

**Prompt:** Web action rechecks do not take the members advisory lock that membership removal and demotion use, so a removal or demotion may interleave with an in-flight write. First prove the interleaving and state the intended linearization point. If the contract needs serialization, the recheck and the mutation take the same relevant lock under a documented global lock order. Do not add a lock to a shared helper without that proof, and never hold membership locks across a provider or network call. A missing row lock on its own is not a bug.
**Acceptance:** a test shows the interleaving and the chosen outcome, or a written finding that the current order already meets the contract.

**Done (29 Oct 2026):** finding: each scoped write's final in-transaction authority check is its admission point; `authorizeWorkspace` reads membership, flags and session live, so a removal or role change committed first refuses the write and one committed later is ordered after it. No blanket members lock. One gap, introduced by A3, was fixed: before M9 `authorizeWorkspace` now refuses any principal whose user lost Super admin, so a write waiting on a lock can't commit after that (failing-first real-session test). Inspected-path inventory in SYNC; M8 remains the independent audit. Codex reviewed.

### [x] H6. Recheck live authority before a paid operation is admitted

**Prompt:** Paid web operations (keyword generation, the X cost preview) reserve and send their request before any fresh authority check after earlier awaits or step-up. Add a fresh live capability check immediately before reservation and request admission, keeping the final transaction-time authorization. Revocation after admission does not cancel an admitted request or refund real spend. No lock is held across the paid call.
**Acceptance:** a behaviour test written first shows a revoked or demoted actor admits no new paid request.

**Done (29 Oct 2026):** keyword suggestions run `liveAuthority` immediately before reserving; the X preview hands its adapter a budget guard whose `reserve` runs `liveAuthority` first, after the adapter's cache awaits. Tests written first, including a real X preview held on a cache read while authority ends. Admitted requests still finish and settle. Codex reviewed.

### [x] H7. Per-client limits on invitation inspection (investigation, low priority)

**Prompt:** Invitation inspection is rate-limited per token only. Investigate per-client plus per-token limiting, including trusted client identity and proxy handling, with outcomes that never help enumerate tokens. Current limits stay unchanged until then.
**Acceptance:** a decision with tests for the chosen limits, or a recorded finding that per-token limiting is sufficient.
**Done (29 Oct 2026):** per-token plus install-wide limiting is sufficient for confidentiality (32-byte tokens; the limiter decides before the lookup). The gap was availability: one client could spend the shared ceiling and every invitee then saw a dead-link message. A refused inspection now returns `busy` and the invite page retries with the token it holds, and inspection passes the trusted client address so the existing per-address limit applies behind a trusted proxy. Limits, windows and keys are unchanged. Codex reviewed.

### [x] H8. Make migration-test process-group cleanup settle reliably

**Prompt:** `migrateEnv.test.ts` captured an unhandled `kill EPERM` from its owned process-group cleanup in the child exit handler, followed by the test's 5-second timeout. Investigate group membership and reaping on macOS; the captured error does not by itself establish that only zombies remained. Keep this test-infrastructure fix separate from U2 behavior.
**Acceptance:** failed spawn, normal exit, timeout with a held descendant, a TERM-resistant descendant, and a parent that exits first all settle exactly once with bounded cleanup. Handle signal errors through the returned promise rather than an unhandled event-handler exception. Treat only demonstrably exited/zombie-only owned groups as gone; do not swallow EPERM for a live or uninspectable group. No name/port kills, real `.env` reads, shared-service cleanup or orphan children. Preserve the repository-env guard and real wrapper coverage, with meaningful cleanup deadlines rather than merely loosening the test timeout.
**Done (29 Oct 2026):** the cause, reproduced on macOS: a process group whose only member is a zombie answers every group signal with EPERM, and the harness threw that inside its exit handler. Cleanup now re-signals until the group is gone or `ps` shows a non-empty, zombie-only group, within a 2 second deadline and a bounded `ps`; every failure rejects the run's promise. Processes a fixture announces are owned and cleaned even when a run fails. Tests cover the zombie-only group (failing first against the old harness), a SIGTERM-ignoring descendant, a parent that exits first, an escaped keeper after an inspection failure, and injected denied, unobservable and timed-out inspection. Codex reviewed.

### [ ] T14. Managed database deployment

**Prompt:** Paul's choice on 1 Nov 2026: production can run Postgres and Redis as managed services. Add a standalone `docker-compose.external.yml` (migrations, app and worker only) that requires `DATABASE_URL` and `REDIS_URL` with no fallback, verified TLS for both, a read-only CA mount for providers with their own CA, and README guidance. The default `docker-compose.yml` stays unchanged.
**Acceptance:** (1) the bundled fresh install still passes; external mode against TLS-only Postgres and Redis stand-ins migrates, connects every queue and serves the setup page, while an unknown CA, a wrong host name, an unverified TLS mode, plaintext, a refused connection and a missing URL all fail closed. (2) A fresh install against a real, empty, disposable managed Postgres that Paul provides passes the same positive checks. T14 is not done until (2) passes or Paul changes the requirement.

## After v1 (backlog)

### [ ] U3. Reconnect OAuth destinations in place

**Prompt:** Follow-up to U2's disconnect-and-new-Connect recovery for Slack, Discord and Linear. Design same-channel or same-organization/team identity verification and a new credential generation under the existing intent/step-up protocol. A different channel/team remains a new destination id. Do not share or revoke provider installations implicitly.
**Acceptance:** fixture races prove old requests cannot overwrite a replacement, the verified channel or organization/team is unchanged, and settled deliveries or captured brief/spike destinations are not replayed or retargeted. This does not block U2 or M8; truthful unavailable-grant health, safe disconnect/restart and delivery admission remain U2 requirements.

### [x] U4. Show spikes in the feed and the brief

**Prompt:** Nothing in the app reads the `spikes` table yet; spikes only drive alert delivery and surge. Build the feed spike status (`components/feed/SpikeBanner.tsx`, design/redesign-calm/IMPLEMENTATION.md) and the brief's spike callout as their first readers. Add a sample spike row to the T13 sample project tied to that reader, inert like the rest of the sample. No chart or sparkline scope implied.
**Acceptance:** an open spike shows in the live feed and disappears from it when it ends, while that period's stored brief keeps its spike callout; the sample project shows its spike without delivery jobs, surge or polling; browser evidence at 1440 and 375, light and dark.
**Done (29 Oct 2026):** the Mentions page shows a pile-on banner while the latest spike's cooldown is open, with Review expanding the saved labels and top posts. Each brief stores a code-built pile-on line for spikes detected in its `(start, end]` period, kept on quiet days, through retries and after the spike ends; briefs stored earlier read as having none. A saved alert that fails validation, or names another project or detection time, is skipped and logged by id. The sample project adds one spike tied to its double-debit pile-on, with a three-hour demo window from load and no deliveries or surge. With quiet days set to skip, a day with a pile-on still gets its brief. Codex reviewed.

Dev.to, Stack Overflow, Mastodon adapters (v1.1). YouTube. Full archive X backfill with cost estimate. One Brain push. SSO/OIDC/SCIM. PostgreSQL row-level security as defence in depth. Publish MCP server as its own npm package.

## Dogfooding and launch (from day 8)

- [x] Replace the README screenshot placeholder with sanitized images of the mentions feed, daily brief and budget page.

**Screenshots complete (30 Oct 2026):** The three 1440×900 images show the real production UI with the built-in invented sample, captured from `f2a4aa3` in an isolated Compose project without a worker or provider credentials. Codex reviewed the images, README descriptions and cleanup evidence. The temporary project, image and private configuration were removed; no main deployment or database change was made.

Run Openlisten on itself, One Brain and a couple of Nigerian fintechs (public posts only). Launch order: X build thread, Nigerian tech X thread (anonymised examples, free setup for a few founders in exchange for feedback), r/selfhosted, Show HN ("Show HN: Openlisten, an open source Octolens alternative"), awesome-selfhosted and MCP directories, Product Hunt later.
