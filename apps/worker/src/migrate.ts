import { loadBootstrapConfig, runMigrations } from '@openlisten/core';

await runMigrations(loadBootstrapConfig().DATABASE_URL);
