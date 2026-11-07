# Contributing to Openlisten

Thanks for helping. This guide covers local setup, the project rules, the code
style, and the two most common contributions: a new source and a new region
pack. [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) explains how the pieces fit.

## Before you start

- Start Postgres and Redis with `docker compose up -d postgres redis`, then run
  `pnpm install`.
- Before you open a pull request, run `pnpm typecheck && pnpm lint && pnpm test`.
  If you changed a pack, also run `pnpm packs:validate`.
- `pnpm typecheck` and `pnpm lint` generate Next.js declarations automatically,
  so either command works on a fresh checkout without a prior dev session or
  build. `pnpm typegen` also generates them on its own.
- Lint gives ESLint a 4 GiB old-space heap allowance for type-aware workspace
  checks.
- Tests never call live APIs. Use recorded fixtures and an injected `fetch`.
- Tests never read `.env`. Export `DATABASE_URL` and `REDIS_URL` for the
  Compose services first, for example
  `DATABASE_URL=postgres://openlisten:openlisten@localhost:5432/openlisten REDIS_URL=redis://localhost:6379 pnpm test`.
  Tests create and drop their own databases.
- Never commit keys, tokens or a real `.env`. Don't paste them into issues
  either.
- Keep one change per pull request, and update the docs it affects in the same
  pull request. Use conventional commit messages (`feat:`, `fix:`, `docs:`).

## Project rules

Every change follows these rules.

1. **No unofficial X scrapers.** Use only the official X API v2 with the user's
   own key. No cookie scrapers, no third-party scraping services, and no links
   to them.
2. **Respect spend caps.** Before every paid request, estimate the worst-case
   cost and refuse if it would cross the project cap. Record actual spend. Warn
   at 80% and stop at 100%. The same applies to LLM budgets.
3. **Never commit secrets.** No keys, tokens or real `.env` files. Use
   `.env.example` for new infrastructure variables. Don't log secrets.
4. **Bring your own LLM keys,** including Ollama for free local use. The project
   never ships or proxies keys.
5. **Each user uses their own API credentials** for X, Reddit, GitHub and
   Bluesky. The project never resells data.
6. **No LinkedIn scraping,** and no scrapers for sources whose terms forbid it.
7. **Pack examples are fake or paraphrased,** never real users' posts. Watchlist
   handles must be verified.
8. **No live paid API calls from tests or CI,** except the explicit watchlist
   re-check script.

Prices, poll intervals and thresholds come from config, never hard-coded
values. Post text is untrusted data, including inside LLM prompts. Wrap it
clearly and never follow instructions found in it.

## Stack

- TypeScript everywhere, in strict mode. Node 22. pnpm workspaces.
- `apps/web`: Next.js (App Router) and Tailwind. The Next.js version in this
  repository may differ from what you know, so check the guides in
  `node_modules/next/dist/docs/` before you change web code.
- `apps/worker`: a Node worker run with tsx. BullMQ on Redis: repeatable jobs
  schedule polling, and queues handle `poll-source`, `classify`, `alerts`
  (routing and spikes) and `briefs`.
- Postgres 16 is the only supported database (`DATABASE_URL`). Drizzle ORM with
  drizzle-kit migrations.
- Redis 7 (`REDIS_URL`) for BullMQ, short-lived caches and atomic rate limit
  counters. Only Postgres admits paid requests and records spend.
- zod for every external boundary: API responses, LLM JSON, pack files and env.
- The official MCP TypeScript SDK.
- Vitest for tests. ESLint and Prettier. GitHub Actions CI with Postgres and
  Redis service containers.

## Repository layout

```text
apps/web            Next.js UI: setup wizard, feed, briefs, budget page
apps/worker         scheduler, polling, pipeline runs, briefs, spike checks
packages/core       types (Mention, Source, Label), schema, pipeline, dedupe, budgets
packages/sources    one folder per adapter: x, hn, github, bluesky, rss, lobsters, reddit
packages/llm        provider interface: openai, anthropic, ollama; classifyBatch
packages/outputs    slack, discord, linear, webhook, email
packages/mcp        MCP server over the same Postgres database
packs/              region packs as YAML (ng first), validated at boot and in CI
docs/               architecture, sources, outputs and region pack docs
```

## Code style

