# Decisions

## 2026-10-13: T1 scaffold

- **ESLint:** hand-rolled flat config on typescript-eslint `strictTypeChecked` and `stylisticTypeChecked`, with Google and Airbnb rules added by hand. gts was rejected.
- **Internal packages:** apps consume them as TypeScript source (`exports` points at `src/index.ts`). There is no per-package build. Next compiles them through `transpilePackages`, and the worker runs them through tsx. Runtime speed is the same as prebuilt code. If worker boot time matters, bundle the worker for the Docker image in T12.
- **Pinned versions:** TypeScript 6.0 and ESLint 9. typescript-eslint does not support TypeScript 7 yet, and eslint-plugin-react does not support ESLint 10 yet. Lift the pins when they do.
- **`next-env.d.ts` is gitignored.** Next regenerates it on every build, and typecheck passes without it.
- **Postgres and Redis host ports are configurable.** Compose publishes `${POSTGRES_PORT:-5432}` and `${REDIS_PORT:-6379}`. Set them in `.env` when a local Postgres or Redis already uses the default port, and point `DATABASE_URL` and `REDIS_URL` at the same ports.
- **Prettier formats every file, docs and packs included.** Markdown tables in docs/ are padded by Prettier. Do not hand-align them.
- **Compose binds Postgres and Redis to `127.0.0.1`.** Only the host machine can reach them, not the local network. CI uses its own service containers and is not affected. T12 may drop the published ports once the app and worker join the compose network.
