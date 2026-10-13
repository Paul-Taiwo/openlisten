import { createLogger } from '../logger/createLogger.ts';
import { loadPacks } from '../packs/loadPacks.ts';
import { packCodes } from '../packs/packCodes.ts';

const logger = createLogger({ name: 'packs:validate' });
try {
  const packs = await loadPacks(await packCodes());
  logger.info(
    { packs: packs.map((pack) => pack.id) },
    'Region packs validated',
  );
} catch (err) {
  logger.error({ err }, 'Region pack validation failed');
  process.exitCode = 1;
}
