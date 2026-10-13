import {
  createDb,
  createQueues,
  createRedis,
  loadConfig,
  rebuildBudgetCounters,
  runMigrations,
} from '@openlisten/core';

const config = loadConfig();
await runMigrations(config.DATABASE_URL);
console.log('Migrations applied');

const redis = createRedis(config.REDIS_URL);
const db = createDb(config.DATABASE_URL);
const rebuilt = await rebuildBudgetCounters(db, redis);
console.log(`Budget counters rebuilt: ${String(rebuilt)}`);
const queues = Object.values(createQueues(redis));
await Promise.all(queues.map((queue) => queue.waitUntilReady()));
console.log(
  `Queues connected: ${queues.map((queue) => queue.name).join(', ')}`,
);

const shutdown = async () => {
  await Promise.all(queues.map((queue) => queue.close()));
  await redis.quit();
  await db.$client.end();
  process.exit(0);
};
process.once('SIGTERM', () => void shutdown());
process.once('SIGINT', () => void shutdown());
