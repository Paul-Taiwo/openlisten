import { loadConfig, runMigrations } from '@openlisten/core';

await runMigrations(loadConfig().DATABASE_URL);
