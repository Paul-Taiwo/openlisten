# Production database

For production, you can run Postgres and Redis as managed services. Check that
your plan includes backups, restores and patching, then confirm they work. Use
the external Compose file, which starts only the migrations, the app and the
worker:

```bash
docker compose -f docker-compose.external.yml up --build
```

Set both URLs in `.env`. Compose refuses to start if either is missing, and
never falls back to a local database:

```bash
DATABASE_URL=postgres://openlisten:PASSWORD@db.example.com:5432/openlisten?sslmode=verify-full
REDIS_URL=rediss://:PASSWORD@cache.example.com:6380
```

Percent-encode special characters in passwords, for example `@` as `%40`.

**TLS.** Use `sslmode=verify-full` for Postgres and `rediss://` for Redis. Both
check the server certificate and its host name. Openlisten refuses
`sslmode=require`, `prefer` and `allow`, because they encrypt without checking
the certificate. If your provider signs certificates with its own CA, such as
Amazon RDS, download its CA bundle and set `OPENLISTEN_CA_FILE` to that file's
path. Compose mounts it read-only and Node trusts it from startup.

**What your providers need to support:**

- Postgres 16 or later, with a direct or session connection. Transaction-mode poolers
  are not tested. The user needs rights to create tables, because migrations
  run on every start. Allow enough connections for the migrations, the app and
  the worker.
- Redis 7 or a Redis 7 compatible service over TCP, with blocking commands, Lua
  scripts and pub/sub. Set the eviction policy to `noeviction`, because evicted
  keys lose queued work. REST-only APIs and cluster or sentinel modes are not
  supported.
- One Redis instance, or one Redis database number, per Openlisten install.
  `QUEUE_PREFIX` separates queues but not every key, so two installs must not
  share one.

**Moving an existing install.** Switching Compose files never copies or
deletes data, and never moves it between databases. Migrations still run
against whichever database you point at. To move a bundled install to managed
services, back up Postgres
with `pg_dump` and restore it with `pg_restore`, both from the same major
version as the server. Keep the same `ENCRYPTION_KEY`, or saved keys and routes
can no longer be read.
