# CLAUDE.md

Follow the project instructions in AGENTS.md. They are the single source of truth for every coding agent.

@AGENTS.md

## Claude specific notes

- Work one ROADMAP task at a time (docs/ROADMAP.md). Before coding, restate the task and its acceptance criteria, then plan briefly.
- Follow the Code style section in AGENTS.md: Google TypeScript Style Guide first (wins on conflicts), Airbnb JavaScript guide where Google is silent, Kent C. Dodds Advanced React Patterns for React. Run Prettier and ESLint.
- Postgres and Redis are required. Start them with `docker compose up -d postgres redis` before running the app or integration tests.
- Read docs/ARCHITECTURE.md before touching the schema, adapters, pipeline or packs.
- Run `pnpm typecheck && pnpm lint && pnpm test` before saying a task is done, and report the result.
- Never make live calls to X or any paid API while working. Use recorded fixtures.
- If a task conflicts with AGENTS.md rules, stop and ask instead of guessing.
- Keep docs in sync: if you change a behavior described in docs/, update the doc in the same change.

- No runtime typeof or defensive type checks on typed values. Validate only at boundaries with zod (see AGENTS.md).
