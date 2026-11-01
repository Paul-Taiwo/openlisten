# Contributing to Openlisten

Thanks for helping. This guide covers local setup, the house rules, and the two most common contributions: a new source and a new region pack.

## Before you start

- Read [AGENTS.md](AGENTS.md). It lists the stack, code style, the commands and the rules every change follows. [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) explains how the pieces fit.
- Start Postgres and Redis with `docker compose up -d postgres redis`, then `pnpm install`.
- Before you open a pull request, run `pnpm typecheck && pnpm lint && pnpm test`. If you changed a pack, also run `pnpm packs:validate`.
- `pnpm typecheck` and `pnpm lint` generate Next.js declarations automatically, so either command works on a fresh checkout without a prior dev session or build. `pnpm typegen` also generates them on its own.
- Lint gives ESLint a 4 GiB old-space heap allowance for type-aware workspace checks.
- Tests never call live APIs. Use recorded fixtures and an injected `fetch`.
- Tests never read `.env`. Export `DATABASE_URL` and `REDIS_URL` for the compose services first, for example `DATABASE_URL=postgres://openlisten:openlisten@localhost:5432/openlisten REDIS_URL=redis://localhost:6379 pnpm test`. Tests create and drop their own databases.
- Never commit keys, tokens or a real `.env`. Don't paste them into issues either.
- Keep one change per pull request, and update the docs it affects in the same pull request.

## Add a source

A source is an adapter in its own folder under `packages/sources/src/<name>/`, plus registration in a few lists across the repo. No database migration is needed: source types are plain text.

Use Hacker News (`hn/createHackerNewsAdapter.ts`) as the example for a source with a search API. Use Lobsters (`lobsters/createLobstersAdapter.ts`) for one without: it matches keywords itself with `keywordMatcher`.

1. **Check the terms first.** Openlisten only uses official APIs, with each user's own credentials. No scrapers where the terms forbid them. Add or update the source's row in [docs/SOURCES.md](docs/SOURCES.md).
2. **Write the adapter.**
   - Create `packages/sources/src/<name>/create<Name>Adapter.ts`, returning a `SourceAdapter` (`packages/sources/src/types.ts`).
   - Give it a `type`, a `configSchema` and `fetchSince(input)`. `fetchSince` returns `{ mentions, nextCursor, costUsd }`.
   - Wrap the injected fetcher with `stoppableFetch` so a stopped job returns the old cursor.
   - Put constants such as the base URL in `packages/sources/src/constants.ts`.
3. **Add its schema and type.**
   - Put the config, cursor and response schemas in `packages/sources/src/schemas.ts`.
   - Add the config type in `types.ts`.
   - Export the type, the schema and the factory from `packages/sources/src/index.ts`.
4. **Register it in the worker.** In `apps/worker/src/polling/createPollers.ts`, build the adapter with `workspaceFetch(db, workspaceId, 'public-read')` for a public source or `'credentialed'` for a keyed one, and add it to the pollers map. Update the source list in `apps/worker/__tests__/sources.test.ts`.
5. **Settings, if any.**
   - Timeouts and similar knobs are Admin settings:
     - add the key to `ADMIN_CONFIG_KEYS` and its schema in `packages/core`;
     - add a field in `ADMIN_ADVANCED_GROUPS` (`apps/web/lib/constants.ts`);
     - add a row in [docs/TENANCY.md](docs/TENANCY.md).
   - A keyed source also needs:
     - its secret key in `WORKSPACE_CONFIG_KEYS`, `SECRET_SETTINGS_KEYS` and `SETTINGS_KEYS`;
     - the web credential lists in `apps/web/lib/constants.ts`;
     - a connection check in `packages/sources/src/checks/` (copy `checkGitHub.ts`).
6. **Show it in the app.**
   - Add the source to `SOURCE_TYPES`, `SOURCE_NAMES` and `SOURCE_ICONS` in `apps/web/lib/constants.ts`, and to the free or keyed lists there.
   - Add a brand icon name to `BRAND_ICON_NAMES`, run `pnpm --filter @openlisten/web icons`, and add a `--<name>-plate` colour token in `apps/web/app/tokens.css`.
   - Free sources are also listed in the Sources forms (`connectionsFormSchema`, `projectSources.ts`, `syncDraftSources.ts`, `getConnections.ts` and `ConnectionsStep.tsx`).
7. **Test it.**
   - Add `packages/sources/__tests__/<name>.test.ts` with a recorded fixture in `__tests__/fixtures/`, an injected `fetch` and a fixed clock, like `hn.test.ts`.
   - If the adapter calls one fixed host, add a row to `fixedHostRefusal.test.ts`.
8. **Document it.** Add a section to `packages/sources/README.md` and update the source lists in `docs/ARCHITECTURE.md` and `AGENTS.md`.

## Add a region pack

A region pack is data only: a folder `packs/<code>/` with a `pack.yaml`. There's no code to change. [packs/ng](packs/ng/pack.yaml) is the example, and [docs/region-packs.md](docs/region-packs.md) explains each field.

1. **Create `packs/<code>/pack.yaml`.**
   - `id` must match the folder name.
   - Every field in the schema is required: `id`, `name`, `description`, `version`, `maintainers`, `languages`, `x_query`, `labels`, `classifier_examples`, `complaint_phrases`, `nicknames`, `watchlists` and `spike_alerts`.
   - Unknown keys are rejected.
2. **Add labels.**
   - Each pack label names a `parent` from the core labels: bug, feature_request, complaint, question, lead, praise, competitor_mention or other.
   - A pack label can't reuse a core label's name, or a label from another active pack.
3. **Write examples that are fake or paraphrased.** Never copy a real person's post.
4. **Watchlist handles must be real and verified.**
   - Add a `source` link for each handle that shows it belongs to who you say.
   - Maintainers verify handles with `pnpm packs:check-handles --project <id>`. It calls the paid X API with a project's own key and budget, so it never runs in CI or tests.
5. **Validate it.** Run `pnpm packs:validate`. CI runs it too.
6. **Turn it on.** A Super admin makes the pack available in Admin → Region packs. Each project then picks it in Settings → Region.

## Good first issues

These are open for anyone. Comment on the matching issue, or open one, before you start, so two people don't build the same thing.

### Sources

Use the "Add a source" guide.

- **Dev.to**: articles and comments that mention your product, through the official Forem API.
- **Stack Overflow**: questions and answers, through the official Stack Exchange API, with its quota rules.
- **Mastodon**: public posts on instances that allow search, through the official API.

### Region packs

Use the "Add a region pack" guide.

- **Kenya** (`packs/ke`): Swahili and Sheng phrasing, M-Pesa and mobile money complaints.
- **India** (`packs/in`): UPI failures, Hinglish phrasing.
- **Brazil** (`packs/br`): Pix failures, Portuguese phrasing.

### Data

- **Nigerian founder handles** for `packs/ng`: add verified handles to the watchlists, each with a public source link.

### Later, needs a scope and terms decision first

- **YouTube** comments. YouTube is out of scope for v1, so open an issue to discuss terms and approach before writing code.
