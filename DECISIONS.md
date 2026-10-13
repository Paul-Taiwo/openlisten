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
- **Configuration lives in `packages/core/src/config.ts`.** `loadConfig()` is the only code that reads `process.env`. New settings are added there.
- **Shared zod schemas live in `packages/core/src/schemas.ts`.** That covers shapes used across packages: `RawMention`, and later pack.yaml and LLM output. Each adapter's API-response schema stays in its adapter file, so a source remains one file. The Drizzle tables stay in `packages/core/src/db/schema.ts`.
- **Relative imports use `.ts` extensions** (`from './config.ts'`), with `allowImportingTsExtensions`. Turbopack cannot resolve `.js` specifiers to `.ts` files, while Next, tsx and Vitest all accept `.ts`, and so does Node's built-in TypeScript support. Rejected: extensionless imports, and keeping `.js` while switching Next to webpack.
- **Core has three entry points:** `@openlisten/core` (everything), `@openlisten/core/config` (config only, used by the web app so Postgres, BullMQ and the migrator stay out of the web bundle) and `@openlisten/core/testing` (throwaway test databases).
- **The web app exits on bad config.** Next catches errors thrown in `register()` and keeps serving, so `instrumentation.ts` logs the message and calls `process.exit(1)`.

## 2026-10-13: T3 Hacker News adapter

- **Raw mentions use core's shared schema.** `RawMention` uses `sourceType` and a nullable author, matching the database. Consumers import shared types from core; sources exports its adapter contracts. Plain-text titles are only trimmed; HTML is stripped and entities decoded in story/comment bodies before classification or content hashing.
- **HN pages backwards by time, with a first-poll lookback.** First polls start at now minus `HN_INITIAL_LOOKBACK_HOURS` (24 by default). Subsequent polls use the newest creation timestamp as an inclusive lower bound; each full response sets the next inclusive upper bound to its oldest timestamp. This avoids lifetime result caps while replaying equal-time posts safely. Rejected: keep the large-result error, which stalls popular keywords forever; and keep the newest 1000 and silently drop the rest.
- **Saturated timestamp boundaries expand the request.** A full response at the same upper bound doubles the request size up to the API maximum. If that single second still fills the maximum, fail explicitly without advancing the cursor. There is no page-offset fallback and no silent loss of tied posts. HTTP/schema failures also return no partial progress. Late indexing of older posts remains a documented limitation.
- **HN settings are centralized.** Page size, request timeout and initial lookback are read only through `loadConfig()`. API/platform bounds are named shared constants. Adapters receive explicit validated config and use injected fetch and clocks in tests. Recorded API responses are captured outside test execution.
