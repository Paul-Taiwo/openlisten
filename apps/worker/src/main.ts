import {
  createQueues,
  createRedis,
  loadConfig,
  runMigrations,
} from '@openlisten/core';

const config = loadConfig();
await runMigrations(config.DATABASE_URL);
console.log('Migrations applied');

const redis = createRedis(config.REDIS_URL);
const queues = Object.values(createQueues(redis));
await Promise.all(queues.map((queue) => queue.waitUntilReady()));
console.log(
  `Queues connected: ${queues.map((queue) => queue.name).join(', ')}`,
);

const shutdown = async () => {
  await Promise.all(queues.map((queue) => queue.close()));
  await redis.quit();
  process.exit(0);
};
process.once('SIGTERM', () => void shutdown());
process.once('SIGINT', () => void shutdown());