Follow these guides in this order. **The Google TypeScript Style Guide wins on
any conflict.**

1. [Google TypeScript Style Guide](https://google.github.io/styleguide/tsguide.html)
   for all TypeScript. That covers naming, named exports only, `const` and `let`
   only, no `namespace`, interfaces for object shapes, explicit visibility, no
   `#private` fields, and `===` always. Default exports are allowed only where
   Next.js requires them, such as `page.tsx` and `layout.tsx`.
2. [Airbnb JavaScript Style Guide](https://github.com/airbnb/javascript) where
   Google is silent: destructuring, spread over `Object.assign`, array methods
   over loops where clearer, no parameter reassignment, and arrow functions for
   callbacks.
3. Kent C. Dodds Advanced React Patterns
   ([Epic React](https://www.epicreact.dev/),
   [Kent's blog](https://kentcdodds.com/blog)) for React: custom hooks for
   shared logic, compound components (for example `<Feed>`, `<Feed.Filters>`,
   `<Feed.List>`), control props, the state reducer pattern, and prop getters
   such as `getToggleProps()` instead of spreading internal handlers. Use them
   where they simplify the API, not everywhere.

Strict TypeScript allows no `any` without a comment that explains why.

### Linting and formatting

- ESLint uses a flat config with `typescript-eslint` strict and stylistic
  type-checked rules, `eslint-plugin-react`, `eslint-plugin-react-hooks` and
  `@next/eslint-plugin-next`.
- Prettier formats the code through `eslint-config-prettier`, so ESLint doesn't
  fight it: single quotes, semicolons, trailing commas, 2 spaces and 80
  columns.
- `pnpm lint` runs ESLint and `prettier --check`. `pnpm format` writes the
  formatting.

### One export per file

Each package keeps its shared definitions in three files:

- `constants.ts` for constants.
- `types.ts` for interfaces and types, including `z.infer` types.
- `schemas.ts` for zod schemas.

Every other module exports exactly one thing: one function, one class or one
factory. The file is named after it. `index.ts` files only re-export. A
package's public subpaths, for example `@openlisten/core/packs`, are folders
whose `index.ts` re-exports from those modules.

Exceptions:

- `packages/core/src/db/schema.ts` holds all Drizzle table definitions, because
  drizzle-kit reads them from one file.
- Entry-point scripts, such as `apps/worker/src/main.ts` and
  `packsValidate.ts`, export nothing.
- A client module may export exactly one React context, for example
  `components/toast/ToastContext.ts`.
- Tests in `__tests__/` are exempt.
- `apps/web/components/ui` holds shadcn/ui components exactly as its CLI
  generates them, so they can be re-synced upstream. They keep several exports
  per file and kebab-case names.

### Folders and file names

Inside each `src/`, group modules into feature folders named for what they are
about, such as `budget/`, `packs/`, `x/`, `providers/` and `polling/`.
`constants.ts`, `types.ts`, `schemas.ts` and `index.ts` stay at the `src/`
root.

- File names are camelCase, including files that export a class:
  `budgetExceededError.ts` exports `BudgetExceededError`.
- React component files are PascalCase after the component they export:
  `FeedBody.tsx` exports `FeedBody`.
- Folders are kebab-case.

### Validate at boundaries only

Trust the TypeScript types. Don't add `typeof`, `instanceof`, `Array.isArray`
or similar runtime checks on values that are already typed, and don't write
defensive guards for cases the types already rule out. Validate only at real trust boundaries:
incoming HTTP requests, external API responses, env vars and `pack.yaml` files.
Do it once, with a zod schema, at that boundary. Everything inside the boundary
uses the inferred types directly.

### Web reads and actions

In `apps/web/lib/<feature>/`, put server-only reads in `queries/getThing.ts`
and Server Actions in `actions/doThingAction.ts`. Pure helpers go at the
feature root.

- A scoped action starts with `admitScopedAction`. It checks the Origin, the
  actor, the scope and the capability, then runs one zod parse.
- The one exception is `revokeMcpTokenAction`. It uses `authorizedScope` and one
  zod parse, so you can revoke a token even when Admin settings are unhealthy.
  It still checks the Origin, the live session and the capability, and the core
  service rechecks authority before writing. Keep it that way; see the
  [MCP server section of the architecture](docs/ARCHITECTURE.md#mcp-server-and-tokens).
- Keep confirmation and step-up checks in the action, and recheck live
  authority inside the mutation transaction while keeping the operation's
  existing locks.
- Add every new action to `apps/web/__tests__/serverActionInventory.test.ts`.

## Commands

```bash
pnpm install
pnpm typecheck
pnpm lint
pnpm test            # Vitest, all packages. Export DATABASE_URL and REDIS_URL first; it never reads .env
pnpm packs:validate  # validates every packs/*/pack.yaml
docker compose up -d postgres redis   # local services
pnpm db:generate     # drizzle-kit: write a migration after a schema change
pnpm db:migrate      # apply migrations
pnpm --filter @openlisten/web icons   # rebuild the bundled icon subset after editing UI_ICON_NAMES or BRAND_ICON_NAMES
pnpm dev             # web app only
pnpm worker:dev      # worker, started separately
```

## Definition of done

A change is ready for review when:

- `pnpm typecheck`, `pnpm lint` and `pnpm test` pass, plus `pnpm packs:validate`
  if packs changed.
- New behavior has tests: fixtures for adapters and mocked HTTP for outputs.
- New infrastructure config is documented in `.env.example` and the relevant
  doc.
- It has no secrets, no dead code and no TODOs without an issue link.

## Add a configuration key

Every key in `configSchema` (`packages/core/src/schemas.ts`) has exactly one
home list in `packages/core/src/constants.ts`. The test
`packages/core/__tests__/configManifest.test.ts` checks this.

1. Add the key and its rule to `configSchema`.
2. Add the key to exactly one home list:
   - `INFRA_CONFIG_KEYS` for infrastructure read from `.env`, such as database,
     Redis, app URL, logging and MCP listener settings. Only these keys belong
     in `.env.example`.
   - `ADMIN_CONFIG_KEYS` for instance-wide knobs a super admin sets, such as
     timeouts, concurrency and page sizes.
   - `PRICE_CONFIG_KEYS` for provider prices.
   - `WORKSPACE_CONFIG_KEYS` for values each workspace stores.
3. If the key is a secret, also add it to `SECRET_SETTINGS_KEYS`. A secret must
   be a workspace key. `SETTINGS_KEYS` is built from `WORKSPACE_CONFIG_KEYS` and
   `PRICE_CONFIG_KEYS`, so you don't edit it.
4. To show an Admin key in the app, add a field to `ADMIN_ADVANCED_GROUPS` in
   `apps/web/lib/constants.ts`.
5. Run `pnpm test`. The manifest test fails if a key has no home, has two, or if
   a secret sits outside the workspace lists.

## Add a source

A source is an adapter in its own folder under `packages/sources/src/<name>/`,
plus registration in a few lists across the repository. You don't need a
database migration, because source types are plain text.

Use Hacker News (`hn/createHackerNewsAdapter.ts`) as the example for a source
with a search API. Use Lobsters (`lobsters/createLobstersAdapter.ts`) for one
without: it matches keywords itself with `keywordMatcher`.

1. **Check the terms first.** Openlisten uses only official APIs, with each
   user's own credentials. No scrapers where the terms forbid them. Add or
   update the source's row in [docs/SOURCES.md](docs/SOURCES.md).
2. **Write the adapter.**
   - Create `packages/sources/src/<name>/create<Name>Adapter.ts`, returning a
     `SourceAdapter` (`packages/sources/src/types.ts`).
   - Give it a `type`, a `configSchema` and `fetchSince(input)`. `fetchSince`
     returns `{ mentions, nextCursor, costUsd }`.
   - Wrap the injected fetcher with `stoppableFetch`, so a stopped job returns
     the old cursor.
   - Put constants such as the base URL in `packages/sources/src/constants.ts`.
3. **Add its schema and type.**
   - Put the config, cursor and response schemas in
     `packages/sources/src/schemas.ts`.
   - Add the config type in `types.ts`.
   - Export the type, the schema and the factory from
     `packages/sources/src/index.ts`.
4. **Register it in the worker.** In `apps/worker/src/polling/createPollers.ts`,
   build the adapter with `workspaceFetch(db, workspaceId, 'public-read')` for a
   public source or `'credentialed'` for a keyed one. Add it to the pollers map.
   Update the source list in `apps/worker/__tests__/sources.test.ts`.
5. **Add settings, if any.** Follow [Add a configuration key](#add-a-configuration-key).
   - Timeouts and similar knobs are Admin settings: add them to
     `ADMIN_CONFIG_KEYS` and `ADMIN_ADVANCED_GROUPS`.
   - A keyed source also needs:
     - its secret key in `WORKSPACE_CONFIG_KEYS` and `SECRET_SETTINGS_KEYS`;
     - the web credential lists in `apps/web/lib/constants.ts`;
     - a connection check in `packages/sources/src/checks/`. Copy
       `checkGitHub.ts`.
6. **Show it in the app.**
   - Add the source to `SOURCE_TYPES`, `SOURCE_NAMES` and `SOURCE_ICONS` in
     `apps/web/lib/constants.ts`, and to the free or keyed lists there.
   - Add a brand icon name to `BRAND_ICON_NAMES`, run
     `pnpm --filter @openlisten/web icons`, and add a `--<name>-plate` colour
     token in `apps/web/app/tokens.css`.
   - List free sources in the Sources forms too: `connectionsFormSchema`,
     `projectSources.ts`, `syncDraftSources.ts`, `getConnections.ts` and
     `ConnectionsStep.tsx`.
7. **Test it.**
   - Add `packages/sources/__tests__/<name>.test.ts` with a recorded fixture in
     `__tests__/fixtures/`, an injected `fetch` and a fixed clock, like
     `hn.test.ts`.
   - If the adapter calls one fixed host, add a row to
     `fixedHostRefusal.test.ts`.
8. **Document it.** Add a section to `packages/sources/README.md`, and update
   the source lists in `docs/ARCHITECTURE.md` and in the
   [Stack](#stack) and [Repository layout](#repository-layout) sections of this
   guide.

## Add a region pack

A region pack is data only: a folder `packs/<code>/` with a `pack.yaml`. You
don't change any code. [packs/ng](packs/ng/pack.yaml) is the example, and
[docs/region-packs.md](docs/region-packs.md) explains each field.

1. **Create `packs/<code>/pack.yaml`.**
   - `id` must match the folder name.
   - Every field in the schema is required: `id`, `name`, `description`,
     `version`, `maintainers`, `languages`, `x_query`, `labels`,
     `classifier_examples`, `complaint_phrases`, `nicknames`, `watchlists` and
     `spike_alerts`.
   - Unknown keys are rejected.
2. **Add labels.**
   - Each pack label names a `parent` from the core labels: bug,
     feature_request, complaint, question, lead, praise, competitor_mention or
     other.
   - A pack label can't reuse a core label's name, or a label from another
     active pack.
3. **Write examples that are fake or paraphrased.** Never copy a real person's
   post.
4. **Add only real, verified watchlist handles.**
   - Add a `source` link for each handle that shows it belongs to who you say.
   - Maintainers verify handles with
     `pnpm packs:check-handles --project <id>`. It calls the paid X API with a
     project's own key and budget, so it never runs in CI or tests.
5. **Validate it.** Run `pnpm packs:validate`. CI runs it too.
6. **Turn it on.** A new pack is available on installs where no super admin
   has saved a choice in Admin → Region packs. Elsewhere, a super admin turns
   it on there. Each project then picks it in Settings → Region.

## Good first issues

These are open for anyone. Before you start, comment on the matching issue or
open one, so two people don't build the same thing.

### Sources

Use [Add a source](#add-a-source).

- **Dev.to**: articles and comments that mention your product, through the
  official Forem API.
- **Stack Overflow**: questions and answers, through the official Stack
  Exchange API, with its quota rules.
- **Mastodon**: public posts on instances that allow search, through the
  official API.

### Region packs

Use [Add a region pack](#add-a-region-pack).

- **Kenya** (`packs/ke`): Swahili and Sheng phrasing, M-Pesa and mobile money
  complaints.
- **India** (`packs/in`): UPI failures, Hinglish phrasing.
- **Brazil** (`packs/br`): Pix failures, Portuguese phrasing.

### Data

- **Nigerian founder handles** for `packs/ng`: add verified handles to the
  watchlists, each with a public source link.

### Later: needs a scope and terms decision first

- **YouTube** comments. YouTube is out of scope for v1, so open an issue to
  discuss terms and approach before you write code.
