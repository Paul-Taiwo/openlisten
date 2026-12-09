# Run it locally

Start Postgres and Redis with `docker compose up -d postgres redis`. Then run
`pnpm dev` for the web app and, in a second terminal, `pnpm worker:dev` for the
worker. `pnpm dev` starts only the web app, so nothing polls or spends until you
start the worker.

Every local command reads the infrastructure keys, such as `DATABASE_URL` and
`REDIS_URL`, from the root `.env`. That includes `pnpm dev`, `pnpm worker:dev`,
`pnpm db:migrate`, `pnpm db:seed` and the account, settings, route and MCP
scripts, run from the repository root or their package folder. Values exported
in your shell win, even blank ones. `--infra-env <path>` reads another file. A
relative path is read from the folder you typed the command in.

The file supplies infrastructure only. Openlisten doesn't read
`SETUP_SECRET`, `SETUP_SECRET_VERSION` or `RECOVERY_VERSION` from it. Export
them in your shell or set them in your deployment.

`pnpm dev` serves the app where `APP_URL` points, which must be plain `http` on
`localhost`, `127.0.0.1` or `[::1]` with a port, such as
`http://localhost:3000`. It refuses anything else. HTTPS and custom domains are
for deployed installs, not `pnpm dev`.

Next.js usage telemetry is off. `pnpm dev`, the web `build` and `start` scripts,
the Docker image and Compose all set `NEXT_TELEMETRY_DISABLED=1`, so a value in
your environment cannot turn it back on through those commands. When you stop
`pnpm dev`, it waits until every process in the Next.js process group it
started has exited.
